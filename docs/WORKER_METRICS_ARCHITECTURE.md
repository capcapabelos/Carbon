# Worker Metrics Architecture

## Overview

Each webhook worker now exposes its own metrics server on a dedicated port. This architecture allows Prometheus to scrape metrics directly from the workers where the actual processing happens, providing more accurate and real-time insights into system performance.

## Architecture

```
┌─────────────────┐
│   Next.js App   │ Port 3000
│  /api/metrics   │ (General app metrics)
└─────────────────┘
         │
         │
    ┌────┴────────────────────────────┐
    │                                  │
    ▼                                  ▼
┌─────────────┐              ┌──────────────┐
│   Workers   │              │  Prometheus  │ Port 9090
│             │              │  (Scraping)  │
│  Shopify    │◄─────────────┤              │
│  Slack      │              │  Targets:    │
│  Gmail      │              │  - App :3000 │
│  Outlook    │              │  - Workers:  │
│  Meta       │              │    9100-9104 │
└─────────────┘              └──────────────┘
     │                              │
     │ Expose metrics on            │ Scrape every 15s
     │ ports 9100-9104              │
     │                              │
     ▼                              ▼
┌──────────────────────┐    ┌──────────────┐
│  Worker Metrics      │───▶│   Grafana    │ Port 3003
│  - Jobs processed    │    │ Dashboards   │
│  - Job duration      │    └──────────────┘
│  - Active jobs       │
│  - Queue health      │
└──────────────────────┘
```

## Worker Ports

Each worker runs its own HTTP metrics server:

| Worker   | Port | Integration | Environment Variable |
|----------|------|-------------|---------------------|
| Shopify  | 9100 | shopify     | SHOPIFY_METRICS_PORT |
| Slack    | 9101 | slack       | SLACK_METRICS_PORT   |
| Gmail    | 9102 | gmail       | GMAIL_METRICS_PORT   |
| Outlook  | 9103 | outlook     | OUTLOOK_METRICS_PORT |
| Meta     | 9104 | meta        | META_METRICS_PORT    |

## Metrics Exposed

Each worker exposes the following endpoints:

### `/metrics` - Prometheus Metrics

Worker-specific metrics:
- `webhook_jobs_processed_total{integration, status}` - Counter of processed jobs
- `webhook_job_duration_seconds{integration}` - Histogram of job processing duration
- `webhook_active_jobs{integration}` - Gauge of currently processing jobs

Shared metrics (collected from all workers):
- `webhook_received_total{source, topic}` - Total webhooks received
- `webhook_processed_total{source, topic, status}` - Total webhooks processed
- `webhook_queue_size{queue}` - Current queue size
- `webhook_queue_waiting{queue}` - Jobs waiting in queue
- `webhook_queue_active{queue}` - Jobs currently being processed
- `webhook_queue_delayed{queue}` - Delayed jobs
- `webhook_queue_failed{queue}` - Failed jobs

### `/health` - Health Check

Returns JSON:
```json
{
  "status": "ok",
  "integration": "shopify"
}
```

## Starting Workers

### Development (Individual Workers)

Start each worker with its metrics port:

```bash
# Shopify Worker
METRICS_PORT=9100 npm run worker:shopify

# Slack Worker  
METRICS_PORT=9101 npm run worker:slack

# Gmail Worker
METRICS_PORT=9102 npm run worker:gmail

# Outlook Worker
METRICS_PORT=9103 npm run worker:outlook

# Meta Worker
METRICS_PORT=9104 npm run worker:meta
```

### Production (All Workers)

Start all workers using the start-workers script:

```bash
npm run workers
```

The script will:
1. Initialize Sentry
2. Check Redis health
3. Start metrics collection
4. Start all 5 workers with their respective ports
5. Set up graceful shutdown handlers

## Prometheus Configuration

Prometheus scrapes each worker on its dedicated port:

```yaml
scrape_configs:
  # Shopify Worker
  - job_name: 'shopify-worker'
    static_configs:
      - targets: ['host.docker.internal:9100']
    metrics_path: '/metrics'
    scrape_interval: 15s

  # Slack Worker
  - job_name: 'slack-worker'
    static_configs:
      - targets: ['host.docker.internal:9101']
    metrics_path: '/metrics'
    scrape_interval: 15s

  # ... (similar for gmail, outlook, meta)
```

