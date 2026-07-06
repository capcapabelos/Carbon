'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { BrowsedItem } from '@/components/workspace/tabs/modelmanager/FileBrowserModal';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { normalizeDbType } from '@/lib/types/base-types';
import type { MLPurpose } from './mlPurposes';
import { PopoverMenu } from './wizardPopover';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// Column shape — name + raw db type (normalized only at render time)
// ─────────────────────────────────────────────────────────────────────
export interface ColumnInfo {
  name: string;
  type: string;
}

// ─────────────────────────────────────────────────────────────────────
// Allowed base types per field-role.
//
// Aligned with Vertex AI Tabular AutoML / SageMaker Autopilot / AutoGluon.
// Each set lists canonical names from lib/types/base-types BASE_TYPES;
// columns whose normalised type isn't in the set are surfaced disabled
// in the dropdown with a "type not supported" tooltip.
// ─────────────────────────────────────────────────────────────────────
const NUMERIC_TYPES      = ['Byte', 'Short', 'Integer', 'Long', 'Float', 'Double', 'Decimal'];
const TEMPORAL_TYPES     = ['Date', 'Timestamp'];
const ID_TYPES           = ['String', 'Byte', 'Short', 'Integer', 'Long']; // no Boolean (only 2 groups), no Float (fractional IDs), no Date
const CATEGORICAL_TYPES  = ['String', 'Boolean', 'Byte', 'Short', 'Integer', 'Long']; // classification target
const FEATURE_TYPES      = ['String', 'Byte', 'Short', 'Integer', 'Long', 'Float', 'Double', 'Decimal', 'Boolean', 'Date', 'Timestamp']; // any primitive trainable as feature; excludes Map/Array/Struct/Binary

const TYPE_NOT_SUPPORTED_MSG = 'Column may not be selected because the column type is not supported.';
const ROLE_CONFLICT_MSG       = 'Column already used by another role.';

// ── Generic column mapping (superset across purposes) ──
export interface ColumnMapping {
  targetCol: string | null;
  timestampCol: string | null;       // forecast
  itemIdCol: string | null;          // forecast
  knownCovariates: string[];         // forecast
  excludedFromTraining: string[];    // regression (+ classification)
  columnSelectionMode: 'include' | 'exclude';
  columnSelection: string[];
}

export const DEFAULT_COLUMN_MAPPING: ColumnMapping = {
  targetCol: null,
  timestampCol: null,
  itemIdCol: null,
  knownCovariates: [],
  excludedFromTraining: [],
  columnSelectionMode: 'include',
  columnSelection: [],
};

interface Props {
  dataset: BrowsedItem | null;
  purpose: MLPurpose;
  expanded: boolean;
  onToggleExpanded: () => void;
  onChooseDataset: () => void;
  onChangeDataset: () => void;
  mapping: ColumnMapping;
  onMappingChange: (next: ColumnMapping) => void;
}

// ─────────────────────────────────────────────────────────────────────
// Tiny helpers
// ─────────────────────────────────────────────────────────────────────

function Chevron({ up }: { up: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ transform: up ? 'rotate(180deg)' : undefined, transition: 'transform .15s ease', color: 'var(--ws-text-tertiary)' }}>
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function ChevronDown({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--ws-text-tertiary)' }}>
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function TypeLabel({ rawType }: { rawType: string }) {
  return <span className={s.colTypeLabel}>{normalizeDbType(rawType || '')}</span>;
}

function TickIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--ws-accent-primary)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Single-select column dropdown
// ─────────────────────────────────────────────────────────────────────

