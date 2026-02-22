// ═══════════════════════════════════════════════════════════════════
// app/api/positions/ingest/[sourceId]/route.ts
// Webhook endpoint for position ingestion from ANY tracking system.
//
// Flow:
//   1. Validate source exists + webhook secret
//   2. Normalize payload via field_mapping
//   3. Write to Redis (live position cache)
//   4. Enqueue BullMQ job for resolution + alerting
//   5. Return 200 OK (fast — no blocking resolution)
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import Redis from 'ioredis';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: 3,
  lazyConnect: true,
});

// ─────────────────────────────────────────────────────────────────
// JSONPath-lite extractor — supports $.field, $.nested.field, $.array[0]
// ─────────────────────────────────────────────────────────────────

function extractField(obj: any, path: string): any {
  if (!path || !path.startsWith('$.')) return undefined;
  const parts = path.slice(2).split('.');
  let current = obj;
  for (const part of parts) {
    if (current == null) return undefined;
    const arrMatch = part.match(/^(\w+)\[(\d+)]$/);
    if (arrMatch) {
      current = current[arrMatch[1]]?.[parseInt(arrMatch[2])];
    } else {
      current = current[part];
    }
  }
  return current;
}

// ─────────────────────────────────────────────────────────────────
// Normalize a single position from raw payload + field mapping
// ─────────────────────────────────────────────────────────────────

interface NormalizedPosition {
  external_id: string;
  latitude: number;
  longitude: number;
  altitude?: number;
  heading?: number;
  speed?: number;
  timestamp: string;
  raw: Record<string, any>;
}

function normalizePosition(raw: any, mapping: Record<string, string>): NormalizedPosition | null {
  const extId = extractField(raw, mapping.external_id);
  const lat = parseFloat(extractField(raw, mapping.latitude));
  const lng = parseFloat(extractField(raw, mapping.longitude));

  if (!extId || isNaN(lat) || isNaN(lng)) return null;

  const alt = mapping.altitude ? parseFloat(extractField(raw, mapping.altitude)) : undefined;
  const hdg = mapping.heading ? parseFloat(extractField(raw, mapping.heading)) : undefined;
  const spd = mapping.speed ? parseFloat(extractField(raw, mapping.speed)) : undefined;
  const ts = mapping.timestamp ? extractField(raw, mapping.timestamp) : undefined;

  return {
    external_id: String(extId),
    latitude: lat,
    longitude: lng,
    altitude: isNaN(alt as number) ? undefined : alt,
    heading: isNaN(hdg as number) ? undefined : hdg,
    speed: isNaN(spd as number) ? undefined : spd,
    timestamp: ts ? new Date(typeof ts === 'number' && ts < 1e12 ? ts * 1000 : ts).toISOString() : new Date().toISOString(),
    raw,
  };
}

// ─────────────────────────────────────────────────────────────────
// POST handler
// ─────────────────────────────────────────────────────────────────

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sourceId: string }> }
) {
  const { sourceId } = await params;
  if (!sourceId) {
    return NextResponse.json({ error: 'sourceId required' }, { status: 400 });
  }

  // ── 1. Validate source ──
  const { data: source, error: srcErr } = await supabase
    .from('position_sources')
    .select('id, user_id, adapter_type, config, field_mapping, active, webhook_secret')
    .eq('id', sourceId)
    .single();

  if (srcErr || !source) {
    return NextResponse.json({ error: 'Source not found' }, { status: 404 });
  }
  if (!source.active) {
    return NextResponse.json({ error: 'Source is inactive' }, { status: 403 });
  }

  // ── Validate webhook secret (optional header) ──
  const authHeader = req.headers.get('x-webhook-secret') || req.headers.get('authorization');
  if (source.webhook_secret && authHeader) {
    const token = authHeader.replace('Bearer ', '');
    if (token !== source.webhook_secret) {
      return NextResponse.json({ error: 'Invalid webhook secret' }, { status: 401 });
    }
  }

  // ── 2. Parse payload ──
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const mapping = source.field_mapping || {};

  // Support single object or array of positions
  const rawItems = Array.isArray(body) ? body
    : body.positions ? body.positions
    : body.data ? (Array.isArray(body.data) ? body.data : [body.data])
    : [body];

  // ── 3. Normalize all positions ──
  const positions: NormalizedPosition[] = [];
  for (const raw of rawItems) {
    const norm = normalizePosition(raw, mapping);
    if (norm) positions.push(norm);
  }

  if (positions.length === 0) {
    return NextResponse.json({ error: 'No valid positions in payload', received: rawItems.length }, { status: 400 });
  }

  // ── 4. Write to Redis (live cache) + enqueue jobs ──
  const pipeline = redis.pipeline();
  const jobs: any[] = [];

  for (const pos of positions) {
    const redisKey = `pos:live:${source.user_id}:${pos.external_id}`;
    const redisValue = JSON.stringify({
      ...pos,
      source_id: sourceId,
      adapter_type: source.adapter_type,
      ingested_at: new Date().toISOString(),
    });

    // Live position with 120s TTL (stale if not updated)
    pipeline.set(redisKey, redisValue, 'EX', 120);

    // Pub/sub for real-time frontend updates
    pipeline.publish(`positions:${source.user_id}`, redisValue);

    // BullMQ job data
    jobs.push({
      external_id: pos.external_id,
      latitude: pos.latitude,
      longitude: pos.longitude,
      altitude: pos.altitude,
      heading: pos.heading,
      speed: pos.speed,
      timestamp: pos.timestamp,
      source_id: sourceId,
      user_id: source.user_id,
      adapter_type: source.adapter_type,
      metadata: pos.raw,
    });
  }

  await pipeline.exec();

  // Enqueue resolution jobs (batch)
  // Use Redis list as simple queue that the worker polls
  for (const job of jobs) {
    await redis.lpush(
      `queue:position-resolution:${source.user_id}`,
      JSON.stringify(job)
    );
  }

  // ── 5. Update source stats ──
  await supabase
    .from('position_sources')
    .update({
      last_event_at: new Date().toISOString(),
      event_count: (source as any).event_count + positions.length,
    })
    .eq('id', sourceId);

  return NextResponse.json({
    ok: true,
    ingested: positions.length,
    skipped: rawItems.length - positions.length,
  });
}