# Monitoring Implementation - Status Update

## ✅ Completed

### 1. Core Monitoring Infrastructure
- ✅ Created `lib/monitoring/metrics.ts` with 50+ Prometheus metrics
- ✅ Created `lib/monitoring/sentry.ts` for error tracking
- ✅ Created `lib/monitoring/queue-metrics-collector.ts` for automatic metrics collection
- ✅ Created `lib/monitoring/health-check.ts` for health monitoring
- ✅ Fixed all TypeScript compilation errors in monitoring modules

### 2. Worker Metrics Architecture
- ✅ Added worker-specific metrics:
  - `webhook_jobs_processed_total{integration, status}` - Counter
  - `webhook_job_duration_seconds{integration}` - Histogram
  - `webhook_active_jobs{integration}` - Gauge
- ✅ Created `startMetricsServer()` function to expose `/metrics` and `/health` endpoints
- ✅ Created `stopMetricsServer()` function for graceful shutdown

### 3. Worker Updates
- ✅ **Shopify Worker** (`lib/workers/shopify-webhook-worker.ts`):
  - Added metrics imports
  - Added `workerActiveJobsGauge.inc()` at job start
  - Added `jobsProcessedCounter.inc()` on success/failure
  - Added `jobDurationHistogram.observe()` for duration tracking
  - Added `workerActiveJobsGauge.dec()` in finally block
  - Integrated Sentry error capture
  - Added metrics server startup on port 9100
  - Added metrics server shutdown in graceful shutdown
  
- ✅ **Slack Worker** (`lib/workers/slack-webhook-worker.ts`):
  - Added metrics imports
  - Added `workerActiveJobsGauge.inc()` at job start
  - Added `jobsProcessedCounter.inc()` on success/failure
  - Added `jobDurationHistogram.observe()` for duration tracking
  - Added `workerActiveJobsGauge.dec()` in finally block
  - Integrated Sentry error capture
  - Added metrics server startup on port 9101
  - Added metrics server shutdown in graceful shutdown

### 4. Prometheus Configuration
- ✅ Updated `monitoring/prometheus.yml`:
  - Added scrape config for Next.js app (:3000/api/metrics)
  - Added scrape config for Shopify worker (:9100/metrics)
  - Added scrape config for Slack worker (:9101/metrics)
  - Added scrape config for Gmail worker (:9102/metrics)
  - Added scrape config for Outlook worker (:9103/metrics)
  - Added scrape config for Meta worker (:9104/metrics)
  - Added Redis exporter scrape config
  - Fixed to use `host.docker.internal` instead of `localhost`

### 5. Docker Configuration
- ✅ `docker-compose.yml` includes:
  - Redis (port 6379)
  - Prometheus (port 9090)
  - Grafana (port 3003)
  - Redis Exporter (port 9121)

### 6. Documentation
- ✅ Created `docs/WORKER_METRICS_ARCHITECTURE.md` with:
  - Architecture diagram
  - Worker port assignments
  - Metrics exposed by each worker
  - How to start workers
  - Prometheus configuration details
  - Troubleshooting guide
  - Best practices
  - Example PromQL queries

### 7. API Endpoints
- ✅ Created `app/api/metrics/route.ts` - Exposes Prometheus metrics at /api/metrics
- ✅ Created `app/api/health/route.ts` - Health check endpoint
- ✅ Updated Shopify webhook endpoint with metrics recording

## ⏳ Remaining Work

### 1. Update Remaining Workers
Need to add metrics integration to 3 more workers:

#### Gmail Worker (`lib/workers/gmail-webhook-worker.ts`)
- [ ] Add monitoring imports
- [ ] Add `workerActiveJobsGauge` tracking
- [ ] Add `jobsProcessedCounter` tracking
- [ ] Add `jobDurationHistogram` tracking
- [ ] Add Sentry integration
- [ ] Add metrics server on port 9102

#### Outlook Worker (`lib/workers/outlook-webhook-worker.ts`)
- [ ] Add monitoring imports
- [ ] Add `workerActiveJobsGauge` tracking
- [ ] Add `jobsProcessedCounter` tracking
- [ ] Add `jobDurationHistogram` tracking
- [ ] Add Sentry integration
- [ ] Add metrics server on port 9103

#### Meta Worker (`lib/workers/meta-webhook-worker.ts`)
- [ ] Add monitoring imports
- [ ] Add `workerActiveJobsGauge` tracking
- [ ] Add `jobsProcessedCounter` tracking
- [ ] Add `jobDurationHistogram` tracking
- [ ] Add Sentry integration
- [ ] Add metrics server on port 9104

