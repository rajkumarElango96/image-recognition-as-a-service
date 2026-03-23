'use strict'

const http           = require('node:http')
const path           = require('node:path')
const fs             = require('node:fs')
const os             = require('node:os')
const { v4: uuidv4 } = require('uuid')
const Busboy         = require('busboy')

const config     = require('./config')
const sqsService = require('./services/sqsService')
const s3Service  = require('./services/s3Service')
const controller = require('./controller')

// ── In-flight requests ─────────────────────────────────────────────────────────
// request_id → { resolve, reject, timer }

const pending = new Map()

// ── Output queue poller ────────────────────────────────────────────────────────

async function startOutputPoller() {
  while (true) {
    try {
      const message = await sqsService.getMessageFromQ(config.OUTPUT_QUEUE)
      if (!message) continue

      const body  = JSON.parse(message.Body)
      const entry = pending.get(body.request_id)

      if (entry) {
        clearTimeout(entry.timer)
        pending.delete(body.request_id)
        entry.resolve({ filename: body.filename, output: body.output })
      }

      await sqsService.deleteMessageFromQ(config.OUTPUT_QUEUE, message.ReceiptHandle)
    } catch (err) {
      console.error('[POLLER] Error:', err.message)
      await sleep(1000)
    }
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)) }

function sendJSON(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type':   'application/json',
    'Content-Length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

// ── Route: POST / ──────────────────────────────────────────────────────────────

function handleUpload(req, res) {
  const bb = Busboy({ headers: req.headers })
  let   fileName   = null
  let   tmpPath    = null
  let   writeStream = null

  bb.on('file', (fieldname, fileStream, info) => {
    fileName    = info.filename || `upload-${Date.now()}`
    tmpPath     = path.join(os.tmpdir(), fileName)
    writeStream = fs.createWriteStream(tmpPath)
    fileStream.pipe(writeStream)
  })

  bb.on('finish', async () => {
    if (!tmpPath) {
      return sendJSON(res, 400, { error: 'No file uploaded. Use field name "myfile".' })
    }

    await new Promise((resolve, reject) => {
      writeStream.on('finish', resolve)
      writeStream.on('error', reject)
    })

    const requestId = uuidv4()

    try {
      await s3Service.storeInputS3(config.INPUT_BUCKET, fileName, fs.createReadStream(tmpPath))
      fs.unlink(tmpPath, () => {})

      await sqsService.putMessageInQueue(config.INPUT_QUEUE, requestId, fileName)

      const result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(requestId)
          reject(new Error('Request timed out — no response from app tier'))
        }, config.REQUEST_TTL_MS)
        pending.set(requestId, { resolve, reject, timer })
      })

      sendJSON(res, 200, { [result.filename]: result.output })

    } catch (err) {
      fs.unlink(tmpPath, () => {})
      sendJSON(res, 504, { error: err.message })
    }
  })

  bb.on('error', (err) => {
    console.error('[SERVER] Busboy error:', err.message)
    sendJSON(res, 400, { error: 'Failed to parse upload' })
  })

  req.pipe(bb)
}

// ── Route: GET /health ─────────────────────────────────────────────────────────

function handleHealth(res) {
  sendJSON(res, 200, { status: 'ok' })
}

// ── HTTP server ────────────────────────────────────────────────────────────────

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0]

  if (req.method === 'GET'  && url === '/health') return handleHealth(res)
  if (req.method === 'POST' && url === '/')        return handleUpload(req, res)

  sendJSON(res, 404, { error: 'Not found' })
})

server.listen(config.PORT, () => {
  console.log(`[SERVER] Listening on port ${config.PORT}`)
  startOutputPoller()
  controller.start()
})
