# Load Testing Guide

## Quick Reference

```bash
# Quick tests
npm run load-test                    # Standard: 1k events, 50 concurrent
npm run load-test:stress             # Stress: 10k events, 100 concurrent
npm run load-test:spike              # Spike: 5k events, 500 concurrent
npm run load-test:endurance          # Endurance: 100k events over 10 min

# Custom test
npm run load-test -- -n 2000 -c 100 -t shopify --ramp-up
```

---

## Test Scenarios

### 1. Baseline Performance Test

**Objective:** Establish baseline metrics for normal operation

**Configuration:**
```bash
npm run load-test -- \
  --events 1000 \
  --concurrency 50 \
  --type mixed
```

**Expected Results:**
- ✅ Success Rate: >99%
- ✅ Average Rate: >100 events/sec
- ✅ Queue Backlog: <500 waiting

**When to Run:** After system changes, before deployment

---

### 2. Stress Test

**Objective:** Test system under sustained high load

**Configuration:**
```bash
npm run load-test:stress
# Or custom:
npm run load-test -- \
  --events 10000 \
  --concurrency 100 \
  --type mixed \
  --ramp-up
```

**Expected Results:**
- ✅ Success Rate: >95%
- ✅ Average Rate: >80 events/sec
- ✅ No memory leaks
- ✅ Workers stay responsive

**When to Run:** Weekly, before major releases

---

### 3. Spike Test

**Objective:** Test sudden traffic burst (e.g., flash sale)

**Configuration:**
```bash
npm run load-test:spike
# Or custom:
npm run load-test -- \
  --events 5000 \
  --concurrency 500 \
  --type shopify
```

**Expected Results:**
- ⚠️ Success Rate: >90% (some queuing expected)
- ⚠️ Average Rate: >50 events/sec
- ✅ System recovers after spike
- ✅ No crashes or deadlocks

**When to Run:** Before expected high-traffic events (Black Friday, etc.)

---

### 4. Endurance Test

**Objective:** Verify long-term stability

**Configuration:**
```bash
npm run load-test:endurance
# Or custom:
npm run load-test -- \
  --events 100000 \
  --concurrency 20 \
  --duration 600000 \
  --type mixed
```

**Expected Results:**
- ✅ Success Rate: >99%
- ✅ Consistent performance over time
- ✅ No memory leaks
- ✅ No connection pool exhaustion

**When to Run:** Monthly, after infrastructure changes

---

### 5. Shopify-Specific Test

**Objective:** Test Shopify webhook processing capacity

**Configuration:**
```bash
npm run load-test -- \
  --events 5000 \
  --concurrency 100 \
  --type shopify
```

**Simulates:**
- orders/create (25%)
- products/update (25%)
- customers/create (20%)
- orders/updated (15%)
- customers/update (15%)

---

### 6. Slack-Specific Test

**Objective:** Test Slack event processing capacity

**Configuration:**
```bash
npm run load-test -- \
  --events 5000 \
  --concurrency 100 \
  --type slack
```

**Simulates:**
- message (30%)
- app_mention (20%)
- reaction_added (20%)
- channel_created (15%)
- member_joined_channel (15%)

---

## Test Planning Matrix

| Test Type | Events | Concurrency | Duration | Ramp-Up | Frequency |
|-----------|--------|-------------|----------|---------|-----------|
| Baseline | 1,000 | 50 | N/A | No | After changes |
| Stress | 10,000 | 100 | N/A | Yes | Weekly |
| Spike | 5,000 | 500 | N/A | No | Before events |
| Endurance | 100,000 | 20 | 10 min | No | Monthly |
| Custom | Variable | Variable | Variable | Variable | As needed |

---

## Performance Targets

### Development Environment

| Metric | Target | Warning | Critical |
|--------|--------|---------|----------|
| Success Rate | >99% | 95-99% | <95% |
| Avg Throughput | >100/sec | 50-100/sec | <50/sec |
| Queue Backlog | <1000 | 1000-5000 | >5000 |
| Memory Usage | <500MB | 500MB-1GB | >1GB |

### Production Environment

