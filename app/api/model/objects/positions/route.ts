// app/api/model/objects/positions/route.ts — v2.0 (workspace migration)
/**
 * Position Frames API — Generic Real-time Position Ingestion
 *
 * v2.0: Clerk Organizations + RLS (Phase 1.3)
 *   - Replaces `userId` query/body with `requirePermission('view'|'write')`.
 *   - `object_position_history` is read/written through supabaseRLS. The
 *     legacy `user_id` UUID column (from pre-Clerk Supabase Auth) is no
 *     longer set on INSERT and is no longer used as a filter — tenancy is
 *     enforced by `workspace_id` + `object_id` membership under RLS.
 *   - Redis keys are unchanged (still scoped by objectTypeId/objectId).
 *
 * ARCHITECTURE:
 * External System (GPS, IoT, webhook) → POST /api/model/objects/positions
 *   → Normalize via adapter → Store in Redis (live) + Supabase (history)
 *   → Frontend polls GET for latest frames → ObjectTypeMapView animates
 *
 * ══════════════════════════════════════════════════════════════════
 * POST /api/model/objects/positions
 *   Body: { frames: PositionFrame[] } — direct frames
 *     OR: { adapter: 'ais_vessel' | 'opensky' | ..., payload: {...} } — auto-normalize
 *
 * GET /api/model/objects/positions?objectTypeId=X[&since=timestamp]
 *   → Returns latest position frames for all objects in a type
 *
 * GET /api/model/objects/positions?objectId=X&history=true[&limit=100]
 *   → Returns position history (trail) for a single object
 *
 * DELETE /api/model/objects/positions?objectTypeId=X
 *   → Clear all live frames for a type
 * ══════════════════════════════════════════════════════════════════
 *
 * SUPPORTED ADAPTERS (normalize external formats to PositionFrame):
 *   generic       — Default: { id, lat, lng, ... }
 *   ais_vessel    — AIS/MarineTraffic vessel tracking
 *   opensky       — OpenSky Network aircraft tracking
 *   traccar       — Traccar GPS platform (fleet/vehicles)
 *   fleet_complete — FleetComplete API
 *   here_tracking  — HERE Tracking (logistics)
 *   owntracks     — OwnTracks (personal GPS)
 *   tile38        — Tile38 geofence events
 *   mqtt_gps      — MQTT GPS payloads (IoT devices)
 *   geojson       — GeoJSON Feature/FeatureCollection
 *   csv_batch     — CSV batch upload (id,lat,lng,timestamp)
 *
 * REDIS STRUCTURE:
 *   positions:{objectTypeId}:{objectId} → JSON PositionFrame (latest)
 *   positions:{objectTypeId}:_index     → SET of objectIds with positions
 *   TTL: 300s (5 min) — positions expire if not refreshed
 *
 * SUPABASE TABLE: object_position_history
 *   id, object_id, object_type_id, workspace_id, lat, lng, altitude,
 *   speed, heading, metadata, timestamp, created_at
 *   NOTE: legacy `user_id` column is NOT populated post-v2.0.
 */

import { NextRequest, NextResponse } from 'next/server';
import Redis from 'ioredis';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// ════════════════════════════════════════════════════════════════════
// TYPES
// ════════════════════════════════════════════════════════════════════

export interface PositionFrame {
  /** Object ID or external entity identifier */
  objectId: string;
  /** Optional object name (for display) */
  objectName?: string;
  /** Object type ID */
  objectTypeId: string;
  lat: number;
  lng: number;
  altitude?: number;
  speed?: number;
  heading?: number;
  /** Extra metadata from the source system */
  metadata?: Record<string, any>;
  /** Epoch ms */
  timestamp: number;
}

interface AdapterPayload {
  adapter: string;
  objectTypeId: string;
  payload: any;
  /** Optional mapping: external field → objectId lookup */
  idMapping?: Record<string, string>;
}

// ════════════════════════════════════════════════════════════════════
// REDIS CONNECTION (reuse from existing config)
// ════════════════════════════════════════════════════════════════════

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

const REDIS_TTL = 300; // 5 minutes
const REDIS_PREFIX = 'positions';

