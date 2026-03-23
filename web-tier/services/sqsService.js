'use strict'

const {
  SQSClient,
  GetQueueUrlCommand,
  CreateQueueCommand,
  SendMessageCommand,
  ReceiveMessageCommand,
  DeleteMessageCommand,
  GetQueueAttributesCommand,
} = require('@aws-sdk/client-sqs')

const { AWS_REGION } = require('../config')

const client   = new SQSClient({ region: AWS_REGION })
const urlCache = new Map()

async function getQueueUrl(queueName) {
  if (urlCache.has(queueName)) return urlCache.get(queueName)
  try {
    const res = await client.send(new GetQueueUrlCommand({ QueueName: queueName }))
    urlCache.set(queueName, res.QueueUrl)
    return res.QueueUrl
  } catch (err) {
    if (err.name === 'QueueDoesNotExist' || err.name === 'AWS.SimpleQueueService.NonExistentQueue') {
      const res = await client.send(new CreateQueueCommand({ QueueName: queueName }))
      urlCache.set(queueName, res.QueueUrl)
      return res.QueueUrl
    }
    throw err
  }
}

async function putMessageInQueue(queueName, requestId, filename) {
  const queueUrl = await getQueueUrl(queueName)
  await client.send(new SendMessageCommand({
    QueueUrl:    queueUrl,
    MessageBody: JSON.stringify({ request_id: requestId, filename }),
  }))
}

async function getMessageFromQ(queueName) {
  const queueUrl = await getQueueUrl(queueName)
  const res = await client.send(new ReceiveMessageCommand({
    QueueUrl:            queueUrl,
    MaxNumberOfMessages: 1,
    WaitTimeSeconds:     20,
  }))
  if (!res.Messages || res.Messages.length === 0) return null
  return res.Messages[0]
}

async function deleteMessageFromQ(queueName, receiptHandle) {
  const queueUrl = await getQueueUrl(queueName)
  await client.send(new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: receiptHandle }))
}

async function getNumberOfMessagesInQ(queueName) {
  const queueUrl = await getQueueUrl(queueName)
  const res = await client.send(new GetQueueAttributesCommand({
    QueueUrl:       queueUrl,
    AttributeNames: ['ApproximateNumberOfMessages'],
  }))
  return parseInt(res.Attributes?.ApproximateNumberOfMessages || '0', 10)
}

module.exports = { putMessageInQueue, getMessageFromQ, deleteMessageFromQ, getNumberOfMessagesInQ }