| Metric | Target | Warning | Critical |
|--------|--------|---------|----------|
| Success Rate | >99.9% | 99-99.9% | <99% |
| Avg Throughput | >500/sec | 200-500/sec | <200/sec |
| Queue Backlog | <2000 | 2000-10000 | >10000 |
| Memory Usage | <2GB | 2GB-4GB | >4GB |

---

## Pre-Test Checklist

**Before running load tests:**

- [ ] Workers are running (`ps aux | grep "start-workers"`)
- [ ] Redis is accessible (`redis-cli ping`)
- [ ] Bull Board is running (`curl http://localhost:3001`)
- [ ] Sufficient disk space (`df -h`)
- [ ] No other heavy processes running
- [ ] Environment variables configured (.env.local)

**Monitor during test:**

```bash
# Terminal 1: Run test
npm run load-test:stress

# Terminal 2: Watch queue status
watch -n 2 'node_modules/.bin/tsx scripts/check-queue-status.ts'

# Terminal 3: Monitor resources
htop  # or top on macOS
```

---

## Analyzing Results

### Understanding Output

```
📈 Load Test Results
================================================================================
✅ Completed: 9950/10000
❌ Failed: 50
⏱️  Total Time: 85.23s
📊 Average Rate: 116.74 events/sec
💾 Success Rate: 99.50%
================================================================================
```

**Metrics Explained:**
- **Completed**: Events successfully enqueued
- **Failed**: Events that couldn't be enqueued (network/Redis errors)
- **Total Time**: Test duration
- **Average Rate**: Events enqueued per second
- **Success Rate**: Percentage of successful enqueues

### Common Issues and Solutions

#### Low Success Rate (<95%)

**Symptoms:**
```
❌ Failed: 500
💾 Success Rate: 95.00%
```

**Causes:**
1. Redis connection pool exhausted
2. Network latency
3. Insufficient resources

**Solutions:**
```typescript
// Increase Redis pool size in lib/queues/redis.ts
maxRetriesPerRequest: 10,
enableReadyCheck: true,
maxLoadingRetryTime: 10000,
```

#### Low Throughput (<50 events/sec)

**Symptoms:**
```
📊 Average Rate: 45.32 events/sec
```

**Causes:**
1. CPU bottleneck
2. Redis network latency
3. Insufficient concurrency

**Solutions:**
```bash
# Increase worker concurrency in .env.local
SHOPIFY_WEBHOOK_WORKER_CONCURRENCY=10
SLACK_WEBHOOK_WORKER_CONCURRENCY=20

# Restart workers
pkill -f start-workers
npm run workers
```

#### High Queue Backlog

**Symptoms:**
```
📊 Current Queue Status:
   Shopify: 8500 waiting, 5 active
```

**Causes:**
1. Workers not processing fast enough
2. External API rate limits (Supabase, Shopify)
3. Worker errors

**Solutions:**
1. Scale workers horizontally (run multiple instances)
2. Increase worker concurrency
3. Check worker logs for errors
4. Optimize worker processing logic

---

## Advanced Testing

### Custom Event Distributions

Create custom test with specific event mix:

```bash
# Modify scripts/load-test.ts
const shopifyTopics = [
  { topic: 'orders/create', weight: 40 },
  { topic: 'products/update', weight: 30 },
  { topic: 'customers/create', weight: 20 },
  { topic: 'orders/fulfilled', weight: 10 },
];
```

### Gradual Ramp-Up

Test system response to increasing load:

```bash
# Phase 1: Warm-up
npm run load-test -- -n 500 -c 10

# Phase 2: Normal load
npm run load-test -- -n 2000 -c 50

# Phase 3: High load
npm run load-test -- -n 5000 -c 100

# Phase 4: Peak load
npm run load-test -- -n 10000 -c 200
```

### Duration-Based Testing

Run test for specific duration:

```bash
# Run for 5 minutes
npm run load-test -- \
  --events 999999 \
  --concurrency 50 \
  --duration 300000
```

---

## Production Load Testing

### Safety Checklist

**Before testing production:**

- [ ] Schedule during low-traffic period
- [ ] Notify team members
- [ ] Create database backup
- [ ] Set up monitoring alerts
- [ ] Have rollback plan ready
- [ ] Use test Shopify store
- [ ] Use test Slack workspace

### Progressive Rollout

