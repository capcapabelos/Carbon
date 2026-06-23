// components/workspace/tabs/map/mapPersistence.ts
// ═══════════════════════════════════════════════════════════════════
// Client bridge to /api/map/layers. Maps persisted rows ⇄ in-memory
// MapLayer, and re-hydrates `selected` layers' objects (by id) on load so
// the plotting path (useMapData) sees them exactly as it would after an
// in-session "Add selected". `all` layers carry no objects — useMapData
// streams them live from the type.
//
// Everything is scoped to a SAVED map artifact (`mapFileId`). The unsaved
// scratch canvas never calls these — it lives entirely in memory until the user
// saves it, at which point GlobeView adopts the canvas into the new artifact.
// ═══════════════════════════════════════════════════════════════════
import type { MapLayer, LayerObject } from './layers';

function rowToLayer(row: any): MapLayer {
  return {
    id: row.object_type_id,
    objectTypeId: row.object_type_id,
    name: row.type_name || 'Untitled',
    color: row.type_color || '#2d72d2',
    icon: row.type_icon || 'cube',
    visible: row.visible !== false,
    all: row.all_objects !== false,
    count: row.object_count || 0,
    objects: [],
  };
}

function layerToPayload(layer: MapLayer) {
  return {
    objectTypeId: layer.objectTypeId,
    allObjects: layer.all,
    objectIds: layer.all ? [] : layer.objects.map((o) => o.id),
    visible: layer.visible,
    typeName: layer.name,
    typeColor: layer.color,
    typeIcon: layer.icon,
    objectCount: layer.count,
  };
}

export async function fetchLayers(mapFileId: string): Promise<MapLayer[]> {
  let rows: any[] = [];
  try {
    const res = await fetch(`/api/map/layers?mapFileId=${encodeURIComponent(mapFileId)}`);
    if (!res.ok) return [];
    rows = (await res.json()).layers || [];
  } catch {
    return [];
  }

  const layers = rows.map(rowToLayer);

  // Re-hydrate the explicit picks of `selected` layers in one round trip each.
  await Promise.all(
    rows.map(async (row, i) => {
      if (row.all_objects !== false) return;
      const ids: string[] = Array.isArray(row.object_ids) ? row.object_ids : [];
      if (ids.length === 0) return;
      try {
        const r = await fetch(`/api/model/objects?ids=${encodeURIComponent(ids.join(','))}`);
        if (!r.ok) return;
        const d = await r.json();
        layers[i].objects = (d.objects || []).map((o: any): LayerObject => ({
          id: o.id,
          name: o.name,
          primary_key: o.primary_key,
          properties: o.properties || {},
        }));
      } catch {}
    }),
  );

  return layers;
}

export async function saveLayer(mapFileId: string, layer: MapLayer): Promise<void> {
  try {
    await fetch('/api/map/layers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mapFileId, ...layerToPayload(layer) }),
    });
  } catch {}
}

export async function deleteLayer(mapFileId: string, objectTypeId: string): Promise<void> {
  try {
    await fetch(
      `/api/map/layers?mapFileId=${encodeURIComponent(mapFileId)}&objectTypeId=${encodeURIComponent(objectTypeId)}`,
      { method: 'DELETE' },
    );
  } catch {}
}
