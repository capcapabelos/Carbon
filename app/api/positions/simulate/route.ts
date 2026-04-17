// ═══════════════════════════════════════════════════════════════════
// app/api/positions/simulate/route.ts
// Position Simulator — Generate test data for real-time tracking
//
// PURPOSE:
//   Test the entire tracking pipeline end-to-end without external
//   tracking sources. Uses EXISTING objects in the database, reads
//   their geo properties, and generates realistic movement.
//
// ENDPOINTS:
//   POST /api/positions/simulate?action=start
//     Start simulation for an object type
//     Body: { userId, objectTypeId, pattern?, intervalMs?, durationMs? }
//
//   POST /api/positions/simulate?action=stop
//     Stop simulation
//     Body: { userId, objectTypeId }
//
//   POST /api/positions/simulate?action=pulse
//     Send a single batch of position updates (stateless, no timer)
//     Body: { userId, objectTypeId, jitterKm? }
//
//   GET /api/positions/simulate
//     List active simulations
//     Query: ?userId=X
//
// PATTERNS:
//   'random_walk' — Brownian motion around current position (default)
//   'circular'    — Orbit around a center point
//   'linear'      — Move in a straight line with heading
//   'bounce'      — Move and bounce off bounding box edges
//
// FLOW:
//   1. Load objects with geo coordinates from the object type
//   2. Generate new positions based on pattern
//   3. Write to Redis live cache + publish to pub/sub channel
//   4. Frontend receives via SSE stream → markers move in real time
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import Redis from 'ioredis';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

let redis: Redis | null = null;
function getRedis(): Redis {
  if (!redis) {
    redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
      maxRetriesPerRequest: 3,
      lazyConnect: true,
    });
  }
  return redis;
}

// ─────────────────────────────────────────────────────────────────
// ACTIVE SIMULATION STORE (in-memory — resets on deploy)
// ─────────────────────────────────────────────────────────────────

interface SimulationState {
  userId: string;
  objectTypeId: string;
  pattern: string;
  intervalMs: number;
  timer: ReturnType<typeof setInterval>;
  objects: SimObject[];
  tickCount: number;
  startedAt: number;
}

interface SimObject {
  id: string;
  name: string;
  baseLat: number;
  baseLng: number;
  currentLat: number;
  currentLng: number;
  heading: number;
  speed: number; // km/h
  phase: number; // for circular pattern
}

const activeSims = new Map<string, SimulationState>();
const simKey = (userId: string, typeId: string) => `${userId}:${typeId}`;

// ─────────────────────────────────────────────────────────────────
// GEO HELPERS
// ─────────────────────────────────────────────────────────────────

const LAT_KEYS = ['latitude', 'lat', 'lat_deg', 'geo_latitude', 'geo_lat', 'location_lat'];
const LNG_KEYS = ['longitude', 'lng', 'lon', 'lon_deg', 'geo_longitude', 'geo_lng', 'geo_lon', 'location_lng', 'location_lon'];

function extractGeoFromProps(props: Record<string, any>): { lat: number; lng: number } | null {
  let lat: number | null = null;
  let lng: number | null = null;
  for (const [key, val] of Object.entries(props)) {
    const k = key.toLowerCase();
    if (lat === null && LAT_KEYS.some(p => k === p || k.endsWith(`_${p}`))) {
      const v = parseFloat(String(val));
      if (!isNaN(v) && v >= -90 && v <= 90) lat = v;
    }
    if (lng === null && LNG_KEYS.some(p => k === p || k.endsWith(`_${p}`))) {
      const v = parseFloat(String(val));
      if (!isNaN(v) && v >= -180 && v <= 180) lng = v;
    }
  }
  return lat !== null && lng !== null ? { lat, lng } : null;
}

/** Add km offset to lat/lng (rough approximation) */
function offsetPosition(lat: number, lng: number, dLatKm: number, dLngKm: number): { lat: number; lng: number } {
  return {
    lat: lat + dLatKm / 111.32,
    lng: lng + dLngKm / (111.32 * Math.cos(lat * Math.PI / 180)),
  };
}

function randomInRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

// ─────────────────────────────────────────────────────────────────
// MOVEMENT PATTERNS
// ─────────────────────────────────────────────────────────────────

function tickRandomWalk(obj: SimObject, _tick: number): void {
  const jitterKm = 0.3 + Math.random() * 0.5; // 0.3-0.8 km per tick
  const angle = obj.heading + randomInRange(-45, 45);
  const dLat = jitterKm * Math.cos(angle * Math.PI / 180);
  const dLng = jitterKm * Math.sin(angle * Math.PI / 180);
  const pos = offsetPosition(obj.currentLat, obj.currentLng, dLat, dLng);
  obj.currentLat = pos.lat;
  obj.currentLng = pos.lng;
  obj.heading = (obj.heading + randomInRange(-30, 30) + 360) % 360;
  obj.speed = 20 + Math.random() * 60; // 20-80 km/h
}

