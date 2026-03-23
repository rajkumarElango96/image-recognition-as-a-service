'use strict'

const {
  EC2Client,
  DescribeInstancesCommand,
  RunInstancesCommand,
} = require('@aws-sdk/client-ec2')

const {
  AWS_REGION,
  APP_TIER_AMI_ID,
  APP_TIER_TAG,
  INSTANCE_TYPE,
  KEY_NAME,
  MAX_INSTANCES,
} = require('../config')

const client = new EC2Client({ region: AWS_REGION })

function buildUserData() {
  const script = `#!/bin/bash
cd /home/ubuntu/app-tier
npm install
node appTier.js >> /home/ubuntu/app-tier.log 2>&1
`
  return Buffer.from(script).toString('base64')
}

async function getRunningInstances() {
  const instances = []
  let NextToken

  do {
    const res = await client.send(new DescribeInstancesCommand({
      Filters: [{ Name: 'instance-state-name', Values: ['running', 'pending'] }],
      NextToken,
    }))

    for (const reservation of res.Reservations || []) {
      for (const instance of reservation.Instances || []) {
        const tags = instance.Tags || []
        if (tags.some((t) => t.Key === 'Role' && t.Value === APP_TIER_TAG)) {
          instances.push(instance)
        }
      }
    }

    NextToken = res.NextToken
  } while (NextToken)

  return instances
}

async function getNumRunningInstances() {
  return (await getRunningInstances()).length
}

async function startInstances(n) {
  const current = await getNumRunningInstances()
  const allowed = Math.min(n, MAX_INSTANCES - current)

  if (allowed <= 0) {
    console.log('[EC2] At instance cap — cannot scale further')
    return
  }

  const params = {
    ImageId:      APP_TIER_AMI_ID,
    InstanceType: INSTANCE_TYPE,
    MinCount:     allowed,
    MaxCount:     allowed,
    UserData:     buildUserData(),
    TagSpecifications: [{
      ResourceType: 'instance',
      Tags: [{ Key: 'Role', Value: APP_TIER_TAG }],
    }],
    InstanceInitiatedShutdownBehavior: 'terminate',
  }

  if (KEY_NAME) params.KeyName = KEY_NAME

  const res = await client.send(new RunInstancesCommand(params))
  console.log(`[EC2] Launched ${res.Instances.length} instance(s)`)
  return res.Instances
}

module.exports = { getRunningInstances, getNumRunningInstances, startInstances }