```bash
# Step 1: Minimal load (1% of expected)
npm run load-test -- -n 100 -c 5

# Step 2: Low load (10%)
npm run load-test -- -n 1000 -c 20

# Step 3: Medium load (50%)
npm run load-test -- -n 5000 -c 50

# Step 4: Full load (100%)
npm run load-test -- -n 10000 -c 100

# Step 5: Peak load (150%)
npm run load-test -- -n 15000 -c 150
```

### Monitoring Commands

```bash
# Watch Redis memory
watch -n 1 'redis-cli INFO memory | grep used_memory_human'

# Watch queue sizes
watch -n 2 'redis-cli LLEN bull:shopify-webhooks:wait'

# Watch worker processes
watch -n 5 'ps aux | grep start-workers'

# Watch Bull Board
open http://localhost:3001
```

---

## Performance Benchmarks

### Hardware Recommendations

**Minimum (Development):**
- 2 CPU cores
- 4GB RAM
- Redis: 512MB memory limit

**Recommended (Production):**
- 4+ CPU cores
- 8GB+ RAM
- Redis: 2GB+ memory limit
- SSD storage

### Expected Throughput

| Setup | Events/sec | Notes |
|-------|------------|-------|
| Local (M1 Mac) | 100-200 | Development testing |
| VPS (2 core, 4GB) | 200-400 | Small production |
| VPS (4 core, 8GB) | 400-800 | Medium production |
| VPS (8 core, 16GB) | 800-1500+ | Large production |

*Assuming optimized workers and managed Redis (Upstash, etc.)*

---

## Continuous Testing

### GitHub Actions Workflow

```yaml
# .github/workflows/load-test.yml
name: Weekly Load Test

on:
  schedule:
    - cron: '0 0 * * 0'  # Every Sunday at midnight
  workflow_dispatch:

jobs:
  load-test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
        with:
          node-version: '18'
      
      - name: Install dependencies
        run: npm ci
      
      - name: Start Redis
        run: docker run -d -p 6379:6379 redis:7-alpine
      
      - name: Run workers
        run: npm run workers &
      
      - name: Run load test
        run: npm run load-test:stress
      
      - name: Upload results
        uses: actions/upload-artifact@v3
        with:
          name: load-test-results
          path: test-results.json
```

### Local Scheduled Tests

```bash
# Add to crontab (macOS/Linux)
# Run load test every day at 2 AM
0 2 * * * cd /path/to/storelyAI && npm run load-test:stress >> load-test.log 2>&1
```

---

## Troubleshooting

### Test Hangs or Times Out

```bash
# Check Redis connection
redis-cli ping

# Check workers
ps aux | grep start-workers

# Check network
netstat -an | grep 6379
```

### High Memory Usage

```bash
# Monitor Node.js memory
node --expose-gc scripts/load-test.ts run -n 1000

# Check for memory leaks
npm install -g clinic
clinic doctor -- node scripts/load-test.ts run -n 1000
```

### Redis Connection Errors

```
Error: ECONNREFUSED 127.0.0.1:6379
```

**Solution:**
```bash
# Start Redis
redis-server

# Or using Docker
docker run -d -p 6379:6379 redis:7-alpine
```

---

## Best Practices

1. **Start Small**: Begin with low load and increase gradually
2. **Monitor Continuously**: Watch metrics in real-time
3. **Test Regularly**: Schedule weekly/monthly tests
4. **Document Results**: Keep records of test outcomes
5. **Simulate Realistic Load**: Use production-like event distributions
6. **Test Edge Cases**: Include spike and endurance tests
7. **Verify Recovery**: Ensure system recovers after load spikes
8. **Clean Up**: Remove test data after completion

---

## Next Steps

1. ✅ Run baseline test: `npm run load-test`
2. ✅ Review results and tune workers
3. ✅ Run stress test: `npm run load-test:stress`
4. ✅ Set up monitoring dashboard
5. ✅ Schedule regular testing
6. ✅ Document performance baselines

For more information, see:
- [Advanced Queue Management](./ADVANCED_QUEUE_MANAGEMENT.md)
- [Event Schema Documentation](./EVENT_SCHEMA.md)
- [Webhook System Guide](./WEBHOOK_SYSTEM_GUIDE.md)