function tickCircular(obj: SimObject, tick: number): void {
  const radiusKm = 2 + (obj.phase % 3); // Vary radius per object
  const angularSpeed = 0.05 + (obj.phase % 5) * 0.01;
  const angle = (tick * angularSpeed + obj.phase) % (2 * Math.PI);
  const pos = offsetPosition(obj.baseLat, obj.baseLng,
    radiusKm * Math.cos(angle),
    radiusKm * Math.sin(angle));
  obj.heading = ((angle + Math.PI / 2) * 180 / Math.PI + 360) % 360;
  obj.currentLat = pos.lat;
  obj.currentLng = pos.lng;
  obj.speed = 30 + radiusKm * 10;
}

function tickLinear(obj: SimObject, _tick: number): void {
  const speedKmPerTick = (obj.speed || 50) / 3600; // km per second, assuming 1s ticks
  const dLat = speedKmPerTick * Math.cos(obj.heading * Math.PI / 180);
  const dLng = speedKmPerTick * Math.sin(obj.heading * Math.PI / 180);
  const pos = offsetPosition(obj.currentLat, obj.currentLng, dLat, dLng);
  obj.currentLat = pos.lat;
  obj.currentLng = pos.lng;
  // Slight heading drift
  obj.heading = (obj.heading + randomInRange(-2, 2) + 360) % 360;
}

function tickBounce(obj: SimObject, _tick: number): void {
  const boundsKm = 5;
  const speedKm = 0.5;
  const dLat = speedKm * Math.cos(obj.heading * Math.PI / 180);
  const dLng = speedKm * Math.sin(obj.heading * Math.PI / 180);
  const pos = offsetPosition(obj.currentLat, obj.currentLng, dLat, dLng);

  // Bounce if too far from base
  const distLat = (pos.lat - obj.baseLat) * 111.32;
  const distLng = (pos.lng - obj.baseLng) * 111.32 * Math.cos(obj.baseLat * Math.PI / 180);
  if (Math.abs(distLat) > boundsKm || Math.abs(distLng) > boundsKm) {
    // Reverse + random offset
    obj.heading = (obj.heading + 150 + randomInRange(-30, 30)) % 360;
  }

  obj.currentLat = pos.lat;
  obj.currentLng = pos.lng;
  obj.speed = 40 + Math.random() * 40;
}

const TICK_FN: Record<string, (obj: SimObject, tick: number) => void> = {
  random_walk: tickRandomWalk,
  circular: tickCircular,
  linear: tickLinear,
  bounce: tickBounce,
};

// ─────────────────────────────────────────────────────────────────
// EMIT POSITIONS TO REDIS
// ─────────────────────────────────────────────────────────────────

async function emitPositions(userId: string, objectTypeId: string, objects: SimObject[]): Promise<void> {
  const r = getRedis();
  const pipeline = r.pipeline();
  const now = new Date().toISOString();

  for (const obj of objects) {
    const posData = {
      object_id: obj.id,
      object_type_id: objectTypeId,
      external_id: obj.id,
      latitude: obj.currentLat,
      longitude: obj.currentLng,
      heading: Math.round(obj.heading * 10) / 10,
      speed: Math.round(obj.speed * 10) / 10,
      altitude: 0,
      timestamp: now,
      source_id: 'simulator',
      adapter_type: 'simulator',
      ingested_at: now,
    };

    // Write to live cache (same format as real ingest)
    const liveKey = `positions:${objectTypeId}:${obj.id}`;
    const indexKey = `positions:${objectTypeId}:_index`;
    pipeline.set(liveKey, JSON.stringify({
      objectId: obj.id,
      objectName: obj.name,
      objectTypeId,
      lat: obj.currentLat,
      lng: obj.currentLng,
      heading: obj.heading,
      speed: obj.speed,
      altitude: 0,
      timestamp: Date.now(),
    }), 'EX', 300);
    pipeline.sadd(indexKey, obj.id);
    pipeline.expire(indexKey, 300);

    // Publish for SSE stream
    pipeline.publish(`positions:${userId}`, JSON.stringify(posData));
  }

  await pipeline.exec();
}

// ─────────────────────────────────────────────────────────────────
// LOAD OBJECTS WITH GEO DATA
// ─────────────────────────────────────────────────────────────────

async function loadGeoObjects(userId: string, objectTypeId: string): Promise<SimObject[]> {
  const { data, error } = await supabase
    .from('objects')
    .select('id, name, properties')
    .eq('object_type_id', objectTypeId)
    .eq('user_id', userId)
    .limit(200);

  if (error || !data) return [];

  const objects: SimObject[] = [];
  for (const obj of data) {
    const geo = extractGeoFromProps(obj.properties || {});
    if (!geo) continue;
    objects.push({
      id: obj.id,
      name: obj.name,
      baseLat: geo.lat,
      baseLng: geo.lng,
      currentLat: geo.lat,
      currentLng: geo.lng,
      heading: Math.random() * 360,
      speed: 20 + Math.random() * 60,
      phase: Math.random() * Math.PI * 2,
    });
  }
  return objects;
}

