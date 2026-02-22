// ═══════════════════════════════════════════════════════════════════
// app/api/positions/route.ts — Position Tracking API
//
// GET    ?userId=xxx                           → list sources
// GET    ?userId=xxx&sourceId=xxx              → source detail + rules
// GET    ?userId=xxx&resource=3d_config&objectTypeId=xxx → 3D config
// POST   { userId, action: 'create_source', ... }       → create source
// POST   { userId, action: 'create_rule', ... }         → create resolution rule
// POST   { userId, action: 'save_3d_config', ... }      → save 3D config
// PUT    { userId, sourceId, ... }              → update source
// DELETE ?userId=xxx&sourceId=xxx               → delete source
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// ─────────────────────────────────────────────────────────────────
// ADAPTER REGISTRY — metadata for each adapter type
// ─────────────────────────────────────────────────────────────────

export const ADAPTER_REGISTRY: Record<string, {
  name: string;
  description: string;
  icon: string;
  category: 'vehicle' | 'maritime' | 'aviation' | 'iot' | 'personal' | 'generic';
  configSchema: Array<{ key: string; label: string; type: 'text' | 'password' | 'number' | 'select'; required?: boolean; options?: string[] }>;
  defaultMapping: Record<string, string>;
}> = {
  gps_tracker: {
    name: 'GPS Tracker',
    description: 'Generic GPS tracker API — supports any device that sends lat/lng via REST webhook',
    icon: '📡', category: 'vehicle',
    configSchema: [
      { key: 'api_url', label: 'API URL (optional for polling)', type: 'text' },
      { key: 'api_key', label: 'API Key', type: 'password' },
      { key: 'poll_interval_s', label: 'Poll interval (seconds)', type: 'number' },
    ],
    defaultMapping: { external_id: '$.device_id', latitude: '$.lat', longitude: '$.lng', speed: '$.speed', heading: '$.heading', timestamp: '$.timestamp' },
  },
  ais: {
    name: 'AIS Marine',
    description: 'Automatic Identification System — track vessels via MarineTraffic, VesselFinder, or AISHub',
    icon: '🚢', category: 'maritime',
    configSchema: [
      { key: 'provider', label: 'Provider', type: 'select', options: ['marinetraffic', 'vesselfinder', 'aishub', 'custom'], required: true },
      { key: 'api_key', label: 'API Key', type: 'password', required: true },
      { key: 'poll_interval_s', label: 'Poll interval (seconds)', type: 'number' },
    ],
    defaultMapping: { external_id: '$.MMSI', latitude: '$.LAT', longitude: '$.LON', speed: '$.SPEED', heading: '$.HEADING', timestamp: '$.TIMESTAMP' },
  },
  adsb: {
    name: 'ADS-B / OpenSky',
    description: 'Aircraft tracking via ADS-B transponders — OpenSky Network, FlightRadar24, ADSBexchange',
    icon: '✈️', category: 'aviation',
    configSchema: [
      { key: 'provider', label: 'Provider', type: 'select', options: ['opensky', 'adsbexchange', 'flightradar24', 'custom'], required: true },
      { key: 'api_key', label: 'API Key (if required)', type: 'password' },
      { key: 'bounding_box', label: 'Bounding box (lat1,lng1,lat2,lng2)', type: 'text' },
      { key: 'poll_interval_s', label: 'Poll interval (seconds)', type: 'number' },
    ],
    defaultMapping: { external_id: '$.icao24', latitude: '$.latitude', longitude: '$.longitude', altitude: '$.baro_altitude', speed: '$.velocity', heading: '$.true_track', timestamp: '$.time_position' },
  },
  traccar: {
    name: 'Traccar',
    description: 'Open-source GPS tracking platform — supports 1500+ device models',
    icon: '🗺️', category: 'vehicle',
    configSchema: [
      { key: 'server_url', label: 'Traccar server URL', type: 'text', required: true },
      { key: 'username', label: 'Username', type: 'text', required: true },
      { key: 'password', label: 'Password', type: 'password', required: true },
    ],
    defaultMapping: { external_id: '$.deviceId', latitude: '$.latitude', longitude: '$.longitude', speed: '$.speed', heading: '$.course', altitude: '$.altitude', timestamp: '$.fixTime' },
  },
  mqtt: {
    name: 'MQTT Broker',
    description: 'IoT message broker — track any MQTT-enabled device (drones, sensors, robots, agriculture)',
    icon: '📶', category: 'iot',
    configSchema: [
      { key: 'broker_url', label: 'Broker URL (mqtt://...)', type: 'text', required: true },
      { key: 'topic', label: 'Topic pattern', type: 'text', required: true },
      { key: 'username', label: 'Username', type: 'text' },
      { key: 'password', label: 'Password', type: 'password' },
    ],
    defaultMapping: { external_id: '$.device_id', latitude: '$.lat', longitude: '$.lon', speed: '$.speed', timestamp: '$.ts' },
  },
  owntracks: {
    name: 'OwnTracks',
    description: 'Personal location tracker — open-source app for iOS/Android',
    icon: '📱', category: 'personal',
    configSchema: [
      { key: 'mode', label: 'Mode', type: 'select', options: ['http', 'mqtt'], required: true },
    ],
    defaultMapping: { external_id: '$.tid', latitude: '$.lat', longitude: '$.lon', altitude: '$.alt', speed: '$.vel', heading: '$.cog', timestamp: '$.tst' },
  },
  fleet_api: {
    name: 'Fleet Management API',
    description: 'Enterprise fleet tracking — Geotab, Samsara, Verizon Connect, Teletrac Navman',
    icon: '🚛', category: 'vehicle',
    configSchema: [
      { key: 'provider', label: 'Provider', type: 'select', options: ['geotab', 'samsara', 'verizon_connect', 'teletrac', 'custom'], required: true },
      { key: 'api_url', label: 'API URL', type: 'text', required: true },
      { key: 'api_key', label: 'API Key', type: 'password', required: true },
      { key: 'poll_interval_s', label: 'Poll interval (seconds)', type: 'number' },
    ],
    defaultMapping: { external_id: '$.vehicleId', latitude: '$.latitude', longitude: '$.longitude', speed: '$.speed', heading: '$.heading', timestamp: '$.dateTime' },
  },
  here_tracking: {
    name: 'HERE / Google Tracking',
    description: 'Last-mile delivery and courier tracking via HERE Tracking or Google Maps APIs',
    icon: '📦', category: 'generic',
    configSchema: [
      { key: 'provider', label: 'Provider', type: 'select', options: ['here', 'google', 'custom'], required: true },
      { key: 'api_key', label: 'API Key', type: 'password', required: true },
    ],
    defaultMapping: { external_id: '$.trackingId', latitude: '$.position.lat', longitude: '$.position.lng', speed: '$.position.speed', timestamp: '$.timestamp' },
  },
  satellite: {
    name: 'Satellite / LoRa',
    description: 'Low-power wide-area tracking — Sigfox, LoRa, Iridium, satellite for remote assets',
    icon: '🛰️', category: 'iot',
    configSchema: [
      { key: 'provider', label: 'Provider', type: 'select', options: ['sigfox', 'lorawan', 'iridium', 'globalstar', 'custom'], required: true },
      { key: 'api_key', label: 'API Key / Callback URL', type: 'password', required: true },
    ],
    defaultMapping: { external_id: '$.deviceId', latitude: '$.lat', longitude: '$.lng', timestamp: '$.time' },
  },
  webhook: {
    name: 'Custom Webhook',
    description: 'Universal fallback — accepts any JSON payload with position data. Configure field mapping.',
    icon: '🔗', category: 'generic',
    configSchema: [
      { key: 'payload_format', label: 'Payload format', type: 'select', options: ['flat', 'geojson', 'array', 'custom'] },
    ],
    defaultMapping: { external_id: '$.id', latitude: '$.lat', longitude: '$.lng', speed: '$.speed', heading: '$.heading', timestamp: '$.timestamp' },
  },
};

