// ═══════════════════════════════════════════════════════════════════
// InspectorPanel.tsx — Right panel: artifact / edge inspector
//
// Shell framework with a registry-style dispatch:
//   · ot-slot       → ObjectTypeSelector inline (pick the backing OT)
//   · ot-field      → (coming soon) OT column role + PK/Title affordances
//   · service-field → (coming soon) native type config
//   · transform     → (coming soon) kind-specific editor
//   · policy        → (coming soon) policy-specific config
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback } from 'react';
import s from './InspectorPanel.module.css';
import type {
  MappingNode,
  MappingEdge,
  OtSlotArtifactData,
} from '../types';
import ObjectTypeSelector from '../../ObjectTypeSelector';
import type { SelectedObjectType } from '../../mapping/types';

// ────────────────────────────────────────────────────────────────────
// Props
// ────────────────────────────────────────────────────────────────────

interface InspectorPanelProps {
  selectedNode: MappingNode | null;
  selectedEdge: MappingEdge | null;
  onUpdateNodeData?: (nodeId: string, data: Record<string, unknown>) => void;
}

// ────────────────────────────────────────────────────────────────────
// Component
// ────────────────────────────────────────────────────────────────────

export default function InspectorPanel({
  selectedNode,
  selectedEdge,
  onUpdateNodeData,
}: InspectorPanelProps) {
  if (!selectedNode && !selectedEdge) {
    return (
      <div className={s.inspector}>
        <div className={s.inspectorHeader}>
          <span className={s.inspectorTitle}>Inspector</span>
        </div>
        <div className={s.emptyState}>
          <div className={s.emptyIcon}>◎</div>
          <div className={s.emptyTitle}>Nothing selected</div>
          <div className={s.emptyText}>
            Select an artifact or edge on the canvas to configure it here.
          </div>
        </div>
      </div>
    );
  }

  if (selectedEdge) {
    return <EdgeInspector edge={selectedEdge} />;
  }

  if (selectedNode) {
    return (
      <NodeInspector
        node={selectedNode}
        onUpdateNodeData={onUpdateNodeData}
      />
    );
  }

  return null;
}

// ────────────────────────────────────────────────────────────────────
// Node inspector — dispatches to kind-specific panel
// ────────────────────────────────────────────────────────────────────

