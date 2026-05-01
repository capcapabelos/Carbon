// ═══════════════════════════════════════════════════════════════════
// ArtifactConfigPopover.tsx — popover de configuración por kind
//
// Stage A de deprecación: el path `action-slot` se redirige al
// ContractDefinitionPanel desde el MappingCanvas (handleNodeClick).
// Aquí solo queda la configuración del `ot-slot` (selector de OT +
// participación de columnas) y el placeholder para kinds aún por
// construir (transform, policy).
//
// Convive con el ContractDefinitionPanel hasta que migremos el
// ot-slot a su propio panel forge dedicado.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import s from './ArtifactConfigPopover.module.css';
import type { MappingNode, OtSlotArtifactData } from '../types';
import ObjectTypeSelector from '../../ObjectTypeSelector';
import type { SelectedObjectType } from '../../mapping/types';
import { renderDataTypeIcon } from '../../../objecttype/IconColorPicker';
import { PkBadge, TitleBadge, RoleTooltip, formatTypeLabel } from '../../../objecttype/PropertyRoleBadges';

// ────────────────────────────────────────────────────────────────────
// Props
// ────────────────────────────────────────────────────────────────────

interface Props {
  node: MappingNode;
  onUpdateNodeData?: (nodeId: string, nextData: Record<string, unknown>) => void;
  onClose: () => void;
}

// ────────────────────────────────────────────────────────────────────
// Shell
// ────────────────────────────────────────────────────────────────────

export default function ArtifactConfigPopover({
  node, onUpdateNodeData, onClose,
}: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  const { data } = node;
  const kind = data.kind;

  const body = (
    <div
      className={s.backdrop}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className={s.popover} role="dialog" aria-label={`Configure ${data.label}`}>
        <div className={s.header}>
          <div className={s.headerTitle}>
            <span className={s.artifactLabel}>{data.label}</span>
            <span className={s.kindBadge} data-kind={kind}>{kind}</span>
          </div>
          <button
            type="button"
            className={s.closeBtn}
            onClick={onClose}
            aria-label="Close"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className={s.body}>
          <ConfigDispatch node={node} onUpdateNodeData={onUpdateNodeData} />
        </div>
      </div>
    </div>
  );

  return createPortal(body, document.body);
}

// ────────────────────────────────────────────────────────────────────
// Kind dispatcher — action-slot ya no se enruta aquí (redirigido a
// ContractDefinitionPanel desde MappingCanvas). Solo quedan ot-slot y
// placeholder.
// ────────────────────────────────────────────────────────────────────