// ─────────────────────────────────────────────────────────────────
// GET — List sources, source detail, adapter registry, 3D config
// ─────────────────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const userId = p.get('userId');
  if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });

  const resource = p.get('resource');

  // Return adapter registry (for UI to build forms)
  if (resource === 'adapters') {
    return NextResponse.json({ adapters: ADAPTER_REGISTRY });
  }

  // 3D config for a specific object type
  if (resource === '3d_config') {
    const objectTypeId = p.get('objectTypeId');
    if (!objectTypeId) return NextResponse.json({ error: 'objectTypeId required' }, { status: 400 });
    const { data } = await supabase
      .from('object_type_3d_config')
      .select('*')
      .eq('object_type_id', objectTypeId)
      .eq('user_id', userId)
      .single();
    return NextResponse.json({ config: data || null });
  }

  // Source detail with resolution rules
  const sourceId = p.get('sourceId');
  if (sourceId) {
    const [{ data: source }, { data: rules }] = await Promise.all([
      supabase.from('position_sources').select('*').eq('id', sourceId).eq('user_id', userId).single(),
      supabase.from('position_resolution_rules').select('*, object_types(id, name, color)').eq('source_id', sourceId).eq('user_id', userId).order('priority'),
    ]);
    return NextResponse.json({ source, rules: rules || [] });
  }

  // List all sources with stats
  const { data: sources } = await supabase
    .from('position_sources')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  return NextResponse.json({ sources: sources || [] });
}

