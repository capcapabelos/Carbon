# Webhook System Monitoring & Observability Guide

**Last Updated:** November 19, 2025  
**Version:** 1.0.0

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Metrics System (Prometheus)](#metrics-system-prometheus)
4. [Error Tracking (Sentry)](#error-tracking-sentry)
5. [Visualization (Grafana)](#visualization-grafana)
6. [Setup & Installation](#setup--installation)
7. [Configuration](#configuration)
8. [Available Metrics](#available-metrics)
9. [Alerts & Notifications](#alerts--notifications)
10. [Best Practices](#best-practices)
11. [Troubleshooting](#troubleshooting)

---

## Overview

The StorelyAI webhook system includes comprehensive monitoring and observability features powered by:

- **Prometheus**: Time-series metrics collection and storage
- **Grafana**: Metrics visualization and dashboards
- **Sentry**: Error tracking and performance monitoring
- **Health Checks**: System health monitoring endpoints

### Key Features

✅ Real-time metrics collection  
✅ Custom Grafana dashboards  
✅ Automatic error tracking  
✅ Performance monitoring  
✅ Alert configuration  
✅ Health check endpoints  
✅ Redis metrics  
✅ Queue metrics  
✅ Worker health monitoring  

---

## Architecture

```
┌─────────────────┐
│  Webhook API    │
│   Endpoints     │
└────────┬────────┘
         │
         ▼
┌─────────────────┐      ┌──────────────┐
│  BullMQ Queues  │◄─────┤   Redis      │
└────────┬────────┘      └──────────────┘
         │                       │
         ▼                       ▼
┌─────────────────┐      ┌──────────────┐
│    Workers      │      │Redis Exporter│
│  (Processing)   │      └──────┬───────┘
└────────┬────────┘             │
         │                      │
         ▼                      ▼
┌─────────────────┐      ┌──────────────┐
│   Metrics API   │─────►│  Prometheus  │
│  /api/metrics   │      └──────┬───────┘
└─────────────────┘             │
         │                      │
         ▼                      ▼
┌─────────────────┐      ┌──────────────┐
│     Sentry      │      │   Grafana    │
│ (Error Track)   │      │ (Dashboard)  │
└─────────────────┘      └──────────────┘
```

---

## Metrics System (Prometheus)

### What is Prometheus?

Prometheus is an open-source monitoring system that:
- Collects time-series metrics
- Stores data efficiently
- Provides a powerful query language (PromQL)
- Supports alerting

### Metrics Endpoint

The application exposes Prometheus-compatible metrics at:

```
GET /api/metrics
```

**Response Format:** Prometheus text format

**Example:**
```
# HELP webhooks_received_total Total number of webhooks received
# TYPE webhooks_received_total counter
webhooks_received_total{source="shopify",topic="orders/create",status="success"} 1234

# HELP webhook_processing_duration_seconds Webhook processing duration in seconds
# TYPE webhook_processing_duration_seconds histogram
webhook_processing_duration_seconds_bucket{source="shopify",topic="orders/create",le="0.5"} 1000
```

### Metric Categories

#### 1. Webhook Metrics
- `webhooks_received_total`: Total webhooks received
- `webhooks_enqueued_total`: Total webhooks enqueued
- `webhooks_processed_total`: Total webhooks processed
- `webhook_processing_failures_total`: Total processing failures
- `webhook_processing_duration_seconds`: Processing time histogram
- `webhook_enqueue_latency_seconds`: Enqueue time histogram
- `duplicate_webhooks_total`: Duplicate webhooks detected

#### 2. Queue Metrics
- `queue_size`: Current waiting jobs
- `queue_active_jobs`: Jobs being processed
- `queue_delayed_jobs`: Scheduled jobs
- `queue_failed_jobs`: Failed jobs count
- `job_retries_total`: Total job retries
- `job_waiting_time_seconds`: Time in queue

#### 3. Worker Metrics
- `worker_health`: Worker health status (1=healthy, 0=unhealthy)
- `worker_restarts_total`: Worker restart count
- `worker_concurrency`: Worker concurrency setting

#### 4. Redis Metrics
- `redis_connection_errors_total`: Connection errors
- `redis_operation_duration_seconds`: Operation latency
- `redis_memory_usage_bytes`: Memory usage

#### 5. Integration-Specific Metrics
- `shopify_api_calls_total`: Shopify API calls
- `slack_api_calls_total`: Slack API calls
- `gmail_api_calls_total`: Gmail API calls
- `outlook_api_calls_total`: Outlook API calls
- `meta_api_calls_total`: Meta API calls

---

## Error Tracking (Sentry)

### What is Sentry?

Sentry provides:
- Real-time error tracking
- Performance monitoring
- Release tracking
- User context
- Breadcrumb trails

### Setup

1. **Get Sentry DSN:**
   - Sign up at [sentry.io](https://sentry.io)
   - Create a new project
   - Copy your DSN

2. **Configure Environment:**
   ```bash
   # .env.local
   SENTRY_DSN=https://your-dsn@sentry.io/project-id
   ```

3. **Initialization:**
   Sentry is automatically initialized when workers start.

### Error Context

Errors are captured with rich context:

```typescript
{
  webhook: {
    source: "shopify",
    topic: "orders/create",
    jobId: "shopify-123-orders/create-456",
    attempt: 2
  },
  tags: {
    webhook_source: "shopify",
    webhook_topic: "orders/create"
  }
}
```

### Features

- **Automatic Error Capture**: Uncaught exceptions and rejections
- **Context Enrichment**: Webhook, worker, and queue context
- **Breadcrumbs**: Event trail leading to errors
- **Performance Tracing**: Transaction monitoring
- **Release Tracking**: Git commit SHA tracking

---

## Visualization (Grafana)

### What is Grafana?

Grafana is a visualization platform that:
- Creates interactive dashboards
- Queries Prometheus metrics
- Provides alerting
- Supports multiple data sources

### Default Dashboard

The system includes a pre-configured dashboard showing:

1. **Webhook Receive Rate**: Incoming webhooks per second
2. **Webhook Processing Rate**: Success vs. failure rates
3. **Queue Size**: Waiting jobs by queue
4. **Failed Jobs Count**: Failed jobs by queue
5. **Processing Duration**: p95 and p99 latency
6. **Worker Health**: Health status of all workers

### Accessing Grafana

```bash
# Start Grafana
docker-compose up -d grafana

# Access at
http://localhost:3001

# Default credentials
Username: admin
Password: admin
```

### Custom Queries

**Average Processing Time:**
```promql
rate(webhook_processing_duration_seconds_sum[5m]) / 
rate(webhook_processing_duration_seconds_count[5m])
```

**Error Rate:**
```promql
rate(webhook_processing_failures_total[5m]) / 
rate(webhooks_received_total[5m])
```

**Queue Backlog:**
```promql
queue_size + queue_delayed_jobs
```

---

## Setup & Installation

### Prerequisites

- Docker & Docker Compose
- Node.js 18+
- Redis running

### Step 1: Install Dependencies

```bash
npm install
```

This installs:
- `prom-client`: Prometheus metrics library
- `@sentry/node`: Sentry error tracking
- `@sentry/profiling-node`: Performance profiling

### Step 2: Configure Environment

Add to `.env.local`:

```bash
# Sentry Configuration
SENTRY_DSN=https://your-dsn@sentry.io/project-id
SENTRY_DEV_MODE=false  # Set to true to send errors in development

# Optional: Custom Prometheus/Grafana ports
PROMETHEUS_PORT=9090
GRAFANA_PORT=3001
```

### Step 3: Start Monitoring Stack

```bash
# Start Redis, Prometheus, Grafana, and Redis Exporter
docker-compose up -d

# Verify services
docker-compose ps
```

Expected output:
```
NAME                        STATUS
storelyai-redis             Up
storelyai-prometheus        Up
storelyai-grafana           Up
storelyai-redis-exporter    Up
```

### Step 4: Start Workers

```bash
# Start workers with monitoring enabled
npm run workers
```

### Step 5: Verify Setup

1. **Metrics Endpoint:**
   ```bash
   curl http://localhost:3000/api/metrics
   ```

2. **Health Check:**
   ```bash
   curl http://localhost:3000/api/health
   ```

3. **Prometheus Targets:**
   Open http://localhost:9090/targets
   
4. **Grafana Dashboard:**
   Open http://localhost:3001

---

## Configuration

### Prometheus Configuration

Edit `monitoring/prometheus.yml`:

```yaml
global:
  scrape_interval: 15s  # How often to scrape metrics
  
scrape_configs:
  - job_name: 'storelyai-webhooks'
    static_configs:
      - targets:
          - 'localhost:3000'  # Your app URL
    metrics_path: '/api/metrics'
```

### Alert Rules

Edit `monitoring/alerts.yml`:

```yaml
groups:
  - name: webhook_alerts
    rules:
      - alert: HighWebhookFailureRate
        expr: rate(webhook_processing_failures_total[5m]) > 0.1
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "High webhook failure rate"
```

### Grafana Dashboard

Import dashboard:
1. Open Grafana → Dashboards → Import
2. Upload `monitoring/grafana-dashboard.json`
3. Select Prometheus as data source

---

## Available Metrics

### Webhook Metrics

| Metric | Type | Labels | Description |
|--------|------|--------|-------------|
| `webhooks_received_total` | Counter | source, topic, status | Total webhooks received |
| `webhooks_enqueued_total` | Counter | source, topic | Successfully enqueued webhooks |
| `webhooks_processed_total` | Counter | source, topic, status | Processed webhooks |
| `webhook_processing_duration_seconds` | Histogram | source, topic, status | Processing time |
| `duplicate_webhooks_total` | Counter | source, topic | Duplicate webhooks |

### Queue Metrics

| Metric | Type | Labels | Description |
|--------|------|--------|-------------|
| `queue_size` | Gauge | queue_name | Waiting jobs |
| `queue_active_jobs` | Gauge | queue_name | Processing jobs |
| `queue_failed_jobs` | Gauge | queue_name | Failed jobs |
| `job_retries_total` | Counter | queue_name, job_type | Job retries |

### Worker Metrics

| Metric | Type | Labels | Description |
|--------|------|--------|-------------|
| `worker_health` | Gauge | worker_name, queue_name | Health status |
| `worker_restarts_total` | Counter | worker_name, reason | Restart count |
| `worker_concurrency` | Gauge | worker_name | Concurrency setting |

---

## Alerts & Notifications

### Pre-configured Alerts

1. **HighWebhookFailureRate**: Failure rate > 10% for 5 minutes
2. **QueueSizeGrowing**: Queue > 500 jobs for 10 minutes
3. **HighFailedJobCount**: Failed jobs > 100 for 5 minutes
4. **WorkerUnhealthy**: Worker unhealthy for 2 minutes
5. **RedisConnectionErrors**: Redis errors detected
6. **SlowWebhookProcessing**: p95 latency > 30s for 10 minutes

### Alert Configuration

Edit `monitoring/alerts.yml` to customize thresholds:

```yaml
- alert: HighWebhookFailureRate
  expr: rate(webhook_processing_failures_total[5m]) > 0.1  # Change threshold
  for: 5m  # Change duration
```

### Notification Channels

Configure in Grafana:
1. **Alerting** → **Contact Points**
2. Add channels:
   - Email
   - Slack
   - PagerDuty
   - Webhook

---

## Best Practices

### 1. Metric Naming
- Use consistent prefixes (webhook_, queue_, worker_)
- Include units in names (\_seconds, \_bytes)
- Use descriptive labels

### 2. Alert Tuning
- Start with conservative thresholds
- Reduce false positives
- Use multiple severity levels

### 3. Dashboard Organization
- Group related metrics
- Use consistent time ranges
- Add helpful annotations

### 4. Error Tracking
- Add context to errors
- Use breadcrumbs for debugging
- Set up release tracking

### 5. Performance
- Keep scrape intervals reasonable (15-60s)
- Use recording rules for complex queries
- Limit retention period based on needs

---

## Troubleshooting

### No Metrics in Prometheus

**Problem:** Prometheus not scraping metrics

**Solutions:**
1. Check application is running: `curl http://localhost:3000/api/metrics`
2. Verify Prometheus config: `monitoring/prometheus.yml`
3. Check Prometheus targets: http://localhost:9090/targets
4. Check firewall rules

### Grafana Not Showing Data

**Problem:** Dashboard is empty

**Solutions:**
1. Verify Prometheus data source is configured
2. Check time range selection
3. Verify metrics exist: http://localhost:9090/graph
4. Check Grafana logs: `docker logs storelyai-grafana`

### Sentry Not Receiving Errors

**Problem:** Errors not appearing in Sentry

**Solutions:**
1. Verify `SENTRY_DSN` is set correctly
2. Check `SENTRY_DEV_MODE` in development
3. Verify network connectivity to Sentry
4. Check worker logs for initialization

### High Memory Usage

**Problem:** Prometheus/Redis using too much memory

**Solutions:**
1. Reduce retention period in Prometheus
2. Adjust Redis `maxmemory` setting
3. Use recording rules for aggregations
4. Clean up old metrics

### Missing Metrics

**Problem:** Some metrics not appearing

**Solutions:**
1. Trigger the event (send a webhook)
2. Check metric is registered in `lib/monitoring/metrics.ts`
3. Verify metric is being recorded in worker
4. Check for typos in metric names

---

## Health Check API

### Detailed Health Check

```bash
GET /api/health
```

**Response:**
```json
{
  "status": "healthy",
  "timestamp": "2025-11-19T10:00:00.000Z",
  "checks": {
    "redis": {
      "status": "healthy",
      "latency": 5
    },
    "queues": {
      "shopify-webhooks": {
        "status": "healthy",
        "metrics": {
          "waiting": 10,
          "active": 5,
          "delayed": 0,
          "failed": 2
        }
      }
    },
    "overall": {
      "healthy": 5,
      "degraded": 1,
      "unhealthy": 0
    }
  }
}
```

### Simple Health Check

```bash
GET /api/health?simple=true
```

**Response:**
```json
{
  "status": "ok",
  "timestamp": "2025-11-19T10:00:00.000Z"
}
```

---

## Summary

The monitoring and observability system provides:

✅ **Real-time Metrics**: Track webhook processing, queue health, and worker status  
✅ **Error Tracking**: Automatic error capture with rich context  
✅ **Visualization**: Pre-built Grafana dashboards  
✅ **Alerting**: Configurable alerts for critical issues  
✅ **Health Checks**: API endpoints for load balancers  
✅ **Performance Monitoring**: Track latency and throughput  

For questions or issues, refer to:
- Prometheus docs: https://prometheus.io/docs/
- Grafana docs: https://grafana.com/docs/
- Sentry docs: https://docs.sentry.io/

---

**Next Steps:**
1. Install dependencies: `npm install`
2. Configure Sentry DSN in `.env.local`
3. Start monitoring stack: `docker-compose up -d`
4. Access Grafana: http://localhost:3001
5. Send test webhooks and observe metrics