### 2. Update Remaining Webhook Endpoints
Need to add metrics recording to webhook listeners:
- [ ] Slack webhook endpoint (`app/api/integrations/slack/webhooks/listener/route.ts`)
- [ ] Gmail webhook endpoint (if exists)
- [ ] Outlook webhook endpoint (if exists)
- [ ] Meta webhook endpoint (if exists)

### 3. Testing & Verification
- [ ] Test Shopify worker metrics exposure (curl localhost:9100/metrics)
- [ ] Test Slack worker metrics exposure (curl localhost:9101/metrics)
- [ ] Verify Prometheus scrapes all workers successfully
- [ ] Verify metrics appear in Prometheus UI (localhost:9090)
- [ ] Verify metrics visualized in Grafana (localhost:3003)
- [ ] Test with actual webhook payloads
- [ ] Load testing to verify metrics under load

### 4. Grafana Dashboards
- [ ] Update dashboard panels to use worker-specific metrics
- [ ] Add panels for per-worker processing rates
- [ ] Add panels for per-worker error rates
- [ ] Add panels for active jobs per worker
- [ ] Add panels for job duration percentiles per worker

### 5. Alerting
- [ ] Configure alert rules in Prometheus
- [ ] Set up notifications (email, Slack, etc.)
- [ ] Test alert triggers

## Quick Start

### 1. Start Monitoring Stack
```bash
docker-compose up -d
```

### 2. Start Workers
```bash
# With metrics ports
METRICS_PORT=9100 npm run worker:shopify &
METRICS_PORT=9101 npm run worker:slack &
# ... (other workers)
```

Or use the combined script:
```bash
npm run workers
```

### 3. Access Dashboards
- Grafana: http://localhost:3003 (admin/admin)
- Prometheus: http://localhost:9090
- Bull Board: http://localhost:3001

### 4. Test Metrics
```bash
# Check Shopify worker metrics
curl http://localhost:9100/metrics

# Check Slack worker metrics
curl http://localhost:9101/metrics

# Check Prometheus targets
open http://localhost:9090/targets
```

## Architecture Benefits

### Before (App-Level Metrics)
```
Webhook → Next.js App → Records Metric → Enqueues Job
                                              ↓
                                         Worker Processes
                                              ↓
                                         (No Metrics)
```
**Problem**: Metrics only recorded at webhook receipt, not during actual processing.

### After (Worker-Level Metrics)
```
Webhook → Next.js App → Enqueues Job
                             ↓
                        Worker Processes → Records Metrics
                             ↓
                        Exposes /metrics
                             ↓
                        Prometheus Scrapes
```
**Solution**: Metrics recorded where processing happens, providing accurate real-time data.

## Metrics Flow

1. **Webhook Received** → `webhooksReceivedTotal++` at endpoint
2. **Job Enqueued** → `queueSizeGauge++`
3. **Worker Starts Job** → `workerActiveJobsGauge++`
4. **Job Processes** → Duration tracked
5. **Job Completes** → `jobsProcessedCounter++`, `workerActiveJobsGauge--`
6. **Prometheus Scrapes** → Every 15s from worker port
7. **Grafana Displays** → Real-time dashboard updates

## Current Status Summary

| Component | Status | Notes |
|-----------|--------|-------|
| Metrics Infrastructure | ✅ Complete | 50+ metrics defined |
| Sentry Integration | ✅ Complete | Error tracking configured |
| Shopify Worker | ✅ Complete | Metrics + Sentry integrated, port 9100 |
| Slack Worker | ✅ Complete | Metrics + Sentry integrated, port 9101 |
| Gmail Worker | ⏳ Pending | Needs metrics integration |
| Outlook Worker | ⏳ Pending | Needs metrics integration |
| Meta Worker | ⏳ Pending | Needs metrics integration |
| Prometheus Config | ✅ Complete | All workers configured |
| Docker Compose | ✅ Complete | All services defined |
| Grafana Dashboards | ⏳ Needs Update | Basic dashboard exists, needs worker-specific panels |
| Documentation | ✅ Complete | Architecture & troubleshooting docs |

## Next Steps

1. **Update remaining 3 workers** (Gmail, Outlook, Meta) following the Shopify/Slack pattern
2. **Test complete flow** with actual webhooks
3. **Update Grafana dashboard** with worker-specific visualizations
4. **Set up alerting rules** for error rates and worker health
5. **Load test** to verify metrics accuracy under load
