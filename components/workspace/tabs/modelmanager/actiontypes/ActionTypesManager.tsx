// ═══════════════════════════════════════════════════════════════════
// ActionTypesManager.tsx
// Fetches action types from /api/actiontypes, renders the list and
// owns the Create wizard. Transforms the wizard's ActionTypeConfig
// into the API's POST body.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import ActionTypesList from './ActionTypesList';
import CreateActionTypeWizard, { type ActionTypeConfig } from './CreateActionTypeWizard';
import ActionTypeDetailView from './detail/ActionTypeDetailView';
import type { ActionTypeRecord } from './types';

interface Props {
  userId: string;
  onCountChange?: (count: number) => void;
  onSelectActionType?: (at: ActionTypeRecord) => void;
  initialActionTypeId?: string | null;
}

// ============================================================================
// Wizard → API body transform
// ============================================================================

// Template version — bump when the template schema changes incompatibly so
// stored action_types can be migrated or flagged for re-authoring.
const CONNECTOR_TEMPLATE_VERSION = 1;

export function configToBody(config: ActionTypeConfig): Record<string, any> | { error: string } {
  const { step1, mapping, metadata, submission, saveLocation } = config;

  // Operation
  const operation =
    step1.kind === 'object'    ? step1.objectOperation :
    step1.kind === 'link'      ? step1.linkOperation   :
    step1.kind === 'connector' ? (step1.connectorSelection?.action.operation ?? null) :
    null;
  if (!operation) return { error: 'Missing operation' };

  // Variant-specific: target + config payload + extra top-level fields
  let targetObjectTypeId: string | null = null;
  let targetLinkTypeId:   string | null = null;
  let variantConfig: Record<string, any> = {};
  let extra: Record<string, any> = {};
  // Fase 8.5 / 8.7 — contract auto-derivado para kind=connector desde la
  // selección del ConnectorPicker. Se mantiene optional para kinds
  // que no lo necesitan (object/link heredan el default DB).
  let contract: 'reciprocal' | 'inbound' | 'outbound' | 'stepped' | 'governed' | undefined;

  if (step1.kind === 'object') {
    switch (step1.objectOperation) {
      case 'create':
        targetObjectTypeId = mapping.createObject.objectType?.id || null;
        variantConfig = { rows: mapping.createObject.rows };
        break;
      case 'modify':
      case 'modify_or_create':
        targetObjectTypeId = mapping.modifyObject.objectType?.id || null;
        variantConfig = {
          rows: mapping.modifyObject.rows,
          pkMode: mapping.modifyObject.pkMode,
        };
        break;
      case 'delete':
        targetObjectTypeId = step1.deleteObjectType?.id || null;
        variantConfig = {};
        break;
    }
    if (!targetObjectTypeId) return { error: 'Missing target object type' };
  } else if (step1.kind === 'link') {
    targetLinkTypeId = mapping.link.linkType?.id || null;
    if (!targetLinkTypeId) return { error: 'Missing backing link type' };
    if (!mapping.link.sourceObject) return { error: 'Missing source parameter' };
    if (!mapping.link.targetObject) return { error: 'Missing target parameter' };

    const lt = mapping.link.linkType!;
    const isBacking = lt.joinMethod === 'backing_object';
    const isAddOp =
      step1.linkOperation === 'add_link' ||
      step1.linkOperation === 'add_interface_link';

    // No `contract` override for link action types. The contract matrix
    // (reciprocal/inbound/outbound/stepped/governed) is connector-only
    // — it gates `validateActionType` + input/output mapping + ot-sync,
    // none of which apply to ontological link mutations. The wrapper
    // short-circuits for kind='link' BEFORE those phases, so whatever
    // contract the DB defaults to is functionally irrelevant here.

    variantConfig = {
      sourceObjectId: mapping.link.sourceObject.id,
      targetObjectId: mapping.link.targetObject.id,
      // Denormalized linkTypeId so the executor can dispatch even if
      // the record's `target_link_type_id` column is somehow stripped
      // (loader projection mismatch, version snapshot drift, etc.).
      // The DB CHECK constraint already guarantees the column is set
      // for kind='link' — this is a self-healing belt.
      linkTypeId: targetLinkTypeId,
      // Capture join method + the backing context so the executor can
      // dispatch the right runtime path without re-loading link_types.
      joinMethod: lt.joinMethod,
      ...(lt.joinMethod === 'fk' && lt.foreignKeyColumn
        ? { foreignKeyColumn: lt.foreignKeyColumn }
        : {}),
      ...(isBacking && lt.backing
        ? {
            backing: {
              objectTypeId: lt.backing.id,
              fkToSourceColumn: lt.backing.fkToSourceColumn,
              fkToTargetColumn: lt.backing.fkToTargetColumn,
              // Property rows persisted only for add_link — for
              // delete_link the runtime finds the backing instance by
              // (source, target) pair and removes it.
              rows: isAddOp ? (mapping.link.backing?.rows ?? []) : [],
            },
          }
        : {}),
    };

    // Enrich `metadata.link` with everything the detail view, list,
    // and downstream consumers need to render this action type
    // standalone — without extra round-trips to link_types / objects.
    // The version snapshot copies `config` and `submission` only, but
    // the top-level `metadata` is on `action_types` itself and is
    // sufficient for any renderer holding just the action_types row.
    extra = {
      metadata: {
        link: {
          linkTypeId:        lt.id,
          linkTypeName:      lt.displayName,
          linkTypeRawName:   lt.name,
          joinMethod:        lt.joinMethod,
          cardinality:       lt.cardinality,
          source: {
            typeId:        lt.sourceTypeId,
            typeName:      lt.sourceTypeName,
            typeIcon:      lt.sourceTypeIcon,
            typeColor:     lt.sourceTypeColor,
            objectId:      mapping.link.sourceObject.id,
            objectName:    mapping.link.sourceObject.name,
            primaryKey:    mapping.link.sourceObject.primaryKey || null,
          },
          target: {
            typeId:        lt.targetTypeId,
            typeName:      lt.targetTypeName,
            typeIcon:      lt.targetTypeIcon,
            typeColor:     lt.targetTypeColor,
            objectId:      mapping.link.targetObject.id,
            objectName:    mapping.link.targetObject.name,
            primaryKey:    mapping.link.targetObject.primaryKey || null,
          },
          ...(isBacking && lt.backing
            ? {
                backing: {
                  objectTypeId:     lt.backing.id,
                  objectTypeName:   lt.backing.name,
                  objectTypeIcon:   lt.backing.icon,
                  objectTypeColor:  lt.backing.color,
                  fkToSourceColumn: lt.backing.fkToSourceColumn,
                  fkToTargetColumn: lt.backing.fkToTargetColumn,
                  mappedRowCount:   isAddOp ? (mapping.link.backing?.rows.length ?? 0) : 0,
                },
              }
            : {}),
        },
      },
    };
  } else if (step1.kind === 'connector') {
    const sel = step1.connectorSelection;
    const conn = mapping.connector;
    if (!sel)          return { error: 'Missing connector selection' };
    if (!conn.service) return { error: 'Missing connector service' };

    // Fase 8.5/8.7 — contract prioritiza override del mapping editor;
    // si no hay override, usa el derivado inicial del ConnectorPicker.
    contract = conn.contract ?? sel.action.contract;
    const isGoverned = contract === 'governed';

    // Fase 8.7 — governed connectors no requieren OT ni mapping rows.
    // El wrapper es un sobre policy puro; los params vienen del node
    // instance en el canvas.
    if (!isGoverned && !conn.objectType) {
      return { error: 'Missing backing object type' };
    }

    targetObjectTypeId = isGoverned ? null : (conn.objectType?.id ?? null);

    // Fase 1 (handshake) — el contrato declarativo vive en
    // canvas.nodes[action-slot].data.handshake. Lo extraemos al config
    // top-level para que action_type_versions persista el snapshot
    // junto al resto del config y el executor pueda hidratarlo.
    const actionSlot = conn.canvas?.nodes.find(
      (n: any) => (n?.data as any)?.kind === 'action-slot',
    );
    const handshake = actionSlot ? (actionSlot.data as any)?.handshake ?? null : null;

    variantConfig = {
      service:         conn.service,
      resource:        conn.resource,
      operation:       conn.operation,
      sourceNodeName:  sel.sourceNodeName,
      // mapping.rows queda vacío en el nuevo paradigma — el handshake
      // es la única fuente de bindings. Mantenemos el field por
      // compatibilidad con detail/MappingPanel hasta que migre (Stage B).
      mapping:         { rows: [] },
      ...(handshake && !isGoverned ? { handshake } : {}),
      templateVersion: CONNECTOR_TEMPLATE_VERSION,
    };
    extra = {
      metadata: {
        connector: {
          appName:           sel.app.name,
          appDisplayName:    sel.app.displayName,
          actionDisplayName: sel.action.displayName,
        },
      },
    };
  }

  return {
    kind: step1.kind,
    operation,
    targetObjectTypeId,
    targetLinkTypeId,
    name: metadata.name,
    description: metadata.description || '',
    config: variantConfig,
    submission,
    projectId: saveLocation?.projectId || null,
    folderId:  saveLocation?.folderId || null,
    ...(contract !== undefined ? { contract } : {}),
    ...extra,
  };
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ActionTypesManager({ userId, onCountChange, onSelectActionType, initialActionTypeId }: Props) {
  const [actionTypes, setActionTypes] = useState<ActionTypeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showWizard, setShowWizard] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/actiontypes');
      if (!res.ok) return;
      const data = await res.json();
      const list: ActionTypeRecord[] = data.actionTypes || [];
      setActionTypes(list);
      onCountChange?.(list.length);
    } catch (err) {
      console.error('[ActionTypesManager] Load error:', err);
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => { load(); }, [load]);

  // Deep-link: when an initial id arrives (from Project / Files / intra-tab
  // clicks) auto-select it once the list is loaded. Track the last id we
  // consumed (rather than a boolean) so a subsequent deep-link to a
  // DIFFERENT action type within the same mount is re-consumed instead of
  // being silently ignored. Same id in a row stays a no-op → no loops.
  const lastConsumedDeepId = useRef<string | null>(null);
  useEffect(() => {
    if (!initialActionTypeId || actionTypes.length === 0) return;
    if (lastConsumedDeepId.current === initialActionTypeId) return;
    const at = actionTypes.find(a => a.id === initialActionTypeId);
    if (at) {
      lastConsumedDeepId.current = initialActionTypeId;
      if (onSelectActionType) onSelectActionType(at);
      else setSelectedId(at.id);
    }
  }, [actionTypes, initialActionTypeId, onSelectActionType]);

  const handleSelect = useCallback((id: string) => {
    const at = actionTypes.find(a => a.id === id);
    if (!at) return;
    if (onSelectActionType) onSelectActionType(at);
    else setSelectedId(id);
  }, [actionTypes, onSelectActionType]);

  const selected = useMemo(
    () => actionTypes.find(a => a.id === selectedId) || null,
    [actionTypes, selectedId],
  );

  const handleCreateComplete = useCallback(async (config: ActionTypeConfig) => {
    const body = configToBody(config);
    if ('error' in body) {
      setCreateError(body.error);
      console.error('[ActionTypesManager] Invalid config:', body.error);
      setShowWizard(false);
      return;
    }
    try {
      const res = await fetch('/api/actiontypes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        const msg = err?.error || `HTTP ${res.status}`;
        setCreateError(msg);
        console.error('[ActionTypesManager] Create failed:', msg);
        return;
      }
      setCreateError(null);
      await load();
    } catch (err: any) {
      const msg = err?.message || 'Unknown error';
      setCreateError(msg);
      console.error('[ActionTypesManager] Create error:', msg);
    } finally {
      setShowWizard(false);
    }
  }, [load]);

  if (selected && !onSelectActionType) {
    return (
      <ActionTypeDetailView
        actionType={selected}
        userId={userId}
        onBack={() => setSelectedId(null)}
      />
    );
  }

  return (
    <>
      <ActionTypesList
        actionTypes={actionTypes}
        loading={loading}
        onSelect={handleSelect}
        onNew={() => { setCreateError(null); setShowWizard(true); }}
      />
      {createError && (
        <div style={{
          position: 'fixed', bottom: 20, right: 20, zIndex: 3000,
          padding: '10px 14px', borderRadius: 6,
          background: '#CD4246', color: '#fff', fontSize: 13, fontWeight: 500,
          boxShadow: '0 4px 16px rgba(0,0,0,0.2)', maxWidth: 360,
        }}>
          Failed to create action type: {createError}
        </div>
      )}
      {showWizard && (
        <CreateActionTypeWizard
          userId={userId}
          onClose={() => setShowWizard(false)}
          onComplete={handleCreateComplete}
        />
      )}
    </>
  );
}