// ─────────────────────────────────────────────────────────────────
// POST — Start / Stop / Pulse simulation
// ─────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || 'pulse';

  const body = await request.json();
  const { userId, objectTypeId, pattern = 'random_walk', intervalMs = 1000, durationMs = 60000, jitterKm = 0.5 } = body;

  if (!userId || !objectTypeId) {
    return NextResponse.json({ error: 'userId and objectTypeId required' }, { status: 400 });
  }

  const key = simKey(userId, objectTypeId);

  // ═══════════════════════════════════════
  // START — Begin continuous simulation
  // ═══════════════════════════════════════
  if (action === 'start') {
    // Stop existing simulation for this type
    if (activeSims.has(key)) {
      clearInterval(activeSims.get(key)!.timer);
      activeSims.delete(key);
    }

    const objects = await loadGeoObjects(userId, objectTypeId);
    if (objects.length === 0) {
      return NextResponse.json({ error: 'No objects with geo coordinates found in this type' }, { status: 404 });
    }

    const tickFn = TICK_FN[pattern] || TICK_FN.random_walk;
    let tickCount = 0;

    const timer = setInterval(async () => {
      tickCount++;
      for (const obj of objects) {
        tickFn(obj, tickCount);
      }
      try {
        await emitPositions(userId, objectTypeId, objects);
      } catch (err) {
        console.error('[Simulator] Emit error:', err);
      }
    }, Math.max(intervalMs, 200)); // Min 200ms interval

    // Auto-stop after duration
    if (durationMs > 0) {
      setTimeout(() => {
        if (activeSims.has(key)) {
          clearInterval(activeSims.get(key)!.timer);
          activeSims.delete(key);
        }
      }, Math.min(durationMs, 10 * 60 * 1000)); // Max 10 min
    }

    const sim: SimulationState = {
      userId, objectTypeId, pattern, intervalMs,
      timer, objects, tickCount: 0, startedAt: Date.now(),
    };
    activeSims.set(key, sim);

    // Emit initial positions immediately
    await emitPositions(userId, objectTypeId, objects);

    return NextResponse.json({
      ok: true,
      simulation: {
        objectTypeId,
        pattern,
        objectCount: objects.length,
        intervalMs,
        durationMs: durationMs > 0 ? Math.min(durationMs, 600000) : 'indefinite',
      },
    });
  }

  // ═══════════════════════════════════════
  // STOP — End simulation
  // ═══════════════════════════════════════
  if (action === 'stop') {
    const sim = activeSims.get(key);
    if (!sim) {
      return NextResponse.json({ error: 'No active simulation for this type' }, { status: 404 });
    }
    clearInterval(sim.timer);
    activeSims.delete(key);

    return NextResponse.json({
      ok: true,
      stopped: {
        objectTypeId,
        ran_for_ms: Date.now() - sim.startedAt,
        ticks: sim.tickCount,
      },
    });
  }

  // ═══════════════════════════════════════
  // PULSE — Single batch, no timer
  // ═══════════════════════════════════════
  if (action === 'pulse') {
    const objects = await loadGeoObjects(userId, objectTypeId);
    if (objects.length === 0) {
      return NextResponse.json({ error: 'No objects with geo coordinates found' }, { status: 404 });
    }

    // Apply jitter to current positions
    for (const obj of objects) {
      const dLat = (Math.random() - 0.5) * 2 * jitterKm;
      const dLng = (Math.random() - 0.5) * 2 * jitterKm;
      const pos = offsetPosition(obj.currentLat, obj.currentLng, dLat, dLng);
      obj.currentLat = pos.lat;
      obj.currentLng = pos.lng;
      obj.heading = Math.random() * 360;
      obj.speed = 10 + Math.random() * 80;
    }

    await emitPositions(userId, objectTypeId, objects);

    return NextResponse.json({
      ok: true,
      pulsed: objects.length,
      objectTypeId,
    });
  }

  return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
}

// ─────────────────────────────────────────────────────────────────
// GET — List active simulations
// ─────────────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('userId');

  const sims: any[] = [];
  for (const [key, sim] of activeSims) {
    if (userId && sim.userId !== userId) continue;
    sims.push({
      key,
      userId: sim.userId,
      objectTypeId: sim.objectTypeId,
      pattern: sim.pattern,
      objectCount: sim.objects.length,
      intervalMs: sim.intervalMs,
      tickCount: sim.tickCount,
      runningMs: Date.now() - sim.startedAt,
      startedAt: new Date(sim.startedAt).toISOString(),
    });
  }

  return NextResponse.json({ simulations: sims });
}

// ─────────────────────────────────────────────────────────────────
// DELETE — Stop all simulations for user
// ─────────────────────────────────────────────────────────────────

export async function DELETE(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('userId');

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  let stopped = 0;
  for (const [key, sim] of activeSims) {
    if (sim.userId === userId) {
      clearInterval(sim.timer);
      activeSims.delete(key);
      stopped++;
    }
  }

  return NextResponse.json({ ok: true, stopped });
}
