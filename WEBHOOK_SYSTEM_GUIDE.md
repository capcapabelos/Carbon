# Webhook Processing System - Implementation Guide

## 🎯 Overview

This document describes the scalable, production-ready webhook processing system implemented for Shopify and Slack integrations using BullMQ, Redis, and background workers.

## 🏗️ Architecture

### Components

1. **Webhook Ingestion Endpoints** (Fast response < 3s)
   - `app/api/shopify/webhooks/route.ts`
   - `app/api/integrations/slack/webhooks/listener/route.ts`

2. **Redis Queue System**
   - BullMQ for job management
   - Redis for queue storage and idempotency
   - Separate queues for Shopify and Slack

3. **Background Workers**
   - `lib/workers/shopify-webhook-worker.ts`
   - `lib/workers/slack-webhook-worker.ts`
   - Horizontally scalable
   - Configurable concurrency

4. **Monitoring & Observability**
   - Bull Board UI (port 3001)
   - Structured logging with Pino
   - Queue metrics and health checks

### Data Flow

```
Webhook Request → API Route → Verify Signature → Enqueue Job → Return 200 OK
                                                       ↓
                                            Redis Queue (BullMQ)
                                                       ↓
                                              Background Worker
                                                       ↓
                                        Idempotency Check (Redis)
                                                       ↓
                                              Process Event
                                                       ↓
                                         Store in Database (Supabase)
```

## 🚀 Getting Started

### Prerequisites

- Node.js 18+ and npm
- Docker and Docker Compose (for local Redis)
- Supabase account (for database)

### Installation

1. **Install dependencies:**
```bash
npm install
```

2. **Configure environment variables:**
```bash
cp .env.example .env.local
```

Edit `.env.local` with your values:
```env
# Redis
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=

# Workers
SHOPIFY_WORKER_CONCURRENCY=5
SLACK_WORKER_CONCURRENCY=10

# Monitoring
BULL_BOARD_PORT=3001
ADMIN_API_KEY=your-secure-key

# Logging
LOG_LEVEL=info
```

3. **Start Redis:**
```bash
npm run redis:start
```

4. **Start development environment:**
```bash
# Option 1: Start all services together
npm run dev:full

# Option 2: Start services separately
npm run dev          # Next.js app
npm run workers      # Background workers
npm run bull-board   # Monitoring UI
```

### Verify Installation

1. **Check Redis:**
```bash
docker ps | grep redis
```

2. **Check Bull Board:**
Open http://localhost:3001

3. **Check worker logs:**
Workers will log to console with structured JSON

## 📊 Monitoring

### Bull Board Dashboard

Access the monitoring dashboard at: `http://localhost:3001`

**Features:**
- Queue sizes (waiting, active, completed, failed)
- Job details and retry status
- Processing times and throughput
- Job logs and error details
- Manual job management (retry, remove)

### Metrics Available

- **Queue Size**: Number of jobs in each state
- **Processing Time**: Average and max processing duration
- **Throughput**: Jobs processed per second
- **Failed Jobs**: Jobs that exceeded retry limit
- **Retry Rates**: Percentage of jobs requiring retries

### Logging

All logs are structured JSON with:
- Timestamp
- Log level (trace, debug, info, warn, error, fatal)
- Component (webhook, worker, queue, api)
- Context data (jobId, eventType, duration, etc.)

**View logs:**
```bash
# Worker logs
npm run workers

# Redis logs
npm run redis:logs

# All Docker logs
npm run docker:logs
```

## 🔧 Configuration

### Queue Configuration

Located in `lib/queues/definitions.ts`:

```typescript
defaultJobOptions: {
  attempts: 3,                // Retry up to 3 times
  backoff: {
    type: 'exponential',      // Exponential backoff
    delay: 1000,              // Start with 1s, then 2s, 4s, 8s
  },
  removeOnComplete: {
    age: 24 * 3600,           // Keep completed jobs for 24 hours
    count: 1000,              // Keep max 1000 completed jobs
  },
  removeOnFail: {
    age: 7 * 24 * 3600,       // Keep failed jobs for 7 days
    count: 5000,              // Keep max 5000 failed jobs
  },
}
```

### Worker Configuration

**Shopify Worker:**
- Concurrency: 5 (configurable via `SHOPIFY_WORKER_CONCURRENCY`)
- Rate limit: 100 jobs/second
- Topics: orders, products, customers, GDPR

**Slack Worker:**
- Concurrency: 10 (configurable via `SLACK_WORKER_CONCURRENCY`)
- Rate limit: 200 jobs/second
- Events: messages, mentions, reactions, channels, files

### Idempotency

All events are deduplicated using Redis with:
- TTL: 24 hours (configurable)
- Key format: `idempotency:{integration}:{eventType}:{hash}`
- Atomic check-and-set operations

## 🔒 Security

### Webhook Verification

