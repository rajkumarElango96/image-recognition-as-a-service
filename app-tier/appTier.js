'use strict'

const { execSync } = require('node:child_process')
const path         = require('node:path')
const fs           = require('node:fs')

const config     = require('./config')
const sqsService = require('./services/sqsService')
const s3Service  = require('./services/s3Service')

const WORK_DIR = path.join(__dirname, 'tmp')
if (!fs.existsSync(WORK_DIR)) fs.mkdirSync(WORK_DIR, { recursive: true })

function selfTerminate() {
  console.log('[APP-TIER] Idle limit reached — shutting down')
  try {
    execSync('sudo shutdown -h now')
  } catch (_) {
    process.exit(0)
  }
}

async function processJob(message) {
  const body      = JSON.parse(message.Body)
  const requestId = body.request_id
  const fileName  = body.filename
  const localPath = path.join(WORK_DIR, fileName)

  console.log(`[APP-TIER] Job ${requestId} — ${fileName}`)

  try {
    await s3Service.downloadInputS3(config.INPUT_BUCKET, fileName, localPath)

    const output = execSync(`python3 ${config.CLASSIFIER_SCRIPT} ${localPath}`, { encoding: 'utf8' }).trim()
    console.log(`[APP-TIER] Result: ${output}`)

    await s3Service.storeOutputS3(config.OUTPUT_BUCKET, fileName, output)
    await sqsService.putMessageInOutputQueue(config.OUTPUT_QUEUE, requestId, fileName, output)
    await sqsService.deleteMessageFromQ(config.INPUT_QUEUE, message.ReceiptHandle)

    console.log(`[APP-TIER] Job ${requestId} done`)
  } finally {
    fs.unlink(localPath, () => {})
  }
}

async function main() {
  console.log('[APP-TIER] Started')
  let idleCount = 0

  while (true) {
    try {
      const message = await sqsService.getMessageFromQ(config.INPUT_QUEUE)

      if (!message) {
        idleCount++
        console.log(`[APP-TIER] No job (idle ${idleCount}/${config.IDLE_LIMIT})`)
        if (idleCount >= config.IDLE_LIMIT) selfTerminate()
        continue
      }

      idleCount = 0
      await processJob(message)

    } catch (err) {
      console.error('[APP-TIER] Error:', err.message)
      await new Promise((r) => setTimeout(r, 2000))
    }
  }
}

main()
