// ═══════════════════════════════════════════════════════════════════
// lib/workers/position-resolution-worker.ts — v1.0
//
// BullMQ worker that processes the position resolution queue.
//
// FLOW:
//   1. Dequeue position from Redis list
//   2. Load resolution rules for the source
//   3. Match external_id → object (fuzzy property match)
//   4. Update Redis live position (pos:live:{userId}:{objectId})
//   5. Write to object_position_history (Supabase)
//   6. Check alert rules (speed, geofence, stale, route deviation)
//   7. Create alerts if triggered
//   8. Publish real-time update via Redis pub/sub
//
// DEPLOYMENT: Run as standalone process via Railway / PM2
//   npx tsx lib/workers/position-resolution-worker.ts
//
// ENV REQUIRED:
//   REDIS_URL, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// ═══════════════════════════════════════════════════════════════════

import { createClient } from '@supabase/supabase-js';
import Redis from 'ioredis';

// ─────────────────────────────────────────────────────────────────
// CONNECTIONS
// ─────────────────────────────────────────────────────────────────

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
});

const POLL_INTERVAL_MS = 500;    // Poll queue every 500ms
const BATCH_SIZE = 50;           // Process up to 50 positions per batch
const LIVE_TTL = 120;            // Redis live position TTL (seconds)
const RULE_CACHE_TTL = 60_000;   // Cache rules for 60s
const OBJECT_CACHE_TTL = 120_000; // Cache object lookups for 120s

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

interface PositionJob {
  external_id: string;
  latitude: number;
  longitude: number;
  altitude?: number;
  heading?: number;
  speed?: number;
  timestamp: string;
  source_id: string;
  user_id: string;
  adapter_type: string;
  metadata?: Record<string, any>;
}

interface ResolutionRule {
  id: string;
  source_id: string;
  object_type_id: string;
  match_property: string;
  match_field: string;
  transform: string | null;
  priority: number;
  active: boolean;
}

interface ResolvedObject {
  object_id: string;
  object_type_id: string;
  object_name: string;
}

interface AlertRule {
  type: 'speed_threshold' | 'geofence' | 'route_deviation' | 'stale_position' | 'altitude_threshold';
  severity: 'info' | 'warning' | 'critical';
  [key: string]: any;
}

// ─────────────────────────────────────────────────────────────────
// CACHES — avoid hammering Supabase on every position
// ─────────────────────────────────────────────────────────────────

const ruleCache = new Map<string, { rules: ResolutionRule[]; ts: number }>();
const objectCache = new Map<string, { result: ResolvedObject | null; ts: number }>();
const alertConfigCache = new Map<string, { rules: AlertRule[]; ts: number }>();

async function getRulesForSource(sourceId: string, userId: string): Promise<ResolutionRule[]> {
  const key = `${sourceId}:${userId}`;
  const cached = ruleCache.get(key);
  if (cached && Date.now() - cached.ts < RULE_CACHE_TTL) return cached.rules;

  const { data } = await supabase
    .from('position_resolution_rules')
    .select('*')
    .eq('source_id', sourceId)
    .eq('user_id', userId)
    .eq('active', true)
    .order('priority');

  const rules = data || [];
  ruleCache.set(key, { rules, ts: Date.now() });
  return rules;
}

async function getAlertRules(objectTypeId: string, userId: string): Promise<AlertRule[]> {
  const key = `${objectTypeId}:${userId}`;
  const cached = alertConfigCache.get(key);
  if (cached && Date.now() - cached.ts < RULE_CACHE_TTL) return cached.rules;

  const { data } = await supabase
    .from('object_type_3d_config')
    .select('alert_rules')
    .eq('object_type_id', objectTypeId)
    .eq('user_id', userId)
    .single();

  const rules: AlertRule[] = data?.alert_rules || [];
  alertConfigCache.set(key, { rules, ts: Date.now() });
  return rules;
}

// ─────────────────────────────────────────────────────────────────
// RESOLUTION — match external_id to an object
// ─────────────────────────────────────────────────────────────────

