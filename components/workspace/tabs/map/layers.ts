// components/workspace/tabs/map/layers.ts
// ═══════════════════════════════════════════════════════════════════
// Map layer model — one layer per object type. Every object of the same
// object type accumulates into the same layer item; the panel never lists
// a type twice. Pure helpers so GlobeView owns the state and the
// globe-plotting phase can consume it unchanged.
// ═══════════════════════════════════════════════════════════════════
import type { AddToMapResult } from './AddToMapModal';

export type LayerObject = AddToMapResult['objects'][number];

export interface MapLayer {
  id: string; // === objectTypeId (one layer per type)
  objectTypeId: string;
  name: string;
  color: string;
  icon: string;
  visible: boolean;
  // `all` → the whole type is on the map and `count` is its full size.
  // Otherwise only the explicitly-picked `objects` are on the map.
  all: boolean;
  count: number;
  objects: LayerObject[];
}

// Objects the layer represents, for the "{n} objects" label.
export function layerSize(layer: MapLayer): number {
  return layer.all ? layer.count : layer.objects.length;
}

// Fold an "Add to map" result into the layer list: append a fresh layer for
// a new object type, or merge into the existing one for that type.
export function mergeLayer(layers: MapLayer[], result: AddToMapResult): MapLayer[] {
  const existing = layers.some((l) => l.objectTypeId === result.objectTypeId);
  if (!existing) return [...layers, layerFromResult(result)];
  return layers.map((l) => (l.objectTypeId === result.objectTypeId ? foldInto(l, result) : l));
}

function layerFromResult(result: AddToMapResult): MapLayer {
  return {
    id: result.objectTypeId,
    objectTypeId: result.objectTypeId,
    name: result.objectTypeName,
    color: result.objectTypeColor || '#2d72d2',
    icon: result.objectTypeIcon || 'cube',
    visible: true,
    all: result.addAll,
    count: result.objectCount,
    objects: result.addAll ? [] : dedupe(result.objects),
  };
}

function foldInto(layer: MapLayer, result: AddToMapResult): MapLayer {
  // "Add all" subsumes any prior selection for this type.
  if (result.addAll) return { ...layer, all: true, count: result.objectCount, objects: [] };
  // A prior "Add all" already covers everything — a subset is a no-op.
  if (layer.all) return layer;
  return { ...layer, objects: dedupe([...layer.objects, ...result.objects]) };
}

function dedupe(objects: LayerObject[]): LayerObject[] {
  const byId = new Map<string, LayerObject>();
  for (const o of objects) byId.set(o.id, o);
  return Array.from(byId.values());
}
