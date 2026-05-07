// components/workspace/tabs/modelmanager/objecttype/schema-resolution/usePropertyHealth.ts
//
// Phase A — visibility hook. Pure derivation over PropertyData,
// no fetch. The reconciler (lib/datasets/reconcilers/objectType.ts)
// already stamps `deprecated_at` + `deprecation_reason` onto every
// affected property row, and /api/model GET ships them via
// `select('*')`. Consumers that already hold the row just pass it
// in — keeps the hook dependency-free and side-effect-free.

import { useMemo } from 'react';
import type { PropertyData } from '../ObjectTypeView';

export type PropertyHealthStatus = 'healthy' | 'deprecated';

export interface PropertyHealth {
  status: PropertyHealthStatus;
  deprecatedAt: string | null;
  reason: string | null;
}

export function usePropertyHealth(property: PropertyData): PropertyHealth {
  return useMemo(() => {
    const ts = property.deprecated_at ?? null;
    return {
      status: ts ? 'deprecated' : 'healthy',
      deprecatedAt: ts,
      reason: property.deprecation_reason ?? null,
    };
  }, [property.deprecated_at, property.deprecation_reason]);
}

/** Lightweight relative-time formatter for break timestamps. */
export function formatRelativeTime(iso: string | null): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const diffMs = Date.now() - t;
  const sec = Math.round(diffMs / 1000);
  if (sec < 60) return 'just now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.round(hr / 24);
  if (d < 30) return `${d}d ago`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo}mo ago`;
  return `${Math.round(mo / 12)}y ago`;
}
