# Monitoring & Observability - Quick Start

Get monitoring and observability running in 5 minutes.

## Prerequisites

- Docker and Docker Compose installed
- Application running locally or deployed

## Step 1: Install NPM Dependencies

```bash
npm install
```

This will install:
- `prom-client` (Prometheus client)
- `@sentry/node` (Error tracking)
- `@sentry/profiling-node` (Performance profiling)

## Step 2: Configure Sentry (Optional but Recommended)

1. Sign up at https://sentry.io (free tier available)
2. Create a new project
3. Copy your DSN
4. Add to `.env.local`:

```bash
SENTRY_DSN=https://your-key@sentry.io/your-project-id
```

## Step 3: Start Monitoring Stack

```bash
# Start Redis, Prometheus, Grafana
docker-compose up -d
```

This starts:
- **Redis** on port 6379
- **Prometheus** on port 9090
- **Grafana** on port 3001
- **Redis Exporter** on port 9121

## Step 4: Start Workers

```bash
npm run workers
```

Workers will automatically:
- Initialize Sentry
- Start collecting metrics
- Report health status

## Step 5: Verify Everything Works

### Check Metrics Endpoint
```bash
curl http://localhost:3000/api/metrics
```

You should see Prometheus-formatted metrics.

### Check Health
```bash
curl http://localhost:3000/api/health
```

You should see JSON health status.

### Open Grafana
1. Go to http://localhost:3001
2. Login with `admin` / `admin`
3. Go to **Dashboards** → Import
4. Upload `monitoring/grafana-dashboard.json`
5. Select Prometheus as data source

### Open Prometheus
1. Go to http://localhost:9090
2. Check **Status** → **Targets**
3. Verify `storelyai-webhooks` target is UP

## Step 6: Test with a Webhook

Send a test webhook to any endpoint:

```bash
# Example: Shopify webhook
curl -X POST http://localhost:3000/api/integrations/shopify/webhooks/listener \
  -H "Content-Type: application/json" \
  -H "X-Shopify-Shop-Domain: test.myshopify.com" \
  -H "X-Shopify-Topic: orders/create" \
  -d '{"id": 12345}'
```

Then check Grafana to see:
- Webhook receive rate increase
- Processing duration metrics
- Queue size changes

## Monitoring URLs

| Service | URL | Credentials |
|---------|-----|-------------|
| Application Metrics | http://localhost:3000/api/metrics | - |
| Health Check | http://localhost:3000/api/health | - |
| Prometheus | http://localhost:9090 | - |
| Grafana | http://localhost:3001 | admin/admin |
| Bull Board (Queue UI) | http://localhost:3002 | - |

## Key Metrics to Watch

### In Grafana Dashboard

1. **Webhook Receive Rate** - Should match your traffic
2. **Processing Success Rate** - Should be close to 100%
3. **Queue Size** - Should stay low (< 100)
4. **Failed Jobs** - Should be minimal
5. **Worker Health** - All should be "Healthy"

### Alerts to Configure

1. High failure rate (> 10%)
2. Large queue backlog (> 500)
3. Worker unhealthy
4. Redis connection errors

## Troubleshooting

### Prometheus Not Scraping Metrics

**Check application is running:**
```bash
curl http://localhost:3000/api/metrics
```

**Check Prometheus targets:**
Go to http://localhost:9090/targets

### Grafana Shows No Data

1. Add Prometheus data source:
   - Go to **Configuration** → **Data Sources**
   - Add Prometheus
   - URL: `http://prometheus:9090`
   
2. Verify time range (last 15 minutes)

### Workers Not Starting

Check logs:
```bash
npm run workers
```

Look for "Sentry initialized" and "Workers started" messages.

## Next Steps

- [ ] Configure alert notification channels in Grafana
- [ ] Set up custom dashboards for your specific needs
- [ ] Configure Sentry performance monitoring
- [ ] Set up log aggregation (optional)
- [ ] Configure production deployment

## Full Documentation

See [MONITORING_GUIDE.md](./MONITORING_GUIDE.md) for comprehensive documentation.

## Support

- **Prometheus**: https://prometheus.io/docs/
- **Grafana**: https://grafana.com/docs/
- **Sentry**: https://docs.sentry.io/
