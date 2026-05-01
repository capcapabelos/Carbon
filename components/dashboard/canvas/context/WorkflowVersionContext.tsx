// components/dashboard/canvas/context/WorkflowVersionContext.tsx
//
// Fase 9.1.4.1 — Context que provee `currentVersionNumber` por
// action_type a los nodos del workflow canvas. Foundation para la
// staleness detection del VersionBadge en N8nNodeRenderer.
//
// Patrón mirror de WorkflowValidationContext (mismo folder): el
// canvas wrappea con el provider, los renderers consumen vía hook.
// El currentVersionNumber NO se persiste en node.data (es estado
// ambiente del action_type aguas arriba, puede cambiar sin que el
// workflow cambie) — vive solo en runtime context.
//
// Bulk-fetch único al montar y cuando el set de unique action_type
// IDs en `nodes` cambia. Si el fetch falla → map vacío → renderers
// caen al fallback `tone='historic'` sin hacer claims sobre staleness.

'use client';

import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { Node } from 'reactflow';

// ============================================================================
// TYPES
// ============================================================================

/** action_type_id → current_version_number (number ≥ 1) */
type CurrentVersionMap = Record<string, number>;

const WorkflowVersionContext = createContext<CurrentVersionMap>({});

// ============================================================================
// HOOK
// ============================================================================

/**
 * Devuelve el current version number del action_type referenciado.
 * `null` si: (a) actionTypeId undefined/empty, (b) fetch aún en
 * vuelo, (c) fetch falló, (d) action_type sin current_version
 * (huérfano pre-backfill). Consumers tratan null como "unknown" —
 * no claim de staleness en ningún sentido.
 */
export function useCurrentActionTypeVersion(
  actionTypeId: string | undefined,
): number | null {
  const map = useContext(WorkflowVersionContext);
  if (!actionTypeId) return null;
  const value = map[actionTypeId];
  return typeof value === 'number' ? value : null;
}

// ============================================================================
// PROVIDER
// ============================================================================

interface ProviderProps {
  children: ReactNode;
  /** Lista de nodos del canvas — el provider extrae los unique
   *  actionTypeId de los action-type nodes y bulk-fetchea. */
  nodes: Node[];
}

export function WorkflowVersionProvider({ children, nodes }: ProviderProps) {
  // Extraer unique actionTypeIds de los action-type nodes. Stable
  // sort para que la dep del useEffect sea estable.
  const actionTypeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const n of nodes) {
      const data = (n.data ?? {}) as Record<string, any>;
      const nodeName = String(data.nodeName ?? '').toLowerCase();
      if (!nodeName.startsWith('actiontype.')) continue;
      const params = (data.parameters ?? data.params ?? {}) as Record<string, any>;
      const id = params.actionTypeId ?? params.__actionTypeId;
      if (typeof id === 'string' && id.length > 0) ids.add(id);
    }
    return Array.from(ids).sort();
  }, [nodes]);

  // Stable string key — evita re-fetch cuando el array referencia
  // cambia pero el contenido no.
  const idsKey = actionTypeIds.join(',');

  const [versionMap, setVersionMap] = useState<CurrentVersionMap>({});

  useEffect(() => {
    if (!idsKey) {
      setVersionMap({});
      return;
    }
    let cancelled = false;
    fetch(`/api/actiontypes?ids=${encodeURIComponent(idsKey)}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled || !data?.actionTypes) return;
        const next: CurrentVersionMap = {};
        for (const at of data.actionTypes as Array<{ id?: string; current_version_number?: unknown }>) {
          if (typeof at.id === 'string'
              && typeof at.current_version_number === 'number'
              && Number.isInteger(at.current_version_number)
              && at.current_version_number > 0) {
            next[at.id] = at.current_version_number;
          }
        }
        setVersionMap(next);
      })
      .catch(() => {
        // Silent fallback: renderers seguirán mostrando tone='historic'
        // (sin claim de staleness). Ningún error spurious para el user.
      });
    return () => { cancelled = true; };
  }, [idsKey]);

  return (
    <WorkflowVersionContext.Provider value={versionMap}>
      {children}
    </WorkflowVersionContext.Provider>
  );
}
