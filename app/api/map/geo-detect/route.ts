// app/api/map/geo-detect/route.ts
// ═══════════════════════════════════════════════════════════════════
// Map-layer geo mappability. The Map asks; the object type only answers
// with its data. Nothing here touches the dataset sync or the base-type
// engine — geographic mappability is a Map-feature concern resolved here,
// on demand, per object type.
//
// POST { objectTypeIds: string[] }
//   → { results: { [id]: { mappable: boolean, mapping: GeoMapping|null } } }
//
// Mappability is decided by DATA, never by ambiguous column names alone
// (a column merely NAMED "location"/"position" is usually not coordinates).
//
// Per type:
//   1. a property already typed GeoPoint → mappable (schema signal, no AI).
//   2. else sample its objects and run the plotter's own extractGeo — a
//      deterministic value+name parse (lat/lng in range, or a value that
//      parses as coordinates). Same signal that will actually plot.
//   3. else confirmGeoMapping — value facts GROUND a Haiku LLM that pairs
//      lat/lng in any language (latitud/经度/breddegrad…), only when the
//      values yield candidates. Result cached per type.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { isGeoPointType } from '@/lib/map/geo';
import { confirmGeoMapping, type GeoMapping } from '@/lib/types/geo-ai';
import {
  isLatName, isLngName, extractGeo, COMBINED_COORD,
  type ColumnSample,
} from '@/lib/types/geo-detect';

interface GeoResult {
  mappable: boolean;
  mapping: GeoMapping | null;
}

// Best-effort GeoMapping from column NAMES — matches what the plotter's
// extractGeo will use. Mapping isn't consumed by the plotter yet (it reads
// extractGeo directly), so a null here still plots fine.
function nameMapping(cols: string[]): GeoMapping | null {
  const lat = cols.find(isLatName);
  const lng = cols.find(isLngName);
  if (lat && lng) return { kind: 'pair', latColumn: lat, lngColumn: lng };
  const combined = cols.find((c) => {
    const k = (c || '').toLowerCase();
    return COMBINED_COORD.some((p) => k === p || k.endsWith(`_${p}`) || k.startsWith(`${p}_`));
  });
  return combined ? { kind: 'point', column: combined } : null;
}

const SAMPLE_SIZE = 60;
const CACHE_TTL_MS = 10 * 60 * 1000;
const geoCache = new Map<string, { value: GeoResult; at: number }>();

function cacheGet(id: string): GeoResult | null {
  const hit = geoCache.get(id);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) { geoCache.delete(id); return null; }
  return hit.value;
}

function cacheSet(id: string, value: GeoResult) {
  geoCache.set(id, { value, at: Date.now() });
}

async function detectForType(workspaceId: string, objectTypeId: string): Promise<GeoResult> {
  // Key by workspace: object type ids are global UUIDs and isolation is RLS,
  // so a bare-id key would serve one tenant's verdict (+ its column names) to
  // another on a warm-process cache hit. Composite key keeps the cache faithful
  // to RLS.
  const cacheKey = `${workspaceId}:${objectTypeId}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  // 1) Cheap path — an existing GeoPoint property (e.g. a PostGIS `point`
  //    column already typed at sync, or a manually-set GeoPoint).
  const { data: props } = await supabaseRLS
    .from('object_type_properties')
    .select('column_name, data_type')
    .eq('object_type_id', objectTypeId);
  const geoProp = (props || []).find((p: any) => isGeoPointType(p.data_type));
  if (geoProp) {
    const result: GeoResult = { mappable: true, mapping: { kind: 'point', column: geoProp.column_name } };
    cacheSet(cacheKey, result);
    return result;
  }

  // 2) Data path — sample objects and decide from VALUES (never from an
  //    ambiguous name alone). Order by (name, id) — the SAME order the plotter
  //    (/api/model/objects) lists by — so the 60-row detection window is the
  //    deterministic prefix of what actually plots first (no flapping verdict).
  const { data: objs } = await supabaseRLS
    .from('objects_resolved')
    .select('properties')
    .eq('object_type_id', objectTypeId)
    .eq('status', 'active')
    .order('name', { ascending: true })
    .order('id', { ascending: true })
    .limit(SAMPLE_SIZE);

  const rows = (objs || []).map((o: any) => o.properties || {}).filter((p: any) => p && typeof p === 'object');
  if (rows.length === 0) {
    // Do NOT cache 'empty sample → unmappable': the type may still be importing,
    // so a durable negative would hide it from the modal for the whole TTL.
    return { mappable: false, mapping: null };
  }

  // 2a) Deterministic — the plotter's own extractGeo (value-grounded: lat/lng
  //     numbers in range, or a value that parses as coordinates). If a sampled
  //     object yields coordinates, the type will actually plot.
  if (rows.some((r: any) => extractGeo(r))) {
    const keys0 = new Set<string>();
    for (const r of rows) for (const k of Object.keys(r)) keys0.add(k);
    const result: GeoResult = { mappable: true, mapping: nameMapping([...keys0]) };
    cacheSet(cacheKey, result);
    return result;
  }

  // 2b) AI fallback — values are geographic but named in a way extractGeo's
  //     patterns don't catch (latitud/经度/breddegrad/…). Value facts still
  //     ground the model, so it can only label columns whose data is geo.
  const keys = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) keys.add(k);
  const cols: ColumnSample[] = [...keys].map((name) => ({ name, values: rows.map((r: any) => r[name]) }));

  const mapping = await confirmGeoMapping(cols);
  const result: GeoResult = { mappable: !!mapping, mapping };
  cacheSet(cacheKey, result);
  return result;
}

// UUID v4-ish shape — only real object-type ids reach the DB/LLM; junk strings
// are dropped before they can each cost two round-trips and poison the cache.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS = 200;     // generous bound on a single batch
const CONCURRENCY = 8;   // cap simultaneous DB/LLM fan-out per request

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }
  const raw: unknown[] = Array.isArray(body?.objectTypeIds) ? body.objectTypeIds : [];
  const ids: string[] = Array.from(new Set(
    raw.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)),
  )).slice(0, MAX_IDS);
  if (ids.length === 0) return NextResponse.json({ results: {} });

  // Bounded worker pool — never open more than CONCURRENCY simultaneous
  // DB/LLM calls, even within the MAX_IDS batch (protects the connection pool
  // and the Anthropic budget against a single large request).
  const results: Record<string, GeoResult> = {};
  let cursor = 0;
  const worker = async () => {
    while (cursor < ids.length) {
      const id = ids[cursor++];
      try { results[id] = await detectForType(workspaceId, id); }
      catch { results[id] = { mappable: false, mapping: null }; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker));
  return NextResponse.json({ results });
}