function NodeInspector({
  node,
  onUpdateNodeData,
}: {
  node: MappingNode;
  onUpdateNodeData?: (nodeId: string, data: Record<string, unknown>) => void;
}) {
  const { data } = node;

  return (
    <div className={s.inspector}>
      <div className={s.inspectorHeader}>
        <div className={s.headerStack}>
          <span className={s.inspectorTitle}>{data.label}</span>
          <span className={s.kindBadge} data-kind={data.kind}>
            {data.kind}
          </span>
        </div>
      </div>

      <section className={s.section}>
        <div className={s.sectionLabel}>Identity</div>
        <div className={s.kv}>
          <span className={s.kvKey}>Artifact ID</span>
          <code className={s.kvValue}>{node.id}</code>
        </div>
        <div className={s.kv}>
          <span className={s.kvKey}>Kind</span>
          <span className={s.kvValue}>{data.kind}</span>
        </div>
        {data.description && (
          <div className={s.kv}>
            <span className={s.kvKey}>Description</span>
            <span className={s.kvValue}>{data.description}</span>
          </div>
        )}
      </section>

      {/* Kind-specific panel */}
      {data.kind === 'ot-slot' ? (
        <OtSlotInspectorPanel
          node={node}
          data={data}
          onUpdateNodeData={onUpdateNodeData}
        />
      ) : (
        <section className={s.section}>
          <div className={s.sectionLabel}>Configuration</div>
          <div className={s.configPlaceholder}>
            Per-{data.kind} configuration panel coming soon.
            <br />
            <span className={s.configHint}>
              Each artifact kind registers its own inspector — this shell
              will delegate to it once implemented.
            </span>
          </div>
        </section>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// ot-slot inspector panel — inline ObjectTypeSelector
// ────────────────────────────────────────────────────────────────────

function OtSlotInspectorPanel({
  node,
  data,
  onUpdateNodeData,
}: {
  node: MappingNode;
  data: OtSlotArtifactData;
  onUpdateNodeData?: (nodeId: string, data: Record<string, unknown>) => void;
}) {
  const currentOt: SelectedObjectType | null = data.selectedOt
    ? {
        id: data.selectedOt.id,
        name: data.selectedOt.name,
        icon: data.selectedOt.icon,
        color: data.selectedOt.color,
        status: 'active',
        primaryKeyColumn: data.selectedOt.primaryKeyColumn,
      }
    : null;

  const handleChange = useCallback((ot: SelectedObjectType | null) => {
    if (!onUpdateNodeData) return;
    const nextSelected = ot
      ? {
          id: ot.id,
          name: ot.name,
          icon: ot.icon,
          color: ot.color,
          primaryKeyColumn: ot.primaryKeyColumn,
        }
      : null;
    // The node renders through N8nNodeRenderer, which reads `label` for
    // the title and `parameters.{icon,color}` for the node icon. Sync
    // both alongside the domain field `selectedOt`.
    const existingParams =
      (data as any).parameters && typeof (data as any).parameters === 'object'
        ? (data as any).parameters
        : {};
    onUpdateNodeData(node.id, {
      ...data,
      selectedOt: nextSelected,
      label: ot ? ot.name : 'Object Type',
      parameters: {
        ...existingParams,
        icon:  ot?.icon  ?? 'cube',
        color: ot?.color ?? '#8b949e',
      },
    });
  }, [node.id, data, onUpdateNodeData]);

  return (
    <section className={s.section}>
      <div className={s.sectionLabel}>Backing Object Type</div>
      <div className={s.sectionHelp}>
        The Object Type whose columns participate in this mapping.
        All OT fields on the canvas come from this OT.
      </div>
      <div style={{ marginTop: 8 }}>
        <ObjectTypeSelector value={currentOt} onChange={handleChange} />
      </div>
    </section>
  );
}

// ────────────────────────────────────────────────────────────────────
// Edge inspector
// ────────────────────────────────────────────────────────────────────

function EdgeInspector({ edge }: { edge: MappingEdge }) {
  const direction = edge.data?.direction ?? 'outbound';
  const transformNodeId = edge.data?.transformNodeId ?? null;
  const policyIds = edge.data?.policyIds ?? [];

  return (
    <div className={s.inspector}>
      <div className={s.inspectorHeader}>
        <div className={s.headerStack}>
          <span className={s.inspectorTitle}>Edge</span>
          <span className={s.kindBadge} data-kind="edge">
            {direction}
          </span>
        </div>
      </div>

      <section className={s.section}>
        <div className={s.sectionLabel}>Connection</div>
        <div className={s.kv}>
          <span className={s.kvKey}>Source</span>
          <code className={s.kvValue}>{edge.source}</code>
        </div>
        <div className={s.kv}>
          <span className={s.kvKey}>Target</span>
          <code className={s.kvValue}>{edge.target}</code>
        </div>
      </section>

      <section className={s.section}>
        <div className={s.sectionLabel}>Flow</div>
        <div className={s.kv}>
          <span className={s.kvKey}>Direction</span>
          <span className={s.kvValue}>{direction}</span>
        </div>
        <div className={s.kv}>
          <span className={s.kvKey}>Transform</span>
          <span className={s.kvValue}>
            {transformNodeId ?? '— none —'}
          </span>
        </div>
        <div className={s.kv}>
          <span className={s.kvKey}>Policies</span>
          <span className={s.kvValue}>
            {policyIds.length === 0 ? '— none —' : policyIds.join(', ')}
          </span>
        </div>
      </section>

      <section className={s.section}>
        <div className={s.sectionLabel}>Configuration</div>
        <div className={s.configPlaceholder}>
          Edge configuration panel coming soon: direction toggle,
          attach transform, attach policies, inline validation.
        </div>
      </section>
    </div>
  );
}
