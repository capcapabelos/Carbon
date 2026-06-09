// components/workspace/shared/useObjectTypeStatus.ts
// ═══════════════════════════════════════════════════════════════════
// Shared object-type status resolver. Returns statusOf(id) backed by a
// single, module-cached /api/model fetch — so any surface that renders an
// object type by id (linked-type rails, pickers, previews, chips) can show
// its lifecycle status without prop-drilling the catalog or touching the API.
//
// Pair with <ObjectTypeStatusIcon status={statusOf(typeId)} /> — undefined
// (loading / unknown) resolves to Active, which renders nothing.
// ═══════════════════════════════════════════════════════════════════
'use client';

import { useState, useEffect, useCallback } from 'react';

let _cache: Map<string, string> | null = null;
let _inflight: Promise<Map<string, string>> | null = null;

function loadStatusMap(): Promise<Map<string, string>> {
  if (_cache) return Promise.resolve(_cache);
  if (_inflight) return _inflight;
  _inflight = fetch('/api/model')
    .then(r => (r.ok ? r.json() : { objectTypes: [] }))
    .then((j: any) => {
      const m = new Map<string, string>();
      for (const t of (j.objectTypes || [])) if (t?.id) m.set(t.id, t.status || 'active');
      _cache = m;
      _inflight = null;
      return m;
    })
    .catch(() => {
      _inflight = null;
      return new Map<string, string>();
    });
  return _inflight;
}

export function useObjectTypeStatus(): (id?: string | null) => string | undefined {
  const [map, setMap] = useState<Map<string, string>>(() => _cache || new Map());
  useEffect(() => {
    let active = true;
    loadStatusMap().then(m => { if (active) setMap(m); });
    return () => { active = false; };
  }, []);
  return useCallback((id?: string | null) => (id ? map.get(id) : undefined), [map]);
}