function ColumnSelect({
  value, placeholder, options, onChange, disabledOptions, allowedTypes,
}: {
  value: string | null;
  placeholder?: string;
  options: ColumnInfo[];
  onChange: (v: string | null) => void;
  disabledOptions?: string[];
  /** Canonical base-type whitelist; columns outside it render disabled. */
  allowedTypes?: string[];
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const disabledSet = new Set(disabledOptions || []);
  const allowedSet = allowedTypes ? new Set(allowedTypes) : null;
  const selectedCol = options.find(c => c.name === value) || null;

  return (
    <div className={s.selectWrap}>
      <button
        ref={triggerRef}
        type="button"
        className={s.selectTrigger}
        onClick={() => setOpen(o => !o)}
      >
        <span className={`${s.selectValue} ${!value ? s.selectPlaceholder : ''}`}>
          {value || placeholder || 'Select…'}
        </span>
        {selectedCol && <TypeLabel rawType={selectedCol.type} />}
        <ChevronDown />
      </button>

      <PopoverMenu open={open} onClose={() => setOpen(false)} triggerRef={triggerRef} className={s.selectMenu}>
        {options.length === 0 ? (
          <div className={s.selectOptionEmpty}>No columns available</div>
        ) : (
          options.map(opt => {
            const isActive = opt.name === value;
            const typeOk = !allowedSet || allowedSet.has(normalizeDbType(opt.type || ''));
            const roleConflict = disabledSet.has(opt.name);
            const isDisabled = !typeOk || roleConflict;
            const disabledTitle = !typeOk ? TYPE_NOT_SUPPORTED_MSG : roleConflict ? ROLE_CONFLICT_MSG : undefined;
            return (
              <button
                key={opt.name}
                type="button"
                title={isDisabled ? disabledTitle : undefined}
                className={[
                  s.selectOption,
                  isActive ? s.selectOptionActive : '',
                  isDisabled ? s.selectOptionDisabled : '',
                ].filter(Boolean).join(' ')}
                onClick={() => {
                  if (isDisabled) return;
                  onChange(opt.name);
                  setOpen(false);
                }}
              >
                <span className={s.selectOptionTickSlot}>{isActive && <TickIcon />}</span>
                <span className={s.selectOptionName}>{opt.name}</span>
                <TypeLabel rawType={opt.type} />
              </button>
            );
          })
        )}
      </PopoverMenu>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Multi-select column dropdown
// ─────────────────────────────────────────────────────────────────────

function ColumnMultiSelect({
  values, placeholder, options, onChange, disabledOptions, allowedTypes,
}: {
  values: string[];
  placeholder?: string;
  options: ColumnInfo[];
  onChange: (next: string[]) => void;
  disabledOptions?: string[];
  /** Canonical base-type whitelist; columns outside it render disabled. */
  allowedTypes?: string[];
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const disabledSet = new Set(disabledOptions || []);
  const allowedSet = allowedTypes ? new Set(allowedTypes) : null;
  const valueSet = new Set(values);

  const isOptDisabled = useCallback((col: ColumnInfo) => {
    const typeOk = !allowedSet || allowedSet.has(normalizeDbType(col.type || ''));
    return disabledSet.has(col.name) || !typeOk;
  }, [allowedSet, disabledSet]);

  const toggle = useCallback((col: ColumnInfo) => {
    if (isOptDisabled(col)) return;
    if (valueSet.has(col.name)) onChange(values.filter(v => v !== col.name));
    else onChange([...values, col.name]);
  }, [values, valueSet, isOptDisabled, onChange]);

  const MAX_PILLS = 3;
  const pillsToShow = values.slice(0, MAX_PILLS);
  const overflow = values.length - pillsToShow.length;

  return (
    <div className={s.selectWrap}>
      <button
        ref={triggerRef}
        type="button"
        className={s.selectTrigger}
        onClick={() => setOpen(o => !o)}
      >
        {values.length === 0 ? (
          <span className={`${s.selectValue} ${s.selectPlaceholder}`}>{placeholder || 'Select columns…'}</span>
        ) : (
          <span className={s.multiSelectPills}>
            {pillsToShow.map(v => <span key={v} className={s.multiSelectPill}>{v}</span>)}
            {overflow > 0 && <span className={s.multiSelectMoreCount}>+{overflow}</span>}
          </span>
        )}
        <ChevronDown />
      </button>

      <PopoverMenu open={open} onClose={() => setOpen(false)} triggerRef={triggerRef} className={s.selectMenu}>
        {options.length === 0 ? (
          <div className={s.selectOptionEmpty}>No columns available</div>
        ) : (
          options.map(opt => {
            const isActive = valueSet.has(opt.name);
            const typeOk = !allowedSet || allowedSet.has(normalizeDbType(opt.type || ''));
            const roleConflict = disabledSet.has(opt.name);
            const isDisabled = !typeOk || roleConflict;
            const disabledTitle = !typeOk ? TYPE_NOT_SUPPORTED_MSG : roleConflict ? ROLE_CONFLICT_MSG : undefined;
            return (
              <button
                key={opt.name}
                type="button"
                title={isDisabled ? disabledTitle : undefined}
                className={[
                  s.selectOption,
                  isDisabled ? s.selectOptionDisabled : '',
                ].filter(Boolean).join(' ')}
                onClick={() => toggle(opt)}
              >
                <span className={`${s.selectOptionCheckbox} ${isActive ? s.selectOptionCheckboxActive : ''}`}>
                  {isActive && (
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-on-accent)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  )}
                </span>
                <span className={s.selectOptionName}>{opt.name}</span>
                <TypeLabel rawType={opt.type} />
              </button>
            );
          })
        )}
      </PopoverMenu>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Include / Exclude mode select
// ─────────────────────────────────────────────────────────────────────

function ModeSelect({ value, onChange }: { value: 'include' | 'exclude'; onChange: (v: 'include' | 'exclude') => void }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const label = value === 'include' ? 'Include' : 'Exclude';

  return (
    <div className={s.modeSelectWrap}>
      <button
        ref={triggerRef}
        type="button"
        className={s.selectTrigger}
        onClick={() => setOpen(o => !o)}
      >
        <span className={s.selectValue}>{label}</span>
        <ChevronDown />
      </button>

      <PopoverMenu open={open} onClose={() => setOpen(false)} triggerRef={triggerRef} className={s.selectMenu}>
        {(['include', 'exclude'] as const).map(m => (
          <button
            key={m}
            type="button"
            className={`${s.selectOption} ${m === value ? s.selectOptionActive : ''}`}
            onClick={() => { onChange(m); setOpen(false); }}
          >
            <span className={s.selectOptionTickSlot}>{m === value && <TickIcon />}</span>
            <span className={s.selectOptionName}>{m === 'include' ? 'Include' : 'Exclude'}</span>
          </button>
        ))}
      </PopoverMenu>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Field row helper
// ─────────────────────────────────────────────────────────────────────

function FieldRow({
  label, badge, optional, helper, children,
}: {
  label: string;
  badge?: string;
  optional?: boolean;
  helper?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={s.fieldRow}>
      <div className={s.fieldRowLabel}>
        <div className={s.fieldRowLabelLine}>
          <span className={s.fieldRowLabelText}>{label}</span>
          {badge && <span className={s.targetBadge}>{badge}</span>}
          {optional && <span className={s.fieldRowOptional}>(optional)</span>}
        </div>
        {helper && <p className={s.fieldRowHelper}>{helper}</p>}
      </div>
      <div className={s.fieldRowControl}>{children}</div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────────────

export default function TrainingDatasetCard({
  dataset, purpose, expanded, onToggleExpanded, onChooseDataset, onChangeDataset, mapping, onMappingChange,
}: Props) {
  const [columns, setColumns] = useState<ColumnInfo[]>([]);
  const [columnsLoading, setColumnsLoading] = useState(false);
  const [columnsError, setColumnsError] = useState<string | null>(null);

  // Fetch dataset schema when a dataset is selected.
  //
  // dataset.id is now the Warehouse `datasets.id` (the picker hands that
  // over directly), so the primary lookup addresses it straight — no more
  // resolving through a project_files row. Falls back to the legacy
  // `?fileId=` lookup for datasets picked before this migration, whose
  // saved snapshot still carries a project_files id.
  useEffect(() => {
    if (!dataset) {
      setColumns([]);
      setColumnsError(null);
      return;
    }
    const ac = new AbortController();
    setColumnsLoading(true);
    setColumnsError(null);

    (async () => {
      try {
        let r1 = await fetch(`/api/datasets?datasetId=${encodeURIComponent(dataset.id)}`, { signal: ac.signal });
        if (!r1.ok) r1 = await fetch(`/api/datasets?fileId=${encodeURIComponent(dataset.id)}`, { signal: ac.signal });
        if (!r1.ok) throw new Error(`lookup failed (${r1.status})`);
        const d1 = await r1.json();
        const datasetId: string | undefined = d1?.dataset?.id;
        const baseSchema: any[] = Array.isArray(d1?.dataset?.schema) ? d1.dataset.schema : [];

        let cols: ColumnInfo[] = baseSchema
          .map(c => ({ name: c?.name, type: c?.type || '' }))
          .filter((c): c is ColumnInfo => typeof c.name === 'string');

        if (datasetId) {
          try {
            const r2 = await fetch(`/api/datasets/${datasetId}/effective-schema`, { signal: ac.signal });
            if (r2.ok) {
              const d2 = await r2.json();
              const eff: any[] = Array.isArray(d2?.schema) ? d2.schema : [];
              const effCols = eff
                .map(c => ({ name: c?.name, type: c?.type || '' }))
                .filter((c): c is ColumnInfo => typeof c.name === 'string');
              if (effCols.length > 0) cols = effCols;
            }
          } catch {
            // effective-schema is best-effort; raw schema already loaded.
          }
        }

        if (!ac.signal.aborted) {
          setColumns(cols);
          if (cols.length === 0) setColumnsError('No columns found in this dataset.');
        }
      } catch (err: any) {
        if (!ac.signal.aborted) {
          setColumns([]);
          setColumnsError(err?.message || 'Failed to load columns');
        }
      } finally {
        if (!ac.signal.aborted) setColumnsLoading(false);
      }
    })();

    return () => ac.abort();
  }, [dataset]);

  const helperText = purpose === 'forecast'
    ? 'Input dataset with time series data used for training. The model will hold out the latest 20% of each time series as a validation window for evaluation.'
    : 'Input dataset for training. If no testing dataset is provided, 20% of this dataset will be held out as a test dataset for evaluation.';

  // dataset.projectName is the Warehouse `catalog.schema` coordinate for
  // picks made post-migration; `folderPath` is kept only for datasets
  // selected before the Warehouse picker existed.
  const datasetPath = dataset
    ? (() => {
        const meta = dataset.metadata as any;
        const folderPath = meta?.folderPath || meta?.folder_path;
        if (folderPath) return folderPath;
        return dataset.projectName || '';
      })()
    : '';

  // Columns already chosen for primary roles — disabled in other selects
  const usedCols = new Set([mapping.targetCol, mapping.timestampCol, mapping.itemIdCol].filter(Boolean) as string[]);

  return (
    <div className={s.collapsibleCard}>
      <button type="button" className={s.collapsibleHeader} onClick={onToggleExpanded}>
        <h4 className={s.collapsibleTitle}>Training dataset</h4>
        <span className={s.flexSpacer} />
        <Chevron up={expanded} />
      </button>
      {expanded && (
        <div className={s.collapsibleBody}>
          <p className={s.helpText}>{helperText}</p>

          {!dataset ? (
            <div className={s.datasetRow}>
              <span className={s.datasetEmpty}>No dataset selected.</span>
              <button type="button" className={s.chooseDatasetBtn} onClick={onChooseDataset}>
                {renderDatasetIcon(14)}
                Choose dataset
              </button>
            </div>
          ) : (
            <>
              {/* Selected dataset row */}
              <div className={s.selectedDatasetRow}>
                <span className={s.selectedDatasetIcon}>{renderDatasetIcon(18)}</span>
                <div className={s.selectedDatasetMeta}>
                  <span className={s.selectedDatasetName}>{dataset.displayName || dataset.name}</span>
                  <span className={s.selectedDatasetPath}>{datasetPath}</span>
                </div>
                <div className={s.selectedDatasetActions}>
                  <button type="button" className={s.actionLink} disabled title="Coming soon" style={{ opacity: 0.5, cursor: 'not-allowed' }}>Preview</button>
                  <button type="button" className={s.actionLink} onClick={onChangeDataset}>Change</button>
                </div>
              </div>

              {/* Column mapping — purpose-specific layout */}
              {(purpose === 'forecast' || purpose === 'regression' || purpose === 'classification') && (
                <div className={s.nestedCard}>
                  <div className={s.nestedCardHeader}>
                    <h4 className={s.nestedCardHeading}>Column mapping</h4>
                  </div>
                  <div className={s.nestedCardDivider} />
                  <div className={s.nestedCardBody}>

                    {/* Target — purpose decides allowed types */}
                    <FieldRow label="Target column" badge="Target">
                      <ColumnSelect
                        value={mapping.targetCol}
                        placeholder={columnsLoading ? 'Loading columns…' : (columnsError || 'Select a column')}
                        options={columns}
                        onChange={(v) => onMappingChange({ ...mapping, targetCol: v })}
                        allowedTypes={purpose === 'classification' ? CATEGORICAL_TYPES : NUMERIC_TYPES}
                      />
                    </FieldRow>

                    {/* ── FORECAST-only fields ── */}
                    {purpose === 'forecast' && (
                      <>
                        <FieldRow label="Timestamp column">
                          <ColumnSelect
                            value={mapping.timestampCol}
                            placeholder={columnsLoading ? 'Loading columns…' : (columnsError || 'Select a column')}
                            options={columns}
                            onChange={(v) => onMappingChange({ ...mapping, timestampCol: v })}
                            allowedTypes={TEMPORAL_TYPES}
                            disabledOptions={mapping.targetCol ? [mapping.targetCol] : []}
                          />
                        </FieldRow>

                        <FieldRow
                          label="Item ID column"
                          optional
                          helper="Use this to group rows representing different time series in one dataset. Example: product IDs for forecasting demand across different products."
                        >
                          <ColumnSelect
                            value={mapping.itemIdCol}
                            placeholder={columnsLoading ? 'Loading columns…' : (columnsError || 'Select a column')}
                            options={columns}
                            onChange={(v) => onMappingChange({ ...mapping, itemIdCol: v })}
                            allowedTypes={ID_TYPES}
                            disabledOptions={[mapping.targetCol, mapping.timestampCol].filter(Boolean) as string[]}
                          />
                        </FieldRow>

                        <FieldRow
                          label="Known covariates"
                          optional
                          helper="Names of the covariates that are known in advance for all time steps in the forecast horizon."
                        >
                          <ColumnMultiSelect
                            values={mapping.knownCovariates}
                            placeholder="Select columns…"
                            options={columns}
                            onChange={(next) => onMappingChange({ ...mapping, knownCovariates: next })}
                            allowedTypes={FEATURE_TYPES}
                            disabledOptions={Array.from(usedCols)}
                          />
                          <button
                            type="button"
                            className={s.selectAllBtn}
                            onClick={() => onMappingChange({
                              ...mapping,
                              knownCovariates: columns
                                .filter(c => FEATURE_TYPES.includes(normalizeDbType(c.type || '')))
                                .map(c => c.name)
                                .filter(n => !usedCols.has(n)),
                            })}
                          >
                            Select all
                          </button>
                        </FieldRow>
                      </>
                    )}

                    {/* ── REGRESSION + CLASSIFICATION field ── */}
                    {(purpose === 'regression' || purpose === 'classification') && (
                      <FieldRow
                        label="Columns excluded from training"
                        optional
                        helper="Columns to exclude from model training while keeping them available in the inference API. For example, identifiers or primary keys needed for batch inference."
                      >
                        <ColumnMultiSelect
                          values={mapping.excludedFromTraining}
                          placeholder="Select columns…"
                          options={columns}
                          onChange={(next) => onMappingChange({ ...mapping, excludedFromTraining: next })}
                          disabledOptions={mapping.targetCol ? [mapping.targetCol] : []}
                        />
                        <button
                          type="button"
                          className={s.selectAllBtn}
                          onClick={() => onMappingChange({
                            ...mapping,
                            excludedFromTraining: columns.map(c => c.name).filter(n => n !== mapping.targetCol),
                          })}
                        >
                          Select all
                        </button>
                      </FieldRow>
                    )}

                    {/* Column selection — any type, no restriction */}
                    <FieldRow label="Column selection" optional>
                      <ModeSelect
                        value={mapping.columnSelectionMode}
                        onChange={(v) => onMappingChange({ ...mapping, columnSelectionMode: v })}
                      />
                      <ColumnMultiSelect
                        values={mapping.columnSelection}
                        placeholder="Select columns…"
                        options={columns}
                        onChange={(next) => onMappingChange({ ...mapping, columnSelection: next })}
                      />
                      <button
                        type="button"
                        className={s.selectAllBtn}
                        onClick={() => onMappingChange({ ...mapping, columnSelection: columns.map(c => c.name) })}
                      >
                        Select all
                      </button>
                    </FieldRow>
                  </div>
                </div>
              )}

            </>
          )}
        </div>
      )}
    </div>
  );
}
