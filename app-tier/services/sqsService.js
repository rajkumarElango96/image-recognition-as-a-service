'use strict'

const {
  SQSClient,
  GetQueueUrlCommand,
  SendMessageCommand,
  ReceiveMessageCommand,
  DeleteMessageCommand,
  ChangeMessageVisibilityCommand,
} = require('@aws-sdk/client-sqs')

const { AWS_REGION } = require('../config')

const client   = new SQSClient({ region: AWS_REGION })
const urlCache = new Map()

async function getQueueUrl(queueName) {
  if (urlCache.has(queueName)) return urlCache.get(queueName)
  const res = await client.send(new GetQueueUrlCommand({ QueueName: queueName }))
  urlCache.set(queueName, res.QueueUrl)
  return res.QueueUrl
}

async function getMessageFromQ(queueName) {
  const queueUrl = await getQueueUrl(queueName)
  const res = await client.send(new ReceiveMessageCommand({
    QueueUrl:            queueUrl,
    MaxNumberOfMessages: 1,
    WaitTimeSeconds:     5,
  }))
  if (!res.Messages || res.Messages.length === 0) return null

  const message = res.Messages[0]
  await client.send(new ChangeMessageVisibilityCommand({
    QueueUrl:          queueUrl,
    ReceiptHandle:     message.ReceiptHandle,
    VisibilityTimeout: 90,
  }))
  return message
}

async function deleteMessageFromQ(queueName, receiptHandle) {
  const queueUrl = await getQueueUrl(queueName)
  await client.send(new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: receiptHandle }))
}

async function putMessageInOutputQueue(queueName, requestId, filename, output) {
  const queueUrl = await getQueueUrl(queueName)
  await client.send(new SendMessageCommand({
    QueueUrl:    queueUrl,
    MessageBody: JSON.stringify({ request_id: requestId, filename, output }),
  }))
}

module.exports = { getMessageFromQ, deleteMessageFromQ, putMessageInOutputQueue }
