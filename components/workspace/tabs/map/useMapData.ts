// components/workspace/tabs/map/useMapData.ts
// ═══════════════════════════════════════════════════════════════════
// Resolves the Map app's layers into plottable points.
//
//   • `all` layers stream their objects from /api/model/objects (paginated
//     to CAP, cached per object type so toggling visibility never refetches).
//   • `selected` layers derive points straight from the objects the user
//     picked in the modal.
//
// Coordinates come from extractGeo — the same value-level SSOT the dataset
// sync and the object-type map use — so a point lands wherever its row's
// lat/lng (or combined coordinate column) says it does.
// ═══════════════════════════════════════════════════════════════════
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useUser } from '@clerk/nextjs';
import { resolveColor } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { extractGeo } from '@/lib/map/geo';
import type { MapLayer } from './layers';

export interface MapPoint {
  id: string;
  layerId: string;
  objectTypeId: string;
  name: string;
  lat: number;
  lng: number;
  color: string; // resolved hex
  icon: string;
  typeName: string;
  properties: Record<string, any>;
}

interface GeoObject {
  id: string;
  name: string;
  lat: number;
  lng: number;
  properties: Record<string, any>;
}

const PAGE = 200; // /api/model/objects clamps limit to 200
const CAP = 5000; // hard ceiling on points fetched per object type
// Hard ceiling on DOM <Marker> nodes rendered across ALL layers at once —
// thousands of absolutely-positioned filtered SVGs freeze pan/zoom. Above it
// we thin each layer proportionally (by stride, so the set stays spatially
// even) and surface the truncation instead of silently dropping points.
const RENDER_CAP = 12000;

async function fetchGeoObjects(objectTypeId: string, userId: string): Promise<GeoObject[]> {
  const out: GeoObject[] = [];
  let page = 1;
  while (out.length < CAP) {
    let data: any;
    try {
      const params = new URLSearchParams({ objectTypeId, userId, limit: String(PAGE), page: String(page) });
      const res = await fetch(`/api/model/objects?${params}`);
      if (!res.ok) break;
      data = await res.json();
    } catch {
      break;
    }
    const objs: any[] = data?.objects || [];
    for (const o of objs) {
      const g = extractGeo(o.properties || {});
      if (g) out.push({ id: o.id, name: o.name || o.primary_key, lat: g.lat, lng: g.lng, properties: o.properties || {} });
    }
    if (!data?.hasMore || objs.length === 0) break;
    page += 1;
  }
  return out;
}

export function useMapData(layers: MapLayer[]): { points: MapPoint[]; loading: boolean; total: number; truncated: boolean } {
  const { user } = useUser();
  const userId = user?.id || '';

  // Geo objects of every `all` layer, keyed by object type. Mutated in place;
  // `version` bumps to recompute `points` once a fetch lands.
  const cacheRef = useRef<Map<string, GeoObject[]>>(new Map());
  const inFlightRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState(0);

  useEffect(() => () => { mountedRef.current = false; }, []);

  // Stable signature of the `all` layers — visibility toggles don't change it,
  // so they never trigger a refetch.
  const allIds = useMemo(
    () => layers.filter((l) => l.all).map((l) => l.objectTypeId).sort().join(','),
    [layers],
  );

  useEffect(() => {
    const ids = allIds ? allIds.split(',') : [];
    const todo = ids.filter((id) => !cacheRef.current.has(id) && !inFlightRef.current.has(id));
    if (todo.length === 0) return;
    todo.forEach((id) => inFlightRef.current.add(id));
    setPending((p) => p + todo.length);
    (async () => {
      await Promise.all(
        todo.map(async (id) => {
          try {
            cacheRef.current.set(id, await fetchGeoObjects(id, userId));
          } catch {
            cacheRef.current.set(id, []);
          } finally {
            inFlightRef.current.delete(id);
          }
        }),
      );
      if (!mountedRef.current) return;
      setPending((p) => Math.max(0, p - todo.length));
      setVersion((v) => v + 1);
    })();
  }, [allIds, userId]);

  const { points, total } = useMemo<{ points: MapPoint[]; total: number }>(() => {
    const perLayer: MapPoint[][] = [];
    for (const layer of layers) {
      if (!layer.visible) continue;
      const color = resolveColor(layer.color || '#2d72d2');
      const arr: MapPoint[] = [];
      if (layer.all) {
        const geos = cacheRef.current.get(layer.objectTypeId);
        if (!geos) continue;
        for (const g of geos) {
          arr.push({ id: g.id, layerId: layer.id, objectTypeId: layer.objectTypeId, name: g.name, lat: g.lat, lng: g.lng, color, icon: layer.icon, typeName: layer.name, properties: g.properties });
        }
      } else {
        for (const o of layer.objects) {
          const g = extractGeo(o.properties || {});
          if (!g) continue;
          arr.push({ id: o.id, layerId: layer.id, objectTypeId: layer.objectTypeId, name: o.name || o.primary_key, lat: g.lat, lng: g.lng, color, icon: layer.icon, typeName: layer.name, properties: o.properties || {} });
        }
      }
      perLayer.push(arr);
    }
    const totalCount = perLayer.reduce((s, a) => s + a.length, 0);
    if (totalCount <= RENDER_CAP) return { points: perLayer.flat(), total: totalCount };
    // Over the cap: each layer keeps a proportional budget, sampled by a fixed
    // stride so no layer is dropped and the thinned set stays spatially even.
    const out: MapPoint[] = [];
    for (const arr of perLayer) {
      if (arr.length === 0) continue;
      const budget = Math.max(1, Math.floor(RENDER_CAP * (arr.length / totalCount)));
      if (arr.length <= budget) { for (const p of arr) out.push(p); continue; }
      const stride = arr.length / budget;
      for (let i = 0; i < budget; i++) out.push(arr[Math.floor(i * stride)]);
    }
    return { points: out, total: totalCount };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layers, version]);

  return { points, loading: pending > 0, total, truncated: total > points.length };
}