// ─────────────────────────────────────────────────────────────────
// POST — Create source, create rule, save 3D config
// ─────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { userId, action } = body;
  if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });

  // ── Create source ──
  if (action === 'create_source') {
    const { name, adapter_type, description, config, field_mapping } = body;
    if (!name || !adapter_type) return NextResponse.json({ error: 'name and adapter_type required' }, { status: 400 });
    if (!ADAPTER_REGISTRY[adapter_type]) return NextResponse.json({ error: `Unknown adapter: ${adapter_type}` }, { status: 400 });

    const { data, error } = await supabase
      .from('position_sources')
      .insert({
        user_id: userId, name, description: description || '',
        adapter_type,
        config: config || {},
        field_mapping: field_mapping || ADAPTER_REGISTRY[adapter_type].defaultMapping,
      })
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ source: data });
  }

  // ── Create resolution rule ──
  if (action === 'create_rule') {
    const { source_id, object_type_id, match_property, match_field, transform, priority } = body;
    if (!source_id || !object_type_id || !match_property) {
      return NextResponse.json({ error: 'source_id, object_type_id, match_property required' }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('position_resolution_rules')
      .insert({
        user_id: userId, source_id, object_type_id,
        match_property, match_field: match_field || 'external_id',
        transform: transform || null, priority: priority || 0,
      })
      .select('*, object_types(id, name, color)')
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ rule: data });
  }

  // ── Save 3D config ──
  if (action === 'save_3d_config') {
    const { object_type_id, model_type, model_params, alert_rules } = body;
    if (!object_type_id) return NextResponse.json({ error: 'object_type_id required' }, { status: 400 });

    const { data, error } = await supabase
      .from('object_type_3d_config')
      .upsert({
        object_type_id, user_id: userId,
        model_type: model_type || 'marker',
        model_params: model_params || {},
        alert_rules: alert_rules || [],
        updated_at: new Date().toISOString(),
      }, { onConflict: 'object_type_id' })
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ config: data });
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}

// ─────────────────────────────────────────────────────────────────
// PUT — Update source
// ─────────────────────────────────────────────────────────────────

export async function PUT(req: NextRequest) {
  const body = await req.json();
  const { userId, sourceId, ...updates } = body;
  if (!userId || !sourceId) return NextResponse.json({ error: 'userId and sourceId required' }, { status: 400 });

  const allowed = ['name', 'description', 'config', 'field_mapping', 'active'];
  const clean: Record<string, any> = { updated_at: new Date().toISOString() };
  for (const key of allowed) {
    if (key in updates) clean[key] = updates[key];
  }

  const { data, error } = await supabase
    .from('position_sources')
    .update(clean)
    .eq('id', sourceId)
    .eq('user_id', userId)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ source: data });
}

// ─────────────────────────────────────────────────────────────────
// DELETE — Delete source (cascades to rules)
// ─────────────────────────────────────────────────────────────────

export async function DELETE(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const userId = p.get('userId');
  const sourceId = p.get('sourceId');
  const ruleId = p.get('ruleId');

  if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });

  if (ruleId) {
    const { error } = await supabase
      .from('position_resolution_rules')
      .delete()
      .eq('id', ruleId)
      .eq('user_id', userId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ deleted: true });
  }

  if (sourceId) {
    const { error } = await supabase
      .from('position_sources')
      .delete()
      .eq('id', sourceId)
      .eq('user_id', userId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ deleted: true });
  }

  return NextResponse.json({ error: 'sourceId or ruleId required' }, { status: 400 });
}