'use strict'

const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3')
const { AWS_REGION } = require('../config')

const client = new S3Client({ region: AWS_REGION })

async function storeInputS3(bucketName, fileName, readableStream) {
  await client.send(new PutObjectCommand({
    Bucket: bucketName,
    Key:    fileName,
    Body:   readableStream,
  }))
  console.log(`[S3] Uploaded ${fileName} → ${bucketName}`)
}

async function getOutputS3(bucketName, fileName) {
  const res = await client.send(new GetObjectCommand({ Bucket: bucketName, Key: fileName }))
  const chunks = []
  for await (const chunk of res.Body) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

module.exports = { storeInputS3, getOutputS3 }
