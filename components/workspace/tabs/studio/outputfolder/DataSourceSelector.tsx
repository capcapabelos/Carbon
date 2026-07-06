// components/workspace/tabs/studio/outputfolder/DataSourceSelector.tsx
/**
 * Data Source Selector — Dataset picker for training data.
 *
 * Picks from the Warehouse catalog.schema tree via WarehousePickerModal —
 * the same browser every other building block uses to address datasets,
 * instead of a bespoke flat `/api/datasets` list.
 */

'use client';

import React, { useState, useCallback, useMemo, CSSProperties } from 'react';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import WarehousePickerModal, { type WarehousePick } from '@/components/workspace/shared/WarehousePickerModal';

// ============================================================================
// TYPES
// ============================================================================

export interface SelectedDataSource {
  id: string;
  name: string;
  type: string;
  sourceType: 'dataset';
  count: number;
  meta?: Record<string, any>;
}

interface DataSourceSelectorProps {
  userId: string;
  selected: SelectedDataSource[];
  onSelectionChange: (sources: SelectedDataSource[]) => void;
  /** When true, only one dataset can be selected at a time (ML mode) */
  singleSelect?: boolean;
}

// ============================================================================
// WAREHOUSE PICK ADAPTERS
// ============================================================================

function pickToSource(p: WarehousePick): SelectedDataSource {
  return {
    id: p.datasetId,
    name: p.displayName,
    type: 'dataset',
    sourceType: 'dataset',
    count: p.rowCount ?? 0,
    meta: { columns: p.columnCount, catalog: p.catalog, schema: p.schema },
  };
}

function sourceToPick(s: SelectedDataSource): WarehousePick {
  const catalog = s.meta?.catalog || '';
  const schema = s.meta?.schema || '';
  const projectName = catalog && schema ? `${catalog}.${schema}` : '';
  return {
    datasetId: s.id,
    id: s.id,
    sourceId: s.id,
    name: s.name,
    displayName: s.name,
    type: 'dataset',
    catalog,
    schema,
    qualifiedName: projectName ? `${projectName}.${s.name}` : s.name,
    projectName,
    rowCount: s.count,
    columnCount: s.meta?.columns,
  };
}

// ============================================================================
// INLINE STYLES — mirrors modelmanager's SelectDataStep (.dsBrowseBtn /
// .adSelectedList*) so every Warehouse-picker entry point looks the same.
// ============================================================================

const S: Record<string, CSSProperties> = {
  browseBtn: {
    display: 'inline-flex', alignItems: 'center', gap: 8,
    padding: '10px 16px', borderRadius: 3,
    border: '1px solid var(--ws-border)',
    background: 'var(--ws-bg-elevated)', color: 'var(--ws-text)',
    fontSize: 13, fontWeight: 500, fontFamily: 'inherit', cursor: 'pointer',
  },
  selectedList: {
    border: '1px solid var(--ws-border)', borderRadius: 4,
    overflow: 'hidden', marginTop: 12,
  },
  selectedListHeader: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '8px 14px', fontSize: 11.5, fontWeight: 600,
    color: 'var(--ws-text-secondary)', background: 'var(--ws-bg-subtle)',
    borderBottom: '1px solid var(--ws-border-subtle)',
  },
  selectedListTotal: {
    fontWeight: 400, color: 'var(--ws-text-quaternary)',
  },
  item: {
    display: 'flex', alignItems: 'center', gap: 10,
    padding: '8px 14px',
    borderBottom: '1px solid var(--ws-border-subtle)',
  },
  itemIcon: {
    flexShrink: 0, display: 'flex', alignItems: 'center',
  },
  itemInfo: {
    flex: 1, display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0,
  },
  itemName: {
    fontSize: 12.5, fontWeight: 500, color: 'var(--ws-text)',
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const,
  },
  itemMeta: {
    fontSize: 10.5, color: 'var(--ws-text-quaternary)',
  },
  itemRemoveBtn: {
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    width: 22, height: 22, border: 'none', background: 'none', borderRadius: 3,
    color: 'var(--ws-text-quaternary)', cursor: 'pointer', flexShrink: 0,
  },
};

// ============================================================================
// COMPONENT
// ============================================================================

export default function DataSourceSelector({ selected, onSelectionChange, singleSelect }: DataSourceSelectorProps) {
  const [pickerOpen, setPickerOpen] = useState(false);

  const initialSelection = useMemo(() => selected.map(sourceToPick), [selected]);

  const remove = useCallback((id: string) => {
    onSelectionChange(selected.filter(s => s.id !== id));
  }, [selected, onSelectionChange]);

  const totalRows = selected.reduce((sum, s) => sum + s.count, 0);

  return (
    <>
      {/* Browse button — same entry point as the modelmanager Warehouse pickers */}
      <button style={S.browseBtn} onClick={() => setPickerOpen(true)}>
        {renderDatasetIcon(16)}
        {selected.length > 0 ? 'Add or remove datasets' : 'Select datasets from the Warehouse'}
      </button>

      {/* Selected list */}
      {selected.length > 0 && (
        <div style={S.selectedList}>
          <div style={S.selectedListHeader}>
            <span>{selected.length} dataset{selected.length !== 1 ? 's' : ''} selected</span>
            <span style={S.selectedListTotal}>{totalRows.toLocaleString()} rows total</span>
          </div>
          {selected.map(ds => {
            const fqn = ds.meta?.catalog && ds.meta?.schema ? `${ds.meta.catalog}.${ds.meta.schema}` : null;
            return (
              <div key={ds.id} style={S.item}>
                <div style={S.itemIcon}>{renderDatasetIcon(14)}</div>
                <div style={S.itemInfo}>
                  <span style={S.itemName}>{ds.name}</span>
                  <span style={S.itemMeta}>
                    {ds.count.toLocaleString()} rows{ds.meta?.columns ? ` · ${ds.meta.columns} columns` : ''}{fqn ? ` · ${fqn}` : ''}
                  </span>
                </div>
                <button style={S.itemRemoveBtn} onClick={() => remove(ds.id)} aria-label={`Remove ${ds.name}`}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Warehouse picker modal */}
      {pickerOpen && (
        <WarehousePickerModal
          mode={singleSelect ? 'single' : 'multi'}
          title="Select training data"
          confirmLabel="Add datasets"
          selectableTypes={['dataset']}
          consumer="ml"
          initialSelection={initialSelection}
          onConfirm={(picks) => { onSelectionChange(picks.map(pickToSource)); setPickerOpen(false); }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </>
  );
}