function applyTransform(value: string, transform: string | null): string {
  if (!transform) return value;
  if (transform === 'uppercase') return value.toUpperCase();
  if (transform === 'lowercase') return value.toLowerCase();
  if (transform === 'trim') return value.trim();
  if (transform.includes('{value}')) return transform.replace('{value}', value);
  return value;
}

async function resolveObject(
  externalId: string,
  rules: ResolutionRule[],
  userId: string
): Promise<ResolvedObject | null> {
  for (const rule of rules) {
    const matchValue = applyTransform(externalId, rule.transform);
    const cacheKey = `${rule.object_type_id}:${rule.match_property}:${matchValue}`;

    const cached = objectCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < OBJECT_CACHE_TTL) {
      if (cached.result) return cached.result;
      continue; // Cache miss for this rule, try next
    }

    // Query objects that have this property value
    // Uses the JSONB properties column
    const { data: objects } = await supabase
      .from('objects')
      .select('id, name, object_type_id')
      .eq('object_type_id', rule.object_type_id)
      .eq('user_id', userId)
      .limit(5);

    if (objects && objects.length > 0) {
      // Check properties for each object
      for (const obj of objects) {
        const { data: props } = await supabase
          .from('objects')
          .select('properties')
          .eq('id', obj.id)
          .single();

        const properties = props?.properties || {};
        const propValue = String(properties[rule.match_property] || '').trim();

        if (propValue && (
          propValue === matchValue ||
          propValue.toLowerCase() === matchValue.toLowerCase()
        )) {
          const result: ResolvedObject = {
            object_id: obj.id,
            object_type_id: obj.object_type_id,
            object_name: obj.name,
          };
          objectCache.set(cacheKey, { result, ts: Date.now() });
          return result;
        }
      }
    }

    objectCache.set(cacheKey, { result: null, ts: Date.now() });
  }

  return null;
}

// ─────────────────────────────────────────────────────────────────
// ALERT DETECTION
// ─────────────────────────────────────────────────────────────────

function checkAlerts(
  job: PositionJob,
  resolved: ResolvedObject,
  alertRules: AlertRule[]
): Array<{ type: string; severity: string; message: string; rule: AlertRule }> {
  const triggered: Array<{ type: string; severity: string; message: string; rule: AlertRule }> = [];

  for (const rule of alertRules) {
    switch (rule.type) {
      case 'speed_threshold': {
        const maxSpeed = rule.max_speed_kmh;
        if (maxSpeed && job.speed != null && job.speed > maxSpeed) {
          triggered.push({
            type: 'speed_threshold',
            severity: rule.severity,
            message: `${resolved.object_name} exceeds speed limit: ${job.speed.toFixed(1)} km/h (max: ${maxSpeed})`,
            rule,
          });
        }
        break;
      }

      case 'altitude_threshold': {
        if (job.altitude != null) {
          if (rule.min_alt != null && job.altitude < rule.min_alt) {
            triggered.push({
              type: 'altitude_threshold',
              severity: rule.severity,
              message: `${resolved.object_name} below minimum altitude: ${job.altitude.toFixed(0)}m (min: ${rule.min_alt})`,
              rule,
            });
          }
          if (rule.max_alt != null && job.altitude > rule.max_alt) {
            triggered.push({
              type: 'altitude_threshold',
              severity: rule.severity,
              message: `${resolved.object_name} above maximum altitude: ${job.altitude.toFixed(0)}m (max: ${rule.max_alt})`,
              rule,
            });
          }
        }
        break;
      }

      case 'geofence': {
        if (rule.polygon && Array.isArray(rule.polygon) && rule.polygon.length >= 3) {
          const inside = pointInPolygon(job.latitude, job.longitude, rule.polygon);
          const shouldBeInside = rule.inside !== false;
          if (inside !== shouldBeInside) {
            triggered.push({
              type: 'geofence',
              severity: rule.severity,
              message: `${resolved.object_name} ${inside ? 'entered' : 'exited'} geofence zone`,
              rule,
            });
          }
        }
        break;
      }
    }
  }

  return triggered;
}

