// ═══════════════════════════════════════════════════════════════════
// ConnectorMapping.tsx — Step 2 (connector variant)
//
// Después del Stage A de deprecación: el componente es un wrapper fino
// del MappingCanvas. La superficie real de step 2 vive en el canvas
// (ot-slot + action-slot + ContractDefinitionPanel al clicar action-slot).
//
// Responsabilidades que se mantienen aquí:
//   1. Resolver el contrato canónico (auto-derive desde la operation,
//      o respetar el override persistido en value.contract).
//   2. Construir/normalizar el shape del canvas (seed inicial, refresh
//      cuando cambia la action_id, persistencia bidireccional).
//   3. Sincronizar value.objectType ↔ ot-slot.selectedOt.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useMemo } from 'react';

import type { ConnectorSelection } from '../ConnectorPicker';
import type { ConnectorMappingValue } from '../templates/types';
import {
  deriveContractFromOperation,
} from '@/lib/executors/actiontype/contract';
import type { Contract } from '@/lib/executors/actiontype/types';

import MappingCanvas from '../mapping-canvas/MappingCanvas';
import type {
  MappingCanvasValue,
  MappingNode,
  MappingEdge,
} from '../mapping-canvas/types';

// ============================================================================
// PROPS
// ============================================================================

interface Props {
  connectorSelection: ConnectorSelection;
  value: ConnectorMappingValue;
  onChange: (v: ConnectorMappingValue) => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ConnectorMapping({
  connectorSelection, value, onChange,
}: Props) {
  const { app, action } = connectorSelection;
  const service = app.name;
  const resource = action.resource ?? '';
  const operation = action.operation ?? '';

  // ── Contract resolution ────────────────────────────────────────────
  // Precedencia: value.contract (persistido) > action.contract (default
  // derivado en ConnectorPicker via resolveInitialContract) > heurística
  // pura por nombre de operation.
  const contract: Contract = useMemo(
    () => value.contract
       ?? action.contract
       ?? deriveContractFromOperation(operation),
    [value.contract, action.contract, operation],
  );

  // ── Canvas seed ─────────────────────────────────────────────────────
  // Construye el shape inicial cuando no hay canvas persistido, o
  // normaliza/refresca el persistido cuando la identidad de la action
  // cambia (service/resource/operation distintos).
  const canvasValue: MappingCanvasValue = useMemo(() => {
    const buildOtSlot = (ot: ConnectorMappingValue['objectType']): MappingNode => ({
      id:       'ot-slot:root',
      type:     'ot-slot',
      position: { x: 120, y: 200 },
      data: {
        kind:        'ot-slot',
        selectedOt:  ot ?? null,
        label:       ot?.name ?? 'Object Type',
        description: 'Pick an Object Type from your workspace',
        nodeName:    'actiontype.objecttype-slot',
        parameters:  { icon: ot?.icon ?? 'cube', color: ot?.color ?? '#8b949e' },
        inputs:      [{ type: 'main', index: 0 }],
        outputs:     [{ type: 'main', index: 0 }],
        render:      { type: 'default', options: {} },
        validationState: 'idle',
      } as any,
    });

    const buildActionSlot = (): MappingNode => ({
      id:       'action-slot:root',
      type:     'action-slot',
      position: { x: 560, y: 200 },
      data: {
        kind:               'action-slot',
        service,
        serviceDisplayName: app.displayName,
        resource,
        operation,
        actionDisplayName:  action.displayName,
        label:              action.displayName,
        description:        `${app.displayName} · ${resource}:${operation}`,
        nodeName:           service,
        parameters:         {},
        inputs:             [{ type: 'main', index: 0 }],
        outputs:            [{ type: 'main', index: 0 }],
        render:             { type: 'default', options: {} },
        validationState:    'idle',
      } as any,
    });

    // Backfill: legacy ot-slot persistido sin los fields del renderer.
    const normalise = (node: any): MappingNode => {
      if (node?.data?.kind === 'ot-slot' && !node.data.nodeName) {
        const ot = node.data.selectedOt ?? null;
        return {
          ...node,
          data: {
            ...node.data,
            label:       ot?.name ?? node.data.label ?? 'Object Type',
            description: node.data.description ?? 'Pick an Object Type from your workspace',
            nodeName:    'actiontype.objecttype-slot',
            parameters:  { icon: ot?.icon ?? 'cube', color: ot?.color ?? '#8b949e' },
            inputs:      node.data.inputs  ?? [{ type: 'main', index: 0 }],
            outputs:     node.data.outputs ?? [{ type: 'main', index: 0 }],
            render:      node.data.render  ?? { type: 'default', options: {} },
            validationState: node.data.validationState ?? 'idle',
          },
        };
      }
      return node as MappingNode;
    };

    if (value.canvas && value.canvas.nodes.length > 0) {
      const persisted = value.canvas.nodes.map(normalise);
      // Action-slot identity check: si el persistido apunta a otra
      // action (service/resource/operation), lo reconstruimos con la
      // identidad actual. El ot-slot se preserva porque la elección
      // del OT trasciende navegaciones entre acciones.
      const refreshed = persisted.flatMap((n) => {
        const kind = (n.data as any)?.kind;
        if (kind !== 'action-slot') return [n];
        const d = n.data as any;
        const matches = d?.service === service
          && d?.resource === resource
          && d?.operation === operation;
        return matches ? [n] : [buildActionSlot()];
      });
      const hasActionSlot = refreshed.some(
        (n) => (n.data as any)?.kind === 'action-slot',
      );
      const nodes = hasActionSlot ? refreshed : [...refreshed, buildActionSlot()];
      return {
        service, resource, operation,
        nodes,
        edges: value.canvas.edges as unknown as MappingEdge[],
      };
    }
    return {
      service, resource, operation,
      nodes: [buildOtSlot(value.objectType), buildActionSlot()],
      edges: [],
    };
  }, [value.canvas, value.objectType, service, resource, operation, app.displayName, action.displayName]);

  // ── Canvas → ConnectorMappingValue bridge ──────────────────────────
  // - Persiste el grafo bajo value.canvas (snapshot serializable).
  // - Mantiene value.objectType en sync extrayendo selectedOt del ot-slot
  //   (consumidores downstream del wizard siguen leyéndolo de ahí).
  const handleCanvasChange = useCallback((next: MappingCanvasValue) => {
    const otSlotNode = next.nodes.find(
      (n) => (n.data as any)?.kind === 'ot-slot',
    );
    const selectedOt = otSlotNode
      ? ((otSlotNode.data as any).selectedOt ?? null)
      : null;

    onChange({
      ...value,
      objectType: selectedOt,
      canvas: {
        nodes: next.nodes.map((n) => ({
          id:       n.id,
          type:     n.type,
          position: n.position,
          data:     n.data as unknown as Record<string, unknown>,
        })),
        edges: next.edges.map((e) => ({
          id:           e.id,
          source:       e.source,
          target:       e.target,
          sourceHandle: e.sourceHandle ?? null,
          targetHandle: e.targetHandle ?? null,
          data:         (e.data as unknown) as Record<string, unknown> | undefined,
        })),
      },
    });
  }, [value, onChange]);

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      height: '100%',
      minHeight: 0,
    }}>
      <div style={{
        flex: 1,
        minHeight: 0,
        border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
        borderRadius: 8,
        overflow: 'hidden',
        background: 'var(--ws-bg-elevated, #ffffff)',
      }}>
        <MappingCanvas
          service={service}
          resource={resource}
          operation={operation}
          serviceDisplayName={app.displayName}
          actionDisplayName={action.displayName}
          actionDescription={action.description}
          contract={contract}
          // Stage A: deprecación del override de contract. El principio
          // "una action = un contract canónico" hace que la mayoría de
          // actions tengan supportedContracts = [defaultContract], i.e.
          // canChangeContract = false. La UI del override (drawer) ya
          // no existe — si en el futuro hace falta, vivirá en el
          // ContractDefinitionPanel del action-slot.
          canChangeContract={false}
          value={canvasValue}
          onChange={handleCanvasChange}
        />
      </div>
    </div>
  );
}
