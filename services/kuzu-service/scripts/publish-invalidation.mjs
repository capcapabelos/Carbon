// Manual publisher for the graph:invalidate channel.
//
// Usage:
//   REDIS_URL=redis://... KUZU_AUTH_SECRET=... GRAPH_ID=<uuid> \
//     node scripts/publish-invalidation.mjs
//
// Reproduces the exact wire format that lib/graphs/kuzu-invalidator.ts
// publishes in production — including the HMAC signature. The
// kuzu-service subscriber rejects unsigned / stale payloads, so any
// manual test here must sign the same way the worker does.

import { createHmac } from 'node:crypto';
import Redis from 'ioredis';

const REDIS_URL = process.env.REDIS_URL;
const GRAPH_ID = process.env.GRAPH_ID;
const REASON = process.env.REASON ?? 'manual';
const SECRET = process.env.KUZU_AUTH_SECRET;

if (!REDIS_URL) { console.error('REDIS_URL is required'); process.exit(1); }
if (!GRAPH_ID) { console.error('GRAPH_ID is required'); process.exit(1); }
if (!SECRET) { console.error('KUZU_AUTH_SECRET is required'); process.exit(1); }

function sign(graphId, timestamp) {
  return createHmac('sha256', SECRET)
    .update(graphId)
    .update('.')
    .update(String(timestamp))
    .digest('hex');
}

const client = new Redis(REDIS_URL);

const timestamp = Date.now();
const payload = {
  graphId: GRAPH_ID,
  reason: REASON,
  timestamp,
  sig: sign(GRAPH_ID, timestamp),
};

const subs = await client.publish('graph:invalidate', JSON.stringify(payload));
console.log(`published to graph:invalidate → delivered to ${subs} subscriber(s)`);
console.log(JSON.stringify(payload, null, 2));

await client.quit();