## Monitoring Stack

### 1. Start Docker Services

```bash
docker-compose up -d
```

This starts:
- Redis (port 6379)
- Prometheus (port 9090)
- Grafana (port 3003)
- Redis Exporter (port 9121)

### 2. Start Workers

```bash
npm run workers
```

### 3. Access Monitoring

- **Grafana**: http://localhost:3003 (admin/admin)
- **Prometheus**: http://localhost:9090
- **Bull Board**: http://localhost:3001 (if running)

## Metrics Collection Flow

1. **Webhook Received** → Endpoint records `webhooksReceivedTotal` and enqueues job
2. **Job Queued** → `queueSizeGauge` increments
3. **Worker Picks Job** → `workerActiveJobsGauge` increments
4. **Job Processing** → Duration tracked with `jobDurationHistogram`
5. **Job Completed** → `jobsProcessedCounter` increments, `workerActiveJobsGauge` decrements
6. **Prometheus Scrapes** → Every 15s from all worker ports
7. **Grafana Displays** → Real-time dashboards update

## Key Features

### 1. **Per-Worker Metrics**
Each worker exposes metrics specific to its processing, allowing you to:
- Track performance per integration
- Identify bottlenecks in specific workers
- Scale workers independently based on metrics

### 2. **Real-Time Visibility**
Metrics are updated immediately as jobs are processed:
- Active job count shows current load
- Duration histograms reveal processing time patterns
- Success/failure rates by integration

### 3. **Independent Scraping**
Prometheus scrapes each worker independently:
- No single point of failure
- Workers can be scaled horizontally
- Each worker's metrics are isolated

### 4. **Health Monitoring**
Each worker exposes `/health` endpoint:
- Quick health checks
- Integration-specific status
- Used by orchestration tools (Kubernetes, Docker Swarm)

## Troubleshooting

### Worker Metrics Not Appearing

1. **Check if worker is running:**
   ```bash
   ps aux | grep "worker"
   ```

2. **Check if metrics port is open:**
   ```bash
   curl http://localhost:9100/metrics
   ```

3. **Check Prometheus targets:**
   Visit http://localhost:9090/targets
   - All workers should show as UP
   - Check "Last Scrape" timestamp

4. **Check worker logs:**
   ```bash
   # Look for "Metrics server started" messages
   npm run workers
   ```

### Port Conflicts

If you get "EADDRINUSE" errors:

```bash
# Find process using the port
lsof -i :9100

# Kill the process if needed
kill -9 <PID>
```

### Prometheus Not Scraping

1. **Verify prometheus.yml:**
   - Check targets use `host.docker.internal` (not `localhost`)
   - Verify ports match worker configuration

2. **Restart Prometheus:**
   ```bash
   docker-compose restart prometheus
   ```

3. **Check Docker networking:**
   ```bash
   docker exec -it storelyai-prometheus ping host.docker.internal
   ```

## Best Practices

1. **Set Unique Ports**: Always use unique ports for each worker
2. **Monitor All Workers**: Ensure Prometheus scrapes all active workers
3. **Alert on Failures**: Set up alerts for high error rates or worker downtime
4. **Scale Based on Metrics**: Use active job counts to determine when to scale
5. **Regular Health Checks**: Monitor `/health` endpoints for worker status

## Example Queries

### Job Processing Rate (per integration)
```promql
rate(webhook_jobs_processed_total[5m])
```

### Average Job Duration (per integration)
```promql
rate(webhook_job_duration_seconds_sum[5m]) / rate(webhook_job_duration_seconds_count[5m])
```

### Active Jobs Across All Workers
```promql
sum(webhook_active_jobs)
```

### Success Rate
```promql
rate(webhook_jobs_processed_total{status="success"}[5m]) / rate(webhook_jobs_processed_total[5m])
```

## Next Steps

1. ✅ Workers expose metrics servers (Shopify, Slack complete)
2. ⏳ Update remaining workers (Gmail, Outlook, Meta)
3. ⏳ Test metrics collection
4. ⏳ Update Grafana dashboards with worker-specific panels
5. ⏳ Set up alerting rules
6. ⏳ Document production deployment
