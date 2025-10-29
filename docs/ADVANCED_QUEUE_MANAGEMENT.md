# Advanced Queue Management Guide

## Overview

This guide covers the advanced features for managing failed jobs, inspecting the Dead Letter Queue (DLQ), and performing load testing on the webhook processing system.

---

## Table of Contents

1. [Replay Mechanism](#replay-mechanism)
2. [DLQ Inspector CLI](#dlq-inspector-cli)
3. [DLQ API Endpoints](#dlq-api-endpoints)
4. [Load Testing Suite](#load-testing-suite)
5. [Best Practices](#best-practices)
6. [Troubleshooting](#troubleshooting)

---

## Replay Mechanism

The replay mechanism allows you to retry failed jobs with optional modifications, making it easy to recover from transient errors.

### Features

- **Single Job Replay**: Retry a specific failed job
- **Bulk Replay**: Retry multiple jobs at once
- **Replay All**: Retry all failed jobs in a queue
- **Data Modification**: Modify job data before replaying
- **Custom Retry Settings**: Override retry attempts and delays

### Usage (Programmatic)

```typescript
import {
  replayFailedJob,
  replayFailedJobs,
  replayAllFailedJobs,
} from '@/lib/queues/replay';

// Replay a single job
const result = await replayFailedJob('shopify-webhooks', 'job-123', {
  attempts: 5,
  delay: 2000,
  modifyData: (data) => ({
    ...data,
    retryCount: (data.retryCount || 0) + 1,
  }),
});

// Replay multiple jobs
const results = await replayFailedJobs(
  'slack-webhooks',
  ['job-1', 'job-2', 'job-3'],
  { attempts: 3 }
);

// Replay all failed jobs
const allResults = await replayAllFailedJobs('shopify-webhooks');
```

### Usage (API)

```bash
# Replay a single job
curl -X POST http://localhost:3000/api/queues/replay \
  -H "Content-Type: application/json" \
  -d '{
    "action": "replay-single",
    "queueName": "shopify-webhooks",
    "jobId": "job-123",
    "options": {
      "attempts": 5,
      "delay": 2000
    }
  }'

# Replay multiple jobs
curl -X POST http://localhost:3000/api/queues/replay \
  -H "Content-Type: application/json" \
  -d '{
    "action": "replay-multiple",
    "queueName": "slack-webhooks",
    "jobIds": ["job-1", "job-2", "job-3"]
  }'

# Replay all failed jobs
curl -X POST http://localhost:3000/api/queues/replay \
  -H "Content-Type: application/json" \
  -d '{
    "action": "replay-all",
    "queueName": "shopify-webhooks"
  }'
```

---

## DLQ Inspector CLI

Interactive command-line tool for viewing and managing failed jobs.

### Installation

Already included in your project. Run commands using npm scripts:

```bash
# Show all available commands
npm run dlq:list -- --help
```

### Commands

#### 1. List Failed Jobs

```bash
# List failed jobs in Shopify queue
npm run dlq:list -- --queue shopify-webhooks

# List with custom range
npm run dlq:list -- --queue slack-webhooks --start 0 --end 100

# Output as JSON
npm run dlq:list -- --queue shopify-webhooks --json
```

**Output:**
```
📋 Failed Jobs in shopify-webhooks
================================================================================

1. Job ID: evt_shopify_12345
   Name: orders/create
   Failed Reason: Connection timeout
   Attempts: 3
   Timestamp: 2024-10-27T12:00:00.000Z
   Data: {"id":"evt_shopify_12345","type":"orders/create","source":"shopify"...}...

Total: 15 failed jobs
```

#### 2. Show Job Details

```bash
# Show detailed information about a specific job
npm run dlq:show -- --queue shopify-webhooks --job evt_shopify_12345
```

**Output:**
```
📄 Job Details
================================================================================

ID: evt_shopify_12345
Name: orders/create
State: failed
Attempts Made: 3
Max Attempts: 3
Timestamp: 2024-10-27T12:00:00.000Z
Processed On: 2024-10-27T12:01:00.000Z
Finished On: 2024-10-27T12:01:05.000Z

❌ Failed Reason:
Connection timeout after 5000ms

📚 Stack Trace:
   Error: Connection timeout
   at processShopifyWebhook (/path/to/worker.ts:123:15)
   ...

📦 Job Data:
{
  "id": "evt_shopify_12345",
  "type": "orders/create",
  "source": "shopify",
  ...
}
```

#### 3. DLQ Statistics

```bash
# Show statistics for all queues
npm run dlq:stats
```

**Output:**
```
📊 Dead Letter Queue Statistics
================================================================================

Shopify Webhooks: 15 failed jobs
Slack Webhooks: 3 failed jobs

Total Failed Jobs: 18
```

#### 4. Replay Job

```bash
# Replay a single failed job
npm run dlq:replay -- --queue shopify-webhooks --job evt_shopify_12345

# With custom retry settings
npm run dlq:replay -- --queue shopify-webhooks --job evt_shopify_12345 --attempts 5 --delay 3000
```

**Output:**
```
🔄 Replaying job evt_shopify_12345...

✅ Job replayed successfully!
   Old Job ID: evt_shopify_12345
   New Job ID: evt_shopify_12345-replay-1698412800000
```

#### 5. Replay All Failed Jobs

```bash
# Replay all failed jobs (requires confirmation)
npm run dlq:replay-all -- --queue shopify-webhooks --confirm

# With custom retry attempts
npm run dlq:replay-all -- --queue shopify-webhooks --attempts 5 --confirm
```

**Output:**
```
⚠️  About to replay 15 failed jobs in shopify-webhooks
🔄 Replaying all failed jobs...

📊 Replay Summary:
   Total: 15
   ✅ Success: 14
   ❌ Failed: 1
```

#### 6. Retry Job (Move to Waiting)

```bash
# Retry without creating new job (moves to waiting state)
npm run dlq:show -- retry --queue shopify-webhooks --job evt_shopify_12345
```

---

## DLQ API Endpoints

### Get Failed Jobs

**Endpoint:** `GET /api/queues/replay`

**Parameters:**
- `queueName` (required): Queue name (`shopify-webhooks` or `slack-webhooks`)
- `start` (optional): Start index (default: 0)
- `end` (optional): End index (default: 100)

**Example:**
```bash
curl "http://localhost:3000/api/queues/replay?queueName=shopify-webhooks&start=0&end=50"
```

**Response:**
```json
{
  "queueName": "shopify-webhooks",
  "count": 15,
  "jobs": [
    {
      "id": "evt_shopify_12345",
      "name": "orders/create",
      "data": { ... },
      "failedReason": "Connection timeout",
      "stacktrace": [ ... ],
      "attemptsMade": 3,
      "timestamp": 1698412800000,
      "processedOn": 1698412860000,
      "finishedOn": 1698412865000
    }
  ]
}
```

### Replay Jobs

**Endpoint:** `POST /api/queues/replay`

**Body:**
```json
{
  "action": "replay-single" | "replay-multiple" | "replay-all" | "retry-single",
  "queueName": "shopify-webhooks",
  "jobId": "job-123",        // For single operations
  "jobIds": ["job-1", ...],  // For multiple operations
  "options": {
    "attempts": 5,
    "delay": 2000,
    "clearFailureReason": true
  }
}
```

**Example:**
```bash
curl -X POST http://localhost:3000/api/queues/replay \
  -H "Content-Type: application/json" \
  -d '{
    "action": "replay-single",
    "queueName": "shopify-webhooks",
    "jobId": "evt_shopify_12345",
    "options": { "attempts": 5 }
  }'
```

**Response:**
```json
{
  "success": true,
  "jobId": "evt_shopify_12345",
  "newJobId": "evt_shopify_12345-replay-1698412800000"
}
```

---

## Load Testing Suite

Comprehensive load testing tools to validate system scalability and performance.

### Features

- **Multiple Test Types**: Run, stress, spike, and endurance tests
- **Configurable Load**: Control event count, concurrency, and duration
- **Event Generation**: Realistic Shopify and Slack webhook payloads
- **Real-time Progress**: Live statistics during test execution
- **Detailed Results**: Success rate, throughput, and error analysis

### Test Types

#### 1. Standard Load Test

```bash
# Default: 1000 events, 50 concurrent, mixed type
npm run load-test

# Custom configuration
npm run load-test -- --events 5000 --concurrency 100 --type shopify
```

**Options:**
- `-n, --events <number>`: Total events (default: 1000)
- `-c, --concurrency <number>`: Concurrent events (default: 50)
- `-t, --type <type>`: Event type: `shopify`, `slack`, or `mixed` (default: mixed)
- `-d, --duration <ms>`: Max duration in milliseconds
- `--ramp-up`: Enable gradual ramp-up

#### 2. Stress Test

Tests system under high sustained load.

```bash
npm run load-test:stress
```

**Configuration:**
- Events: 10,000
- Concurrency: 100
- Type: Mixed
- Ramp-up: Enabled

#### 3. Spike Test

Tests sudden burst of traffic.

```bash
npm run load-test:spike
```

**Configuration:**
- Events: 5,000
- Concurrency: 500
- Type: Mixed
- Ramp-up: Disabled

#### 4. Endurance Test

Long-running test for stability verification.

```bash
npm run load-test:endurance
```

**Configuration:**
- Events: 100,000
- Concurrency: 20
- Type: Mixed
- Duration: 10 minutes

### Example Output

```
🚀 Starting Load Test
================================================================================
Total Events: 5000
Concurrency: 100
Event Type: mixed
Duration: N/A
Ramp Up: No
================================================================================

📊 Progress: 2500/5000 (125.50 events/sec) | ❌ Failed: 0
📊 Progress: 5000/5000 (142.86 events/sec) | ❌ Failed: 0

📈 Load Test Results
================================================================================
✅ Completed: 5000/5000
❌ Failed: 0
⏱️  Total Time: 35.00s
📊 Average Rate: 142.86 events/sec
💾 Success Rate: 100.00%
================================================================================

📊 Current Queue Status:
   Shopify: 1234 waiting, 5 active
   Slack: 987 waiting, 10 active
```

### Interpreting Results

**Key Metrics:**
- **Average Rate**: Events processed per second
- **Success Rate**: Percentage of events successfully enqueued
- **Queue Status**: Backlog after test completion

**Performance Targets:**
- ✅ Good: >100 events/sec, >99% success rate
- ⚠️ Warning: 50-100 events/sec, 95-99% success rate
- ❌ Critical: <50 events/sec, <95% success rate

---

## Best Practices

### 1. Failed Job Management

- **Regular Monitoring**: Check DLQ daily using `npm run dlq:stats`
- **Investigate Patterns**: Use `npm run dlq:list` to identify common failures
- **Batch Replay**: Replay all failed jobs during low-traffic periods
- **Data Validation**: Use `npm run dlq:show` to inspect job data before replaying

### 2. Load Testing

- **Start Small**: Begin with low load and gradually increase
- **Test Incrementally**: Run standard → stress → spike → endurance
- **Monitor Resources**: Watch CPU, memory, and Redis during tests
- **Production Simulation**: Use realistic event distributions
- **Peak Hour Testing**: Test during expected peak traffic times

### 3. Performance Optimization

**If you see high failure rates:**
1. Check Redis connection stability
2. Verify worker concurrency settings
3. Review network latency to external services
4. Increase retry attempts for transient errors

**If you see low throughput:**
1. Increase worker concurrency (SHOPIFY_WEBHOOK_WORKER_CONCURRENCY)
2. Scale horizontally (run multiple worker instances)
3. Optimize worker processing logic
4. Consider Redis cluster for high volume

### 4. Monitoring

**Daily Checks:**
```bash
# Quick health check
npm run dlq:stats

# Review recent failures
npm run dlq:list -- --queue shopify-webhooks --end 10
```

**Weekly Tasks:**
```bash
# Full load test
npm run load-test:stress

# Review and replay failed jobs
npm run dlq:replay-all -- --queue shopify-webhooks --confirm
```

---

## Troubleshooting

### Issue: Failed Jobs Not Appearing in DLQ

**Solution:**
1. Check workers are running: `ps aux | grep tsx`
2. Verify queue names: `shopify-webhooks` or `slack-webhooks`
3. Check Redis connection: `redis-cli ping`

### Issue: Replay Fails Immediately

**Causes:**
- Job data is corrupted
- Required services are down (Supabase, Shopify API)
- Insufficient credentials

**Solution:**
1. Inspect job data: `npm run dlq:show -- -q shopify-webhooks -j <jobId>`
2. Check service availability
3. Verify environment variables
4. Modify job data before replay:

```typescript
await replayFailedJob('shopify-webhooks', 'job-123', {
  modifyData: (data) => ({
    ...data,
    // Fix the data
    timestamp: Date.now(),
  }),
});
```

### Issue: Load Test Fails with Timeout

**Solution:**
1. Reduce concurrency: `npm run load-test -- -c 10`
2. Check Redis max connections: `redis-cli CONFIG GET maxclients`
3. Increase Redis connection pool size in `lib/queues/redis.ts`

### Issue: High Memory Usage During Load Test

**Solution:**
1. Use smaller batches: `npm run load-test -- -n 1000`
2. Enable ramp-up: `npm run load-test -- --ramp-up`
3. Monitor with: `docker stats` or `ps aux | grep node`

---

## Examples

### Example 1: Recovery After Outage

```bash
# 1. Check how many jobs failed
npm run dlq:stats

# 2. Inspect a few to understand the issue
npm run dlq:list -- -q shopify-webhooks -e 5

# 3. Show details of a specific failure
npm run dlq:show -- -q shopify-webhooks -j evt_shopify_12345

# 4. After fixing the issue, replay all
npm run dlq:replay-all -- -q shopify-webhooks --confirm
```

### Example 2: Pre-Launch Load Testing

```bash
# 1. Start with baseline
npm run load-test -- -n 100 -c 10

# 2. Increase load gradually
npm run load-test -- -n 1000 -c 50

# 3. Run stress test
npm run load-test:stress

# 4. Verify spike handling
npm run load-test:spike

# 5. Final endurance test
npm run load-test:endurance
```

### Example 3: Investigating Recurring Failures

```bash
# 1. Get all failed jobs as JSON
npm run dlq:list -- -q shopify-webhooks --json > failures.json

# 2. Analyze patterns (external tool)
cat failures.json | jq '.[] | .failedReason' | sort | uniq -c

# 3. Inspect specific failure type
npm run dlq:show -- -q shopify-webhooks -j <jobId>

# 4. Replay with modified data (use API)
curl -X POST http://localhost:3000/api/queues/replay \
  -H "Content-Type: application/json" \
  -d '{"action": "replay-single", "queueName": "shopify-webhooks", "jobId": "<jobId>"}'
```

---

## API Reference

### Replay Functions

```typescript
// lib/queues/replay.ts

// Replay single job
replayFailedJob(
  queueName: string,
  jobId: string,
  options?: ReplayOptions
): Promise<ReplayResult>

// Replay multiple jobs
replayFailedJobs(
  queueName: string,
  jobIds: string[],
  options?: ReplayOptions
): Promise<ReplayResult[]>

// Replay all failed jobs
replayAllFailedJobs(
  queueName: string,
  options?: ReplayOptions
): Promise<ReplayResult[]>

// Retry job (move to waiting)
retryFailedJob(
  queueName: string,
  jobId: string
): Promise<ReplayResult>

// Get failed job details
getFailedJobsDetails(
  queueName: string,
  start?: number,
  end?: number
): Promise<FailedJobDetails[]>
```

### Types

```typescript
interface ReplayOptions {
  clearFailureReason?: boolean;
  modifyData?: (data: any) => any;
  attempts?: number;
  delay?: number;
}

interface ReplayResult {
  success: boolean;
  jobId: string;
  newJobId?: string;
  error?: string;
}
```

---

## Next Steps

1. ✅ Set up regular DLQ monitoring
2. ✅ Run baseline load tests
3. ✅ Document failure patterns
4. ✅ Create alerting for failed jobs
5. ✅ Establish replay procedures
6. ✅ Schedule weekly load tests

For more information, see:
- [Event Schema Documentation](./EVENT_SCHEMA.md)
- [Webhook System Guide](./WEBHOOK_SYSTEM_GUIDE.md)
- [Quick Start Guide](./QUICK_START.md)