// ════════════════════════════════════════════════════════════════════
// POST — Ingest position frames
// ════════════════════════════════════════════════════════════════════

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;

  try {
    const body = await request.json();

    let frames: PositionFrame[] = [];

    // ── Direct frames ──
    if (body.frames && Array.isArray(body.frames)) {
      frames = body.frames.map(normalizeFrame).filter(Boolean) as PositionFrame[];
    }

    // ── Adapter-based ingestion ──
    if (body.adapter && body.payload) {
      const adapted = runAdapter(body.adapter, body.objectTypeId, body.payload, body.idMapping);
      frames = adapted;
    }

    if (frames.length === 0) {
      return NextResponse.json({ error: 'No valid position frames' }, { status: 400 });
    }

    // ── Store in Redis (live) ──
    const r = getRedis();
    const pipeline = r.pipeline();

    for (const frame of frames) {
      const key = `${REDIS_PREFIX}:${frame.objectTypeId}:${frame.objectId}`;
      const indexKey = `${REDIS_PREFIX}:${frame.objectTypeId}:_index`;
      pipeline.set(key, JSON.stringify(frame), 'EX', REDIS_TTL);
      pipeline.sadd(indexKey, frame.objectId);
      pipeline.expire(indexKey, REDIS_TTL);
    }

    await pipeline.exec();

    // ── Store in Supabase (history) — batch insert, non-blocking ──
    // NOTE: legacy `user_id` UUID column is intentionally NOT set.
    // Tenancy is enforced via workspace_id + object_id under RLS.
    const historyRows = frames.map(f => ({
      workspace_id: workspaceId,
      object_id: f.objectId,
      object_type_id: f.objectTypeId,
      lat: f.lat,
      lng: f.lng,
      altitude: f.altitude || null,
      speed: f.speed || null,
      heading: f.heading || null,
      metadata: f.metadata || {},
      timestamp: new Date(f.timestamp).toISOString(),
    }));

    // Fire-and-forget — don't block the response
    supabaseRLS
      .from('object_position_history')
      .insert(historyRows)
      .then(({ error }) => {
        if (error) console.warn('[Positions] History insert warning:', error.message);
      });

    return NextResponse.json({
      ingested: frames.length,
      objectTypeIds: [...new Set(frames.map(f => f.objectTypeId))],
    });

  } catch (err: any) {
    console.error('[Positions] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ════════════════════════════════════════════════════════════════════
// GET — Retrieve latest positions / history
// ════════════════════════════════════════════════════════════════════

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = new URL(request.url);
  const objectTypeId = searchParams.get('objectTypeId');
  const objectId = searchParams.get('objectId');
  const history = searchParams.get('history') === 'true';
  const since = searchParams.get('since');
  const limit = Math.min(parseInt(searchParams.get('limit') || '200', 10), 1000);

  try {
    // ── History for single object ──
    if (objectId && history) {
      const { data, error } = await supabaseRLS
        .from('object_position_history')
        .select('lat, lng, altitude, speed, heading, metadata, timestamp')
        .eq('object_id', objectId)
        .order('timestamp', { ascending: true })
        .limit(limit);

      if (error) throw error;
      return NextResponse.json({ trail: data || [] });
    }

    // ── Latest positions for all objects in type (from Redis) ──
    if (objectTypeId) {
      const r = getRedis();
      const indexKey = `${REDIS_PREFIX}:${objectTypeId}:_index`;
      const objectIds = await r.smembers(indexKey);

      if (objectIds.length === 0) {
        return NextResponse.json({ frames: [] });
      }

      const keys = objectIds.map(id => `${REDIS_PREFIX}:${objectTypeId}:${id}`);
      const values = await r.mget(...keys);

      const frames: PositionFrame[] = [];
      for (const val of values) {
        if (val) {
          try {
            const frame = JSON.parse(val);
            // Filter by since if provided
            if (since && frame.timestamp < parseInt(since, 10)) continue;
            frames.push(frame);
          } catch { /* skip corrupt data */ }
        }
      }

      return NextResponse.json({ frames });
    }

    return NextResponse.json({ error: 'objectTypeId or objectId required' }, { status: 400 });

  } catch (err: any) {
    console.error('[Positions] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ════════════════════════════════════════════════════════════════════
// DELETE — Clear live positions
// ════════════════════════════════════════════════════════════════════

export async function DELETE(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = new URL(request.url);
  const objectTypeId = searchParams.get('objectTypeId');

  if (!objectTypeId) {
    return NextResponse.json({ error: 'objectTypeId required' }, { status: 400 });
  }

  try {
    const r = getRedis();
    const indexKey = `${REDIS_PREFIX}:${objectTypeId}:_index`;
    const objectIds = await r.smembers(indexKey);

    if (objectIds.length > 0) {
      const keys = objectIds.map(id => `${REDIS_PREFIX}:${objectTypeId}:${id}`);
      await r.del(...keys, indexKey);
    }

    return NextResponse.json({ cleared: objectIds.length });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ════════════════════════════════════════════════════════════════════
// FRAME NORMALIZER
// ════════════════════════════════════════════════════════════════════

function normalizeFrame(raw: any): PositionFrame | null {
  if (!raw) return null;
  const lat = parseFloat(raw.lat ?? raw.latitude ?? raw.geo_latitude);
  const lng = parseFloat(raw.lng ?? raw.lon ?? raw.longitude ?? raw.geo_longitude);
  if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

  return {
    objectId: String(raw.objectId ?? raw.object_id ?? raw.id ?? raw.entity_id ?? ''),
    objectName: raw.objectName ?? raw.name ?? raw.label ?? undefined,
    objectTypeId: String(raw.objectTypeId ?? raw.object_type_id ?? ''),
    lat,
    lng,
    altitude: raw.altitude ?? raw.alt ?? raw.elevation ?? undefined,
    speed: raw.speed ?? raw.velocity ?? raw.sog ?? undefined,
    heading: raw.heading ?? raw.course ?? raw.cog ?? raw.bearing ?? undefined,
    metadata: raw.metadata ?? {},
    timestamp: raw.timestamp ?? raw.ts ?? raw.time ?? Date.now(),
  };
}

// ════════════════════════════════════════════════════════════════════
// ADAPTERS — Normalize 10+ external tracking formats
// ════════════════════════════════════════════════════════════════════

function runAdapter(
  adapter: string,
  objectTypeId: string,
  payload: any,
  idMapping?: Record<string, string>,
): PositionFrame[] {
  const normalizers: Record<string, (p: any, typeId: string, m?: Record<string, string>) => PositionFrame[]> = {
    generic: adapterGeneric,
    ais_vessel: adapterAIS,
    opensky: adapterOpenSky,
    traccar: adapterTraccar,
    fleet_complete: adapterFleetComplete,
    here_tracking: adapterHereTracking,
    owntracks: adapterOwnTracks,
    tile38: adapterTile38,
    mqtt_gps: adapterMqttGps,
    geojson: adapterGeoJSON,
    csv_batch: adapterCSVBatch,
  };

  const fn = normalizers[adapter];
  if (!fn) {
    console.warn(`[Positions] Unknown adapter: ${adapter}, falling back to generic`);
    return adapterGeneric(payload, objectTypeId, idMapping);
  }

  return fn(payload, objectTypeId, idMapping);
}

// ── Generic: array of { id, lat, lng, ... } ──
function adapterGeneric(payload: any, typeId: string, mapping?: Record<string, string>): PositionFrame[] {
  const items = Array.isArray(payload) ? payload : payload.items || payload.data || [payload];
  return items.map((item: any) => {
    const id = mapping?.[item.id || item.name] || item.id || item.name || '';
    return normalizeFrame({ ...item, objectId: id, objectTypeId: typeId });
  }).filter(Boolean) as PositionFrame[];
}

// ── AIS/MarineTraffic vessel tracking ──
function adapterAIS(payload: any, typeId: string): PositionFrame[] {
  const vessels = Array.isArray(payload) ? payload : payload.vessels || payload.data || [payload];
  return vessels.map((v: any) => normalizeFrame({
    objectId: String(v.mmsi || v.imo || v.id),
    objectName: v.shipname || v.name || v.vessel_name,
    objectTypeId: typeId,
    lat: v.lat ?? v.latitude,
    lng: v.lon ?? v.lng ?? v.longitude,
    speed: v.sog ?? v.speed, // Speed Over Ground (knots)
    heading: v.cog ?? v.heading ?? v.course, // Course Over Ground
    altitude: 0,
    metadata: { mmsi: v.mmsi, imo: v.imo, flag: v.flag, shiptype: v.ship_type || v.shiptype, destination: v.destination },
    timestamp: v.timestamp ? new Date(v.timestamp).getTime() : Date.now(),
  })).filter(Boolean) as PositionFrame[];
}

// ── OpenSky Network aircraft ──
function adapterOpenSky(payload: any, typeId: string): PositionFrame[] {
  // OpenSky returns { time, states: [[icao24, callsign, origin, timePosition, lastContact, lng, lat, baro_altitude, on_ground, velocity, heading, ...]] }
  const states = payload.states || payload.data || [];
  return states.map((s: any[]) => {
    if (!Array.isArray(s) || s.length < 11) return null;
    return normalizeFrame({
      objectId: String(s[0]), // ICAO24
      objectName: (s[1] || '').trim() || s[0], // callsign
      objectTypeId: typeId,
      lat: s[6],
      lng: s[5],
      altitude: s[7] ?? s[13], // baro or geo altitude
      speed: s[9], // velocity m/s
      heading: s[10], // true track
      metadata: { icao24: s[0], callsign: (s[1] || '').trim(), origin_country: s[2], on_ground: s[8] },
      timestamp: (s[3] || payload.time || Math.floor(Date.now() / 1000)) * 1000,
    });
  }).filter(Boolean) as PositionFrame[];
}

// ── Traccar GPS Platform ──
function adapterTraccar(payload: any, typeId: string): PositionFrame[] {
  const positions = Array.isArray(payload) ? payload : payload.positions || [payload];
  return positions.map((p: any) => normalizeFrame({
    objectId: String(p.deviceId || p.id),
    objectName: p.deviceName || p.name,
    objectTypeId: typeId,
    lat: p.latitude,
    lng: p.longitude,
    altitude: p.altitude,
    speed: p.speed, // knots in Traccar
    heading: p.course,
    metadata: { deviceId: p.deviceId, protocol: p.protocol, attributes: p.attributes },
    timestamp: p.fixTime ? new Date(p.fixTime).getTime() : p.serverTime ? new Date(p.serverTime).getTime() : Date.now(),
  })).filter(Boolean) as PositionFrame[];
}

// ── FleetComplete ──
function adapterFleetComplete(payload: any, typeId: string): PositionFrame[] {
  const vehicles = Array.isArray(payload) ? payload : payload.vehicles || payload.data || [payload];
  return vehicles.map((v: any) => normalizeFrame({
    objectId: String(v.vehicleId || v.id || v.assetId),
    objectName: v.vehicleName || v.name || v.label,
    objectTypeId: typeId,
    lat: v.latitude ?? v.location?.lat,
    lng: v.longitude ?? v.location?.lng,
    speed: v.speed ?? v.currentSpeed,
    heading: v.heading ?? v.direction,
    metadata: { driver: v.driverName, status: v.status, odometer: v.odometer },
    timestamp: v.timestamp ? new Date(v.timestamp).getTime() : Date.now(),
  })).filter(Boolean) as PositionFrame[];
}

// ── HERE Tracking ──
function adapterHereTracking(payload: any, typeId: string): PositionFrame[] {
  const items = Array.isArray(payload) ? payload : payload.data || payload.notifications || [payload];
  return items.map((item: any) => {
    const pos = item.position || item;
    return normalizeFrame({
      objectId: String(item.trackingId || item.deviceId || item.id),
      objectName: item.name || item.label,
      objectTypeId: typeId,
      lat: pos.lat ?? pos.latitude,
      lng: pos.lng ?? pos.longitude,
      altitude: pos.alt ?? pos.altitude,
      speed: pos.speed,
      heading: pos.heading ?? pos.course,
      metadata: { trackingId: item.trackingId, system: item.system },
      timestamp: pos.timestamp ? new Date(pos.timestamp).getTime() : Date.now(),
    });
  }).filter(Boolean) as PositionFrame[];
}

// ── OwnTracks (personal GPS) ──
function adapterOwnTracks(payload: any, typeId: string): PositionFrame[] {
  // OwnTracks sends: { _type: "location", tid: "xx", lat, lon, tst, vel, cog, alt, batt, ... }
  if (payload._type !== 'location' && !payload.lat) return [];
  return [normalizeFrame({
    objectId: payload.tid || payload.topic || 'unknown',
    objectName: payload.tid,
    objectTypeId: typeId,
    lat: payload.lat,
    lng: payload.lon,
    altitude: payload.alt,
    speed: payload.vel, // km/h
    heading: payload.cog,
    metadata: { battery: payload.batt, accuracy: payload.acc, connection: payload.conn },
    timestamp: (payload.tst || Math.floor(Date.now() / 1000)) * 1000,
  })].filter(Boolean) as PositionFrame[];
}

// ── Tile38 geofence events ──
function adapterTile38(payload: any, typeId: string): PositionFrame[] {
  // Tile38 webhook: { command, group, detect, hook, key, id, object: { type, coordinates: [lng, lat] } }
  const obj = payload.object;
  if (!obj || !obj.coordinates) return [];
  const [lng, lat] = obj.coordinates;
  return [normalizeFrame({
    objectId: String(payload.id),
    objectTypeId: typeId,
    lat, lng,
    metadata: { detect: payload.detect, hook: payload.hook, key: payload.key },
    timestamp: Date.now(),
  })].filter(Boolean) as PositionFrame[];
}

// ── MQTT GPS (IoT devices) ──
function adapterMqttGps(payload: any, typeId: string): PositionFrame[] {
  // Common MQTT GPS format: { device_id, lat, lng, ... } or nested
  const item = payload.message || payload.data || payload;
  return [normalizeFrame({
    objectId: String(item.device_id || item.deviceId || item.id || item.client_id),
    objectName: item.name || item.label,
    objectTypeId: typeId,
    lat: item.lat ?? item.latitude ?? item.gps_lat,
    lng: item.lng ?? item.lon ?? item.longitude ?? item.gps_lon,
    altitude: item.alt ?? item.altitude ?? item.gps_alt,
    speed: item.speed ?? item.velocity,
    heading: item.heading ?? item.course ?? item.bearing,
    metadata: { rssi: item.rssi, battery: item.battery, topic: payload.topic },
    timestamp: item.timestamp ?? item.ts ?? Date.now(),
  })].filter(Boolean) as PositionFrame[];
}

// ── GeoJSON Feature/FeatureCollection ──
function adapterGeoJSON(payload: any, typeId: string): PositionFrame[] {
  const features = payload.type === 'FeatureCollection'
    ? payload.features || []
    : payload.type === 'Feature' ? [payload] : [];

  return features.map((f: any) => {
    const coords = f.geometry?.coordinates; // [lng, lat] or [lng, lat, alt]
    if (!coords || !Array.isArray(coords)) return null;
    const props = f.properties || {};
    return normalizeFrame({
      objectId: String(f.id || props.id || props.name || ''),
      objectName: props.name || props.label || props.title,
      objectTypeId: typeId,
      lat: coords[1],
      lng: coords[0],
      altitude: coords[2],
      speed: props.speed ?? props.velocity,
      heading: props.heading ?? props.course,
      metadata: props,
      timestamp: props.timestamp ? new Date(props.timestamp).getTime() : Date.now(),
    });
  }).filter(Boolean) as PositionFrame[];
}

// ── CSV Batch: "id,lat,lng,timestamp\n..." or array of arrays ──
function adapterCSVBatch(payload: any, typeId: string): PositionFrame[] {
  let rows: string[][] = [];

  if (typeof payload === 'string') {
    rows = payload.trim().split('\n').map(line => line.split(',').map(s => s.trim()));
  } else if (Array.isArray(payload)) {
    rows = payload;
  }

  // Skip header row if it contains non-numeric lat
  if (rows.length > 0 && isNaN(parseFloat(rows[0][1]))) {
    rows = rows.slice(1);
  }

  return rows.map(row => {
    if (row.length < 3) return null;
    return normalizeFrame({
      objectId: row[0],
      objectTypeId: typeId,
      lat: parseFloat(row[1]),
      lng: parseFloat(row[2]),
      timestamp: row[3] ? new Date(row[3]).getTime() : Date.now(),
      speed: row[4] ? parseFloat(row[4]) : undefined,
      heading: row[5] ? parseFloat(row[5]) : undefined,
    });
  }).filter(Boolean) as PositionFrame[];
}
