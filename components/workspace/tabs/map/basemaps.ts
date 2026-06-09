// components/workspace/tabs/map/basemaps.ts
// ═══════════════════════════════════════════════════════════════════
// Basemap definitions for the Map app globe.
//
// Two modes share one MapLibre instance:
//   • 'map'       — CARTO Positron, the light cartographic basemap (same
//                   one the object-type map uses).
//   • 'satellite' — EOX/Esri true-color raster, toggled on top as an
//                   overlay layer.
// ═══════════════════════════════════════════════════════════════════

import type { Map as MlMap } from 'maplibre-gl';

export type BaseMode = 'map' | 'satellite';

// ── Base vector style — CARTO Positron (same as the object-type map) ──
export const CARTO_POSITRON = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

// ── Satellite overlay (Esri World Imagery — sub-meter, no API key) ──
// Sharp to z19 (sub-meter aerial in metros), unlike Sentinel-2 cloudless
// which is 10m and goes soft at city zoom.
// NOTE: Esri's free/developer tier is NON-COMMERCIAL per ToS. For a
// commercial GA, swap SATELLITE_TILES/ATTRIBUTION to a keyed provider —
// MapTiler 'satellite-v2' or Mapbox 'mapbox.satellite' (both commercial-OK,
// sub-meter). EOX Sentinel-2 cloudless (CC-BY) is the free-commercial
// fallback but only ~10m resolution.
export const SATELLITE_SOURCE_ID = 'node-satellite-src';
export const SATELLITE_LAYER_ID = 'node-satellite';
export const SATELLITE_TILES = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
];
export const SATELLITE_MAXZOOM = 19;
export const SATELLITE_ATTRIBUTION =
  'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community';

// ── Space fog presets (the planet halo) ──
export const FOG_MAP: any = {
  color: 'rgba(232, 226, 214, 0.6)',
  'high-color': 'rgba(150, 170, 210, 0.18)',
  'horizon-blend': 0.03,
  'space-color': 'rgba(241, 236, 224, 1.0)', // bone / off-white
  'star-intensity': 0,
};

export const FOG_SATELLITE: any = {
  color: 'rgba(120, 140, 170, 0.4)',
  'high-color': 'rgba(40, 80, 160, 0.35)',
  'horizon-blend': 0.02,
  'space-color': 'rgba(7, 11, 24, 1.0)', // deep space for the imagery look
  'star-intensity': 0.55,
};

/** Add the satellite raster overlay (hidden initially). Idempotent. */
export function ensureSatelliteLayer(map: MlMap) {
  if (map.getSource(SATELLITE_SOURCE_ID)) return;
  map.addSource(SATELLITE_SOURCE_ID, {
    type: 'raster',
    tiles: SATELLITE_TILES,
    tileSize: 256,
    maxzoom: SATELLITE_MAXZOOM,
    attribution: SATELLITE_ATTRIBUTION,
  } as any);
  // Insert the imagery BELOW the first symbol (label) layer so country /
  // city / place names stay readable on top of the satellite tiles.
  let beforeId: string | undefined;
  try {
    const layers = (map.getStyle()?.layers as any[]) || [];
    beforeId = layers.find((l) => l.type === 'symbol')?.id;
  } catch {}
  map.addLayer({
    id: SATELLITE_LAYER_ID,
    type: 'raster',
    source: SATELLITE_SOURCE_ID,
    layout: { visibility: 'none' },
    paint: { 'raster-opacity': 1 },
  } as any, beforeId);
}

// ── Label legibility over satellite ──
// Positron's labels are tuned for a light background (dark text), so they
// read terribly over dark imagery. In satellite mode we flip every symbol
// layer to white text + dark halo; in map mode we restore the original
// Positron styling captured on first toggle.
const LABEL_SNAPSHOT_KEY = '_nodeLabelSnapshot';

function snapshotLabels(map: any): Record<string, any> {
  if (map[LABEL_SNAPSHOT_KEY]) return map[LABEL_SNAPSHOT_KEY];
  const snap: Record<string, any> = {};
  try {
    const layers = (map.getStyle()?.layers as any[]) || [];
    for (const l of layers) {
      if (l.type !== 'symbol') continue;
      const get = (p: string) => { try { return map.getPaintProperty(l.id, p); } catch { return undefined; } };
      snap[l.id] = {
        textColor: get('text-color'),
        haloColor: get('text-halo-color'),
        haloWidth: get('text-halo-width'),
      };
    }
  } catch {}
  map[LABEL_SNAPSHOT_KEY] = snap;
  return snap;
}

export function applyLabelTheme(map: MlMap, satellite: boolean) {
  const m = map as any;
  const snap = snapshotLabels(m);
  for (const id of Object.keys(snap)) {
    if (!m.getLayer(id)) continue;
    try {
      if (satellite) {
        m.setPaintProperty(id, 'text-color', '#ffffff');
        m.setPaintProperty(id, 'text-halo-color', 'rgba(0, 0, 0, 0.78)');
        m.setPaintProperty(id, 'text-halo-width', 1.4);
      } else {
        const o = snap[id];
        m.setPaintProperty(id, 'text-color', o.textColor);
        m.setPaintProperty(id, 'text-halo-color', o.haloColor);
        m.setPaintProperty(id, 'text-halo-width', o.haloWidth);
      }
    } catch {}
  }
}

/** Toggle the satellite overlay and retune labels + space fog accordingly. */
export function setSatelliteVisible(map: MlMap, visible: boolean) {
  if (map.getLayer(SATELLITE_LAYER_ID)) {
    map.setLayoutProperty(SATELLITE_LAYER_ID, 'visibility', visible ? 'visible' : 'none');
  }
  applyLabelTheme(map, visible);
  // setFog exists at runtime in maplibre-gl v5 but isn't in the Map typings.
  try { (map as any).setFog(visible ? FOG_SATELLITE : FOG_MAP); } catch {}
}
