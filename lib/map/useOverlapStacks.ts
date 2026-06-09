// lib/map/useOverlapStacks.ts
// ═══════════════════════════════════════════════════════════════════
// React binding for computeStacks: projects each item to screen space via
// the live map and regroups overlapping pins whenever the view SETTLES
// (moveend / zoomend / load) — never per frame. Returns id → stack (≥2).
//
// Generic over `{ id, lng, lat }`; the caller passes a stable getMap()
// closure (the map ref read at call time). Used by every DOM-pin surface
// so the overlap behaviour is computed identically everywhere.
// ═══════════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import type { Map as MaplibreMap } from 'maplibre-gl';
import { computeStacks, OVERLAP_PX } from './overlap';

// Only the slice of the map we touch — keeps callers (react-map-gl MapRef,
// useMap, …) structurally compatible without importing the full type.
export type OverlapMapRef = Pick<MaplibreMap, 'project' | 'on' | 'off'>;

export function useOverlapStacks<T extends { id: string; lng: number; lat: number }>(
  getMap: () => OverlapMapRef | null,
  items: T[],
  px: number = OVERLAP_PX,
): Map<string, T[]> {
  const [stacks, setStacks] = useState<Map<string, T[]>>(() => new Map());

  useEffect(() => {
    const ml = getMap();
    if (!ml) return;
    let raf = 0;
    const recompute = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        try {
          setStacks(computeStacks(items, (p) => {
            const r = ml.project([p.lng, p.lat]);
            return { x: r.x, y: r.y };
          }, px));
        } catch { /* map not ready — a later move/zoom/load recomputes */ }
      });
    };
    recompute();
    ml.on('moveend', recompute);
    ml.on('zoomend', recompute);
    ml.on('load', recompute);
    return () => {
      cancelAnimationFrame(raf);
      ml.off('moveend', recompute);
      ml.off('zoomend', recompute);
      ml.off('load', recompute);
    };
  }, [items, getMap, px]);

  return stacks;
}
