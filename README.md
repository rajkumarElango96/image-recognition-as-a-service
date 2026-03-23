# Image Recognition as a Service (IRaaS)

A cloud-native, horizontally auto-scaling image classification system built on AWS. Demonstrates distributed systems principles: loose coupling via message queues, demand-driven compute scaling, async request tracking, and self-terminating workers.

> **Stack:** Node.js · AWS SQS · AWS S3 · AWS EC2 · AWS Rekognition · Pure `node:http` (no framework)

---

## Architecture

```
                        ┌──────────────────────────────────────────────┐
                        │              Web Tier  (EC2)                  │
  Client                │                                              │
  POST /                │  ┌─────────────────┐   ┌──────────────────┐ │
  multipart image  ───► │  │  HTTP Server    │   │  Output Poller   │ │
                        │  │  node:http      │   │  (async loop)    │ │
                        │  └────────┬────────┘   └────────▲─────────┘ │
                        │           │ upload               │ resolve   │
                        │           ▼                      │ Promise   │
                        │     S3 Input Bucket        SQS Output Queue  │
                        │           │                      ▲           │
                        │           │ enqueue job          │ result    │
                        │           ▼                      │           │
                        │     SQS Input Queue              │           │
                        │                                              │
                        │  ┌─────────────────┐                        │
                        │  │  controller.js  │ setInterval 5s         │
                        │  │  Autoscaler     │ queue depth            │
                        │  └────────┬────────┘ > instances            │
                        └───────────┼──────────────────────────────────┘
                                    │ RunInstances
                                    ▼
                        ┌──────────────────────────────────────────────┐
                        │        App Tier  (auto-scaled EC2)           │
                        │                                              │
                        │  appTier.js                                  │
                        │   1. Poll SQS input queue                    │
                        │   2. Download image from S3                  │
                        │   3. python3 image_classification.py         │
                        │      └─► AWS Rekognition DetectLabels        │
                        │   4. Upload result to S3 output bucket       │
                        │   5. Push result to SQS output queue         │
                        │   6. Delete job from input queue             │
                        │   7. Self-terminate after N idle polls       │
                        └──────────────────────────────────────────────┘
```

---

## Key Engineering Decisions

### 1. Decoupled tiers via SQS
The web and app tiers share no direct network connection. Jobs are passed through SQS, meaning either tier can go down, restart, or scale independently without affecting the other. The input queue also acts as a natural buffer — burst traffic queues up rather than overwhelming workers.

### 2. Promise-per-request async tracking
Each upload generates a `uuid` that travels with the job through S3 → SQS → app tier → output queue. The web tier holds an in-memory `Map` of `request_id → Promise`. The output poller resolves the right Promise when the result arrives. This avoids polling per request and handles many concurrent uploads with zero thread overhead.

### 3. Demand-driven auto-scaling
`controller.js` polls the input queue depth every 5 seconds and calls `RunInstances` if `queue depth > running instances`. Workers are launched from a pre-baked AMI so startup time is minimal. No manual scaling policy or CloudWatch alarm needed.

### 4. Self-terminating workers
App-tier instances shut themselves down (`sudo shutdown -h now`) after 3 consecutive empty queue polls. Instances are launched with `InstanceInitiatedShutdownBehavior = terminate` so they terminate — not just stop — keeping the fleet lean and cost near-zero at idle.

### 5. No HTTP framework
The web server uses Node.js's built-in `node:http` module with manual routing. `busboy` handles multipart parsing as a stream transformer. This keeps the web tier dependency footprint to 3 AWS SDK packages + 2 utilities.

---

## Request Flow (end to end)

```
Client                Web Tier              SQS              App Tier
  │                      │                   │                  │
  │── POST /image ───────►│                   │                  │
  │                      │── PutObject ──────►S3 input          │
  │                      │── SendMessage ─────►input queue      │
  │                      │   (request_id)     │                  │
  │                      │                   │◄─ ReceiveMessage ─│
  │                      │                   │                  │── GetObject
  │                      │                   │                  │   (image)
  │                      │                   │                  │── Rekognition
  │                      │                   │                  │   DetectLabels
  │                      │                   │                  │── PutObject
  │                      │                   │                  │   (result)
  │                      │                   │◄─ SendMessage ───│
  │                      │                   │   (request_id    │
  │                      │◄── output poller ─│    + label)      │
  │◄── { "cat.jpg": "Cat" }                   │                  │
```

---

## AWS Services

| Service | Role |
|---|---|
| **EC2** | Web tier server + auto-scaled app-tier workers |
| **S3** | Durable image store (input) and result store (output) |
| **SQS** | Decoupled job queue — input and output channels |
| **Rekognition** | ML image classification (no model to host or maintain) |
| **IAM** | Instance profiles — no hardcoded credentials anywhere |

---

## Project Structure

```
Image-recognition-as-a-service/
├── web-tier/
│   ├── server.js              # node:http server, multipart upload, output poller
│   ├── controller.js          # autoscaler — polls queue depth, calls RunInstances
│   ├── config.js              # all config in one place (gitignored)
│   ├── services/
│   │   ├── sqsService.js      # enqueue, poll, delete, count — with URL caching
│   │   ├── s3Service.js       # stream upload / stream download
│   │   └── ec2Service.js      # describe instances (paginated), launch with UserData
│   └── package.json
│
└── app-tier/
    ├── appTier.js             # main loop, job processor, self-termination
    ├── config.js              # all config in one place (gitignored)
    ├── classifier/
    │   └── image_classification.py   # calls Rekognition DetectLabels, prints label
    ├── services/
    │   ├── sqsService.js      # poll with visibility extension, push output, delete
    │   └── s3Service.js       # download input image, upload text result
    └── package.json
```

---

## Running Locally (dev / test)

```bash
# Web tier
cd web-tier
cp config.example.js config.js   # fill in your values
npm install
npm start
# → [SERVER] Listening on port 8080

# App tier (on EC2 or locally with AWS creds)
cd app-tier
cp config.example.js config.js
npm install
node appTier.js
```

---

## API

### `POST /`
Upload an image for classification.

```bash
curl -X POST http://<host>:8080/ -F "myfile=@photo.jpg"
```

Response:
```json
{ "photo.jpg": "Cat" }
```

### `GET /health`
```json
{ "status": "ok" }
```

---

## Evidence

> Screenshots and terminal output from a live AWS deployment.

### End-to-end classification result
<!-- attach: curl_response.png -->

### Auto-scaling — app-tier instance launched on demand
<!-- attach: ec2_autoscale.png -->

### SQS queue draining under load
<!-- attach: sqs_queue_depth.png -->

### S3 buckets — input image and output result
<!-- attach: s3_buckets.png -->

### App-tier self-termination after idle
<!-- attach: apptier_shutdown_log.png -->

---

## Rewrite Notes

This is a Node.js rewrite of an original Python/Flask implementation. Improvements made:

- Replaced thread-name–based request tracking with a `Promise` + `Map` pattern keyed by `uuid`
- Replaced AWS boto3 with AWS SDK v3 modular imports — only the clients you use are bundled
- Fixed EC2 tag parsing that read from the wrong response level in the original
- Replaced the original controller's busy-loop with a clean `setInterval` autoscaler
- Replaced `crypto.randomUUID()` (HTTPS-only) with `uuid` package for HTTP compatibility
- Removed Flask, Express, and all HTTP framework dependencies — pure `node:http`
