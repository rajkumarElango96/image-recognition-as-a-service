'use strict'

const { S3Client, GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3')
const fs             = require('node:fs')
const { AWS_REGION } = require('../config')

const client = new S3Client({ region: AWS_REGION })

async function downloadInputS3(bucketName, fileName, localPath) {
  const res = await client.send(new GetObjectCommand({ Bucket: bucketName, Key: fileName }))
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(localPath)
    res.Body.pipe(ws)
    ws.on('finish', resolve)
    ws.on('error', reject)
  })
  console.log(`[S3] Downloaded ${fileName}`)
}

async function storeOutputS3(bucketName, fileName, result) {
  await client.send(new PutObjectCommand({
    Bucket:      bucketName,
    Key:         fileName,
    Body:        result,
    ContentType: 'text/plain',
  }))
  console.log(`[S3] Stored result for ${fileName}`)
}

module.exports = { downloadInputS3, storeOutputS3 }
