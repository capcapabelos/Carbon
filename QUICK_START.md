# 🚀 Quick Start Guide - Webhook Processing System

## Prerequisites Checklist

- ✅ Node.js 18+ installed
- ✅ Docker and Docker Compose installed
- ✅ Supabase account with project created
- ✅ Shopify app credentials (API key, secret)
- ✅ Slack app credentials (client ID, secret, signing secret)

## 5-Minute Setup

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment

```bash
# Copy environment template
cp .env.example .env.local

# Edit .env.local with your values
nano .env.local
```

**Minimum required:**
```env
# Redis
REDIS_HOST=localhost
REDIS_PORT=6379

# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

# Shopify
SHOPIFY_API_SECRET=your-shopify-api-secret

# Slack
SLACK_SIGNING_SECRET=your-slack-signing-secret
```

### 3. Setup Database

Run the migration in Supabase SQL Editor:

```bash
# Open: https://app.supabase.com/project/YOUR_PROJECT/sql

# Copy and run the contents of:
supabase/migrations/webhook_tables.sql
```

### 4. Start Redis

```bash
npm run redis:start
```

Verify Redis is running:
```bash
docker ps | grep redis
```

### 5. Start Development Environment

**Option A: All-in-one (Recommended for development)**
```bash
npm run dev:full
```

This starts:
- Next.js app (http://localhost:3000)
- Background workers
- Bull Board monitoring UI (http://localhost:3001)
- Redis (Docker)

**Option B: Individual services**
```bash
# Terminal 1: Next.js app
npm run dev

# Terminal 2: Background workers
npm run workers

# Terminal 3: Monitoring UI
npm run bull-board
```

## Verify Everything Works

### 1. Check Services

- ✅ Next.js: http://localhost:3000
- ✅ Bull Board: http://localhost:3001
- ✅ Redis: `docker ps | grep redis`

### 2. Check Worker Logs

You should see:
```
🚀 Starting webhook workers...
Workers:
  - Shopify Webhook Worker
  - Slack Webhook Worker
```

### 3. Test Webhook Endpoint

**Test Shopify webhook:**
```bash
curl -X POST http://localhost:3000/api/shopify/webhooks \
  -H "Content-Type: application/json" \
  -H "x-shopify-topic: orders/create" \
  -H "x-shopify-shop-domain: test-shop.myshopify.com" \
  -H "x-shopify-hmac-sha256: test" \
  -d '{"id": 12345, "order_number": "1001"}'
```

**Check Bull Board:**
- Go to http://localhost:3001
- Look for "shopify-webhooks" queue
- Should see 1 job (may be completed or failed due to test HMAC)

## Common Commands

```bash
# Development
npm run dev                 # Start Next.js app only
npm run workers             # Start background workers
npm run bull-board          # Start monitoring UI
npm run dev:full            # Start everything

# Redis
npm run redis:start         # Start Redis (Docker)
npm run redis:stop          # Stop Redis
npm run redis:logs          # View Redis logs

# Docker
npm run docker:up           # Start all Docker services
npm run docker:down         # Stop all Docker services
npm run docker:logs         # View all Docker logs
```

## Monitor Your Queues

### Bull Board Dashboard

Open http://localhost:3001 to see:

- **Queues**: shopify-webhooks, slack-webhooks
- **Metrics**: Queue sizes, processing times, throughput
- **Jobs**: Individual job details, retry status, errors

### Key Metrics

- **Waiting**: Jobs waiting to be processed
- **Active**: Jobs currently being processed
- **Completed**: Successfully processed jobs
- **Failed**: Jobs that exceeded retry limit
- **Delayed**: Jobs scheduled for future processing

## Troubleshooting

### Redis Not Starting

```bash
# Check if port is in use
lsof -i :6379

# Stop any existing Redis
docker stop storelyai-redis

# Remove container
docker rm storelyai-redis

# Start fresh
npm run redis:start
```

### Workers Not Processing

1. **Check Redis connection:**
```bash
redis-cli ping
# Should return: PONG
```

2. **Restart workers:**
```bash
# Ctrl+C to stop
npm run workers
```

3. **Check environment variables:**
```bash
# Verify .env.local exists and has values
cat .env.local | grep REDIS
```

### Jobs Failing

1. **Check Bull Board** (http://localhost:3001)
2. **Look at job error details**
3. **Check worker logs** for stack traces
4. **Verify database connection** (Supabase)

### Port Already in Use

If ports 3000, 3001, or 6379 are in use:

```bash
# Find process using port
lsof -i :3000
lsof -i :3001
lsof -i :6379

# Kill process
kill -9 <PID>

# Or change ports in .env.local
BULL_BOARD_PORT=3002
REDIS_PORT=6380
```

## Next Steps

1. ✅ **Configure Webhooks**
   - Shopify: Set webhook URL to your deployed app
   - Slack: Configure event subscriptions

2. ✅ **Deploy to Production**
   - See: WEBHOOK_SYSTEM_GUIDE.md
   - Use managed Redis (Upstash, AWS ElastiCache)
   - Deploy workers separately

3. ✅ **Setup Monitoring**
   - Configure alerts for queue size
   - Monitor failed job rates
   - Track processing times

4. ✅ **Scale as Needed**
   - Increase worker concurrency
   - Add more worker instances
   - Upgrade Redis plan

## Production Deployment

**For production deployment, see:**
- [WEBHOOK_SYSTEM_GUIDE.md](./WEBHOOK_SYSTEM_GUIDE.md) - Complete guide
- [.env.example](./.env.example) - All configuration options

**Key changes for production:**
```env
# Use managed Redis
REDIS_HOST=your-redis-host.com
REDIS_TLS_ENABLED=true
REDIS_PASSWORD=strong-password

# Reduce logging
LOG_LEVEL=warn

# Secure monitoring
ADMIN_API_KEY=generate-strong-key
```

## Getting Help

- 📖 Read [WEBHOOK_SYSTEM_GUIDE.md](./WEBHOOK_SYSTEM_GUIDE.md)
- 🐛 Check Bull Board for job errors
- 📊 Review worker logs
- 🔍 Search existing issues

## Resources

- [BullMQ Documentation](https://docs.bullmq.io/)
- [Shopify Webhooks](https://shopify.dev/docs/api/admin-rest/2024-01/resources/webhook)
- [Slack Events API](https://api.slack.com/apis/connections/events-api)
- [Supabase Docs](https://supabase.com/docs)

---

**Need help?** Open an issue or contact the development team.

**Last Updated:** October 27, 2025