// Ray-casting point-in-polygon
function pointInPolygon(lat: number, lng: number, polygon: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    if (((yi > lat) !== (yj > lat)) && (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

// ─────────────────────────────────────────────────────────────────
// PROCESS SINGLE POSITION
// ─────────────────────────────────────────────────────────────────

async function processPosition(job: PositionJob): Promise<void> {
  const { external_id, source_id, user_id } = job;

  // 1. Get resolution rules
  const rules = await getRulesForSource(source_id, user_id);
  if (rules.length === 0) return; // No rules = nothing to resolve

  // 2. Resolve external_id to an object
  const resolved = await resolveObject(external_id, rules, user_id);
  if (!resolved) return; // No match found

  // 3. Update Redis live position
  const liveKey = `pos:live:${user_id}:${resolved.object_id}`;
  const liveData = JSON.stringify({
    object_id: resolved.object_id,
    object_type_id: resolved.object_type_id,
    object_name: resolved.object_name,
    external_id,
    latitude: job.latitude,
    longitude: job.longitude,
    altitude: job.altitude,
    heading: job.heading,
    speed: job.speed,
    timestamp: job.timestamp,
    source_id,
    adapter_type: job.adapter_type,
  });
  await redis.set(liveKey, liveData, 'EX', LIVE_TTL);

  // Also update the positions index for the object type
  const indexKey = `positions:${resolved.object_type_id}:_index`;
  const posKey = `positions:${resolved.object_type_id}:${resolved.object_id}`;
  await redis.set(posKey, JSON.stringify({
    objectId: resolved.object_id,
    objectName: resolved.object_name,
    objectTypeId: resolved.object_type_id,
    lat: job.latitude,
    lng: job.longitude,
    altitude: job.altitude,
    speed: job.speed,
    heading: job.heading,
    timestamp: new Date(job.timestamp).getTime(),
    metadata: { external_id, source_id, adapter_type: job.adapter_type },
  }), 'EX', 300);
  await redis.sadd(indexKey, resolved.object_id);
  await redis.expire(indexKey, 300);

  // 4. Write to position history (Supabase)
  await supabase.from('object_position_history').insert({
    object_id: resolved.object_id,
    object_type_id: resolved.object_type_id,
    user_id,
    lat: job.latitude,
    lng: job.longitude,
    altitude: job.altitude || null,
    speed: job.speed || null,
    heading: job.heading || null,
    metadata: job.metadata || {},
    timestamp: job.timestamp,
    source_id,
    external_id,
    alert_flags: [],
  });

  // 5. Check alert rules
  const alertRules = await getAlertRules(resolved.object_type_id, user_id);
  if (alertRules.length > 0) {
    const alerts = checkAlerts(job, resolved, alertRules);
    for (const alert of alerts) {
      await supabase.from('position_alerts').insert({
        user_id,
        object_id: resolved.object_id,
        object_type_id: resolved.object_type_id,
        source_id,
        alert_type: alert.type,
        severity: alert.severity,
        message: alert.message,
        position_data: {
          lat: job.latitude, lng: job.longitude,
          speed: job.speed, heading: job.heading,
          altitude: job.altitude, timestamp: job.timestamp,
        },
        rule_config: alert.rule,
      });

      // Publish alert via pub/sub
      await redis.publish(`alerts:${user_id}`, JSON.stringify({
        ...alert,
        object_id: resolved.object_id,
        object_name: resolved.object_name,
        lat: job.latitude, lng: job.longitude,
      }));
    }
  }

  // 6. Publish real-time update for frontend
  await redis.publish(`positions:resolved:${user_id}`, liveData);
}

// ─────────────────────────────────────────────────────────────────
// MAIN LOOP — Redis list polling
// ─────────────────────────────────────────────────────────────────

async function pollQueue(): Promise<number> {
  // Scan for all user queues
  const keys = await redis.keys('queue:position-resolution:*');
  let processed = 0;

  for (const queueKey of keys) {
    // Pop up to BATCH_SIZE items from this queue
    for (let i = 0; i < BATCH_SIZE; i++) {
      const raw = await redis.rpop(queueKey);
      if (!raw) break; // Queue empty

      try {
        const job: PositionJob = JSON.parse(raw);
        await processPosition(job);
        processed++;
      } catch (err) {
        console.error('[PositionWorker] Job error:', err);
      }
    }
  }

  return processed;
}

// ─────────────────────────────────────────────────────────────────
// WORKER LIFECYCLE — Importable start/stop for unified worker cluster
// ─────────────────────────────────────────────────────────────────

let isRunning = false;
let totalProcessed = 0;
let pollCount = 0;
let pollLoopPromise: Promise<void> | null = null;

async function runPollLoop(): Promise<void> {
  console.log('🚀 Position Resolution Worker polling...\n');

  while (isRunning) {
    try {
      const count = await pollQueue();
      totalProcessed += count;
      pollCount++;

      // Log stats every 60 polls (~30s)
      if (pollCount % 60 === 0) {
        const queueKeys = await redis.keys('queue:position-resolution:*');
        let totalPending = 0;
        for (const key of queueKeys) {
          totalPending += await redis.llen(key);
        }
        console.log(`[PositionWorker] Processed: ${totalProcessed} total | Pending: ${totalPending} | Polls: ${pollCount}`);
      }
    } catch (err) {
      console.error('[PositionWorker] Poll error:', err);
    }

    await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

/**
 * Start the position resolution worker.
 * Called by start-workers.ts in the unified worker cluster.
 */
export async function startPositionResolutionWorker(): Promise<void> {
  if (isRunning) {
    console.warn('[PositionWorker] Already running');
    return;
  }

  // Verify connections
  try {
    await redis.ping();
    console.log('  ✅ Position Worker: Redis connected');
  } catch (err) {
    throw new Error(`Position Worker: Redis connection failed — ${err}`);
  }

  try {
    const { error } = await supabase.from('position_sources').select('id').limit(1);
    if (error) throw error;
    console.log('  ✅ Position Worker: Supabase connected');
  } catch (err) {
    throw new Error(`Position Worker: Supabase connection failed — ${err}`);
  }

  isRunning = true;
  totalProcessed = 0;
  pollCount = 0;

  // Start poll loop (non-blocking — runs in background)
  pollLoopPromise = runPollLoop();
}

/**
 * Gracefully stop the position resolution worker.
 * Waits for current poll cycle to finish, then disconnects Redis.
 */
export async function stopPositionResolutionWorker(): Promise<void> {
  if (!isRunning) return;

  isRunning = false;

  // Wait for poll loop to exit (max 2s)
  if (pollLoopPromise) {
    await Promise.race([
      pollLoopPromise,
      new Promise(resolve => setTimeout(resolve, 2000)),
    ]);
    pollLoopPromise = null;
  }

  // Clear caches
  ruleCache.clear();
  objectCache.clear();
  alertConfigCache.clear();

  // Disconnect Redis
  try {
    redis.disconnect();
  } catch {}

  console.log(`  ✅ Position Worker stopped. Total processed: ${totalProcessed}`);
}

// ─────────────────────────────────────────────────────────────────
// STANDALONE MODE — Direct execution via `npx tsx`
// ─────────────────────────────────────────────────────────────────
// Usage: npx tsx lib/workers/position-resolution-worker.ts

const isDirectExecution = require.main === module
  || process.argv[1]?.includes('position-resolution-worker');

if (isDirectExecution) {
  console.log('═══════════════════════════════════════════════════');
  console.log('  Position Resolution Worker v1.1 (standalone)');
  console.log('  Polling interval:', POLL_INTERVAL_MS, 'ms');
  console.log('  Batch size:', BATCH_SIZE);
  console.log('  Redis TTL:', LIVE_TTL, 's');
  console.log('═══════════════════════════════════════════════════');

  process.on('SIGINT', async () => {
    console.log('\n⏹  Shutting down gracefully...');
    await stopPositionResolutionWorker();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    await stopPositionResolutionWorker();
    process.exit(0);
  });

  startPositionResolutionWorker().catch(err => {
    console.error('❌ Worker fatal error:', err);
    process.exit(1);
  });
}