function ConfigDispatch({
  node, onUpdateNodeData,
}: {
  node: MappingNode;
  onUpdateNodeData?: (nodeId: string, nextData: Record<string, unknown>) => void;
}) {
  const { data } = node;

  if (data.kind === 'ot-slot') {
    return (
      <OtSlotConfig
        node={node}
        data={data}
        onUpdateNodeData={onUpdateNodeData}
      />
    );
  }

  return (
    <div className={s.placeholder}>
      Per-{data.kind} configuration coming soon.
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// OT-SLOT MODAL
// ════════════════════════════════════════════════════════════════════

interface ObjectTypeProperty {
  columnName: string;
  displayName: string;
  dataType: string;
  isPrimaryKey: boolean;
  isTitle: boolean;
}

function OtSlotConfig({
  node, data, onUpdateNodeData,
}: {
  node: MappingNode;
  data: OtSlotArtifactData;
  onUpdateNodeData?: (nodeId: string, nextData: Record<string, unknown>) => void;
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

  const handleOtChange = useCallback((ot: SelectedObjectType | null) => {
    if (!onUpdateNodeData) return;
    const nextSelected = ot
      ? {
          id: ot.id, name: ot.name, icon: ot.icon, color: ot.color,
          primaryKeyColumn: ot.primaryKeyColumn,
        }
      : null;
    const existingParams =
      (data as any).parameters && typeof (data as any).parameters === 'object'
        ? (data as any).parameters : {};
    onUpdateNodeData(node.id, {
      ...data,
      selectedOt: nextSelected,
      label: ot ? ot.name : 'Object Type',
      parameters: {
        ...existingParams,
        icon:  ot?.icon  ?? 'cube',
        color: ot?.color ?? '#8b949e',
      },
      // Reset inclusions when OT changes — old columns may not exist.
      includedColumns: undefined,
    });
  }, [node.id, data, onUpdateNodeData]);

  // ── Columns loader ───────────────────────────────────────────────
  const [properties, setProperties] = useState<ObjectTypeProperty[]>([]);
  const [loading, setLoading]       = useState(false);

  useEffect(() => {
    if (!data.selectedOt) { setProperties([]); return; }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/model?objectTypeId=${data.selectedOt.id}`)
      .then(r => r.ok ? r.json() : null)
      .then(payload => {
        if (cancelled || !payload) return;
        const pkCol:    string | null = payload.objectType?.primary_key_column ?? null;
        const titleCol: string | null = payload.objectType?.title_column       ?? null;
        const props: ObjectTypeProperty[] = (payload.properties ?? []).map((p: any) => ({
          columnName:  p.column_name,
          displayName: p.display_name,
          dataType:    p.data_type ?? 'text',
          isPrimaryKey: pkCol    ? p.column_name === pkCol    : false,
          isTitle:      titleCol ? p.column_name === titleCol : false,
        }));
        setProperties(props);

        // Sync availableColumns into node data so consumers downstream
        // (ContractDefinitionPanel, future inspectors) tienen el
        // catálogo de columnas sin re-fetchear /api/model.
        if (onUpdateNodeData && props.length > 0) {
          const currentAvailable = data.availableColumns ?? [];
          const sameAvailable =
            currentAvailable.length === props.length &&
            currentAvailable.every((c, i) => c.columnName === props[i].columnName);
          const needsMaterialise = data.includedColumns === undefined;
          if (!sameAvailable || needsMaterialise) {
            onUpdateNodeData(node.id, {
              ...data,
              availableColumns: props,
              includedColumns: needsMaterialise
                ? props.map(p => p.columnName)
                : data.includedColumns,
            });
          }
        }
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.selectedOt?.id]);

  // ── Participation toggle ─────────────────────────────────────────
  // `undefined` in data means "all included by default". First toggle
  // materialises the array to an explicit list.
  const included = useMemo(() => {
    if (data.includedColumns) return new Set(data.includedColumns);
    return new Set(properties.map(p => p.columnName));
  }, [data.includedColumns, properties]);

  const toggleColumn = useCallback((columnName: string) => {
    if (!onUpdateNodeData) return;
    const currentSet = new Set(
      data.includedColumns ?? properties.map(p => p.columnName),
    );
    if (currentSet.has(columnName)) currentSet.delete(columnName);
    else                             currentSet.add(columnName);
    onUpdateNodeData(node.id, {
      ...data,
      includedColumns: Array.from(currentSet),
    });
  }, [node.id, data, onUpdateNodeData, properties]);

  const toggleAll = useCallback((on: boolean) => {
    if (!onUpdateNodeData) return;
    onUpdateNodeData(node.id, {
      ...data,
      includedColumns: on ? properties.map(p => p.columnName) : [],
    });
  }, [node.id, data, onUpdateNodeData, properties]);

  return (
    <>
      <section className={s.section}>
        <div className={s.sectionLabel}>Backing Object Type</div>
        <div className={s.sectionHelp}>
          The Object Type whose columns participate in this mapping.
        </div>
        <div style={{ marginTop: 12 }}>
          <ObjectTypeSelector value={currentOt} onChange={handleOtChange} />
        </div>
      </section>

      {data.selectedOt && (
        <section className={s.section}>
          <div className={s.sectionHead}>
            <div>
              <div className={s.sectionLabel}>Columns participating</div>
              <div className={s.sectionHelp}>
                Toggle which columns are exposed to the action. Excluded
                columns won&apos;t appear as sources on the service side.
              </div>
            </div>
            <div className={s.headActions}>
              <button
                type="button"
                className={s.miniBtn}
                onClick={() => toggleAll(true)}
              >All</button>
              <button
                type="button"
                className={s.miniBtn}
                onClick={() => toggleAll(false)}
              >None</button>
            </div>
          </div>

          {loading ? (
            <div className={s.loadingRow}>Loading columns…</div>
          ) : properties.length === 0 ? (
            <div className={s.emptyRow}>
              This Object Type has no columns yet.
            </div>
          ) : (
            <div className={s.columnList}>
              {properties.map(prop => {
                const on = included.has(prop.columnName);
                return (
                  <button
                    key={prop.columnName}
                    type="button"
                    className={`${s.columnRow} ${on ? s.columnRowOn : ''}`}
                    onClick={() => toggleColumn(prop.columnName)}
                  >
                    <span className={s.columnToggle} data-on={on} />
                    <RoleTooltip label={formatTypeLabel(prop.dataType)}>
                      <span className={s.columnTypeChip}>
                        {renderDataTypeIcon(prop.dataType, 13)}
                      </span>
                    </RoleTooltip>
                    <span className={s.columnInfo}>
                      <span className={s.columnName}>{prop.displayName}</span>
                    </span>
                    {prop.isPrimaryKey && <PkBadge />}
                    {prop.isTitle      && <TitleBadge />}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}
    </>
  );
}