**Shopify:**
- HMAC-SHA256 signature verification
- Secret: `SHOPIFY_API_SECRET`

**Slack:**
- HMAC-SHA256 signature verification
- Timestamp validation (< 5 minutes)
- Secret: `SLACK_SIGNING_SECRET`

### Authentication

**Bull Board Access:**
- Requires `Authorization: Bearer {ADMIN_API_KEY}` header
- Set strong `ADMIN_API_KEY` in production

## 📈 Scalability

### Horizontal Scaling

**Workers:**
```bash
# Start multiple worker processes on different machines
# Each will consume from the same Redis queue

# Machine 1
npm run workers

# Machine 2
npm run workers

# Machine 3
npm run workers
```

**Configuration per worker:**
```env
SHOPIFY_WORKER_CONCURRENCY=10
SLACK_WORKER_CONCURRENCY=20
```

### Vertical Scaling

Increase concurrency per worker:
```env
SHOPIFY_WORKER_CONCURRENCY=20
SLACK_WORKER_CONCURRENCY=50
```

### Load Testing

Recommended tools:
- Apache Bench (ab)
- k6
- Artillery

Example:
```bash
# Test Shopify webhook endpoint
ab -n 1000 -c 10 -T application/json \
  -H "x-shopify-hmac-sha256: test" \
  -H "x-shopify-topic: orders/create" \
  -p test-payload.json \
  https://your-domain.com/api/shopify/webhooks
```

## 🛠️ Troubleshooting

### Worker Not Processing Jobs

1. **Check Redis connection:**
```bash
redis-cli ping
# Should return: PONG
```

2. **Check worker logs:**
```bash
npm run workers
# Look for connection errors
```

3. **Verify queue exists:**
```bash
redis-cli KEYS "bull:*"
```

### Jobs Failing

1. **Check Bull Board** for error details
2. **Review logs** for stack traces
3. **Check idempotency** - duplicate events are skipped
4. **Verify database** connection (Supabase)

### Redis Connection Issues

1. **Check Docker:**
```bash
docker ps | grep redis
```

2. **Check Redis logs:**
```bash
npm run redis:logs
```

3. **Test connection:**
```bash
redis-cli -h localhost -p 6379 ping
```

### High Memory Usage

1. **Clean old jobs:**
```bash
# Add to cron or scheduled task
redis-cli --scan --pattern "bull:*:completed" | xargs redis-cli DEL
```

2. **Adjust retention:**
```typescript
removeOnComplete: {
  age: 12 * 3600,  // Reduce to 12 hours
  count: 500,      // Reduce to 500 jobs
}
```

## 🚀 Production Deployment

### Managed Redis

Use a managed Redis service:
- **Upstash**: Serverless Redis with auto-scaling
- **AWS ElastiCache**: Fully managed Redis
- **Redis Cloud**: Managed by Redis Labs
- **Google Cloud Memorystore**: GCP Redis service

**Upstash Example:**
```env
REDIS_HOST=your-upstash-url.upstash.io
REDIS_PORT=6379
REDIS_PASSWORD=your-upstash-password
REDIS_TLS_ENABLED=true
```

### Worker Deployment

**Options:**
1. **Heroku Worker Dynos**
2. **AWS ECS/Fargate**
3. **Google Cloud Run Jobs**
4. **Kubernetes Jobs**
5. **Railway/Render Background Workers**

**Example Dockerfile:**
```dockerfile
FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY . .
CMD ["npm", "run", "workers"]
```

### Environment Variables

Production checklist:
- [ ] Set `REDIS_TLS_ENABLED=true`
- [ ] Use strong `REDIS_PASSWORD`
- [ ] Set `LOG_LEVEL=warn` or `error`
- [ ] Configure `ADMIN_API_KEY` for Bull Board
- [ ] Set appropriate worker concurrency
- [ ] Configure Supabase credentials
- [ ] Set Shopify/Slack secrets

### Monitoring & Alerts

Recommended setup:
- **APM**: New Relic, Datadog, or Sentry
- **Logs**: Papertrail, Loggly, or CloudWatch
- **Metrics**: Prometheus + Grafana
- **Alerts**: PagerDuty or Opsgenie

**Key metrics to monitor:**
- Queue size (alert if > 10,000)
- Failed job rate (alert if > 5%)
- Processing time (alert if > 30s)
- Worker health (alert if down)
- Redis memory usage

## 📚 Additional Resources

- [BullMQ Documentation](https://docs.bullmq.io/)
- [Redis Documentation](https://redis.io/documentation)
- [Shopify Webhook Documentation](https://shopify.dev/docs/api/admin-rest/2024-01/resources/webhook)
- [Slack Events API](https://api.slack.com/apis/connections/events-api)

## 🤝 Support

For issues or questions:
1. Check this documentation
2. Review Bull Board for job details
3. Check worker logs
4. Contact the development team

---

**Last Updated:** October 27, 2025
**Version:** 1.0.0
