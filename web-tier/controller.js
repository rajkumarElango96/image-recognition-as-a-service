'use strict'

const config     = require('./config')
const sqsService = require('./services/sqsService')
const ec2Service = require('./services/ec2Service')

async function autoscale() {
  try {
    const [numMessages, numInstances] = await Promise.all([
      sqsService.getNumberOfMessagesInQ(config.INPUT_QUEUE),
      ec2Service.getNumRunningInstances(),
    ])

    console.log(`[CONTROLLER] Queue: ${numMessages} | Instances: ${numInstances}`)

    if (numMessages > numInstances) {
      const delta = numMessages - numInstances
      console.log(`[CONTROLLER] Scaling up by ${delta}`)
      await ec2Service.startInstances(delta)
    }
  } catch (err) {
    console.error('[CONTROLLER] Error:', err.message)
  }
}

function start() {
  console.log('[CONTROLLER] Autoscaler started')
  setInterval(autoscale, config.AUTOSCALER_POLL_MS)
}

module.exports = { start }
