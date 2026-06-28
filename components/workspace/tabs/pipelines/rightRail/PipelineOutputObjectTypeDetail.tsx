// components/workspace/tabs/pipelines/rightRail/PipelineOutputObjectTypeDetail.tsx
// Detail view for an object_type-kind pipeline output. Reads upstream
// columns and lays them out as properties of the new object type.
// The first column whose name is `id` (case-insensitive) is auto-
// assigned the Primary Key + Title role; the user can re-assign via
// the per-row "..." menu (placeholder for now).
//
// Granular property editing (rename, type override, exclude, mark
// secondary indexes) ships in follow-ups — this scaffold lays out
// the affordances Foundry surfaces, gated to viewable-only.

import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Crosshair, MoreHorizontal, ChevronRight, Search,
  Check, Plus, X, Settings,
  AlertCircle, AlertTriangle, FileText,
} from 'lucide-react';
import IconColorPicker, {
  renderIconByName,
} from '../../modelmanager/objecttype/IconColorPicker';
import { PK_GOLD, TITLE_BLUE } from '../../modelmanager/objecttype/PropertyRoleBadges';
import Tooltip from '@/components/ui/Tooltip';
import {
  useUpdateOutputData,
  useUpstreamSchema,
  type PipelineOutputSummary,
} from '../pipelineCanvasContext';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { BaseTypePicker } from './BaseTypePicker';
import { ColumnStatusBadge } from './ColumnStatusBadge';
import {
  validateColumn,
  validateAddedColumn,
  nextAddedColumnName,
  countMappedColumns,
} from './columnValidation';
import { detectPrimaryKeyIndex } from '@/lib/schema/detectPrimaryKey';
import { ConfigureWriteModePopover } from './ConfigureWriteModePopover';
import { writeModeLabel } from '@/lib/pipelines/writeMode';
import styles from './pipelineOutputObjectTypeDetail.module.css';

interface Props {
  output: PipelineOutputSummary;
  onBack: () => void;
}

/** Fallback icon + colour for object_type outputs the user hasn't
 *  customised. Matches the family hue PipelineOutputNode uses for
 *  the pending-state cube-add icon, so a brand-new output reads as
 *  amber by default and only changes once the user picks. */
export const OBJECT_TYPE_DEFAULT_ICON  = 'cube';
export const OBJECT_TYPE_DEFAULT_COLOR = '#E07B39';

interface ConfigSection {
  id: string;
  label: string;
  icon: React.ReactNode;
}

const SECTIONS: ConfigSection[] = [
  { id: 'writeMode', label: 'Configure write mode', icon: <FileText size={13} /> },
];

export function PipelineOutputObjectTypeDetail({ output, onBack }: Props) {
  // Read upstream schema from the canvas-wide cache (single source
  // of truth). No local fetch keeps the bottom-panel error collector
  // and this view perfectly in sync.
  const cachedSchema = useUpstreamSchema(output.sourceDatasetId);
  const columns = cachedSchema ?? [];
  const loading = cachedSchema === undefined;
  const error: string | null = null;

  const [allowEdits, setAllowEdits] = useState(false);
  const [query, setQuery] = useState('');
  // Write-mode config opens as a floating popover anchored to the
  // section row, not as an inline expanded body — mirrors the
  // dataset detail's pattern + Foundry parity.
  const [writeModeOpen, setWriteModeOpen] = useState(false);
  const writeModeBtnRef = useRef<HTMLButtonElement>(null);

  // Same persistence pattern as the dataset detail — overrides +
  // exclusions ride the canvas spec auto-save, so the panel keeps
  // zero parallel state and reloads restore the user's edits.
  const update = useUpdateOutputData(output.outputId);

  // Name + plural + icon + colour all persist via the same patcher.
  // No local mirror state — render straight off the summary so a
  // reload picks up whatever the autosave landed. Defaults kick in
  // for legacy outputs that don't carry the new fields yet.
  const name = output.name;
  const pluralName = output.pluralName ?? `${output.name}s`;
  const iconName = output.iconName ?? OBJECT_TYPE_DEFAULT_ICON;
  const iconColor = output.iconColor ?? OBJECT_TYPE_DEFAULT_COLOR;
  const typeOverrides = output.typeOverrides;
  const excludedColumns = useMemo(
    () => new Set(output.excludedColumns),
    [output.excludedColumns],
  );

  const setTypeOverride = (name: string, baseType: string) =>
    update({ typeOverrides: { ...typeOverrides, [name]: baseType } });

  const toggleExcluded = (name: string) => {
    const next = new Set(excludedColumns);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    update({ excludedColumns: Array.from(next) });
  };

  // Renamed properties persist by upstream key. Default display is
  // the snake_case → Title Case conversion of the upstream column
  // name; clearing the input drops the entry so the default returns.
  const columnNames = output.columnNames;
  const setColumnName = (raw: string, displayName: string) => {
    const trimmed = displayName.trim();
    const next = { ...columnNames };
    const defaultName = toDisplayName(raw);
    if (trimmed === '' || trimmed === defaultName) delete next[raw];
    else next[raw] = displayName;
    update({ columnNames: next });
  };

  // Added properties — same model as the dataset detail. X deletes
  // here (no excluded toggle) because the row was user-created.
  const addedColumns = output.addedColumns;
  const addNewProperty = () => {
    const name = nextAddedColumnName(
      columns.map((c) => c.name),
      addedColumns.map((a) => a.name),
    );
    update({ addedColumns: [...addedColumns, { name, type: 'String' }] });
  };
  const updateAddedColumn = (idx: number, patch: Partial<{ name: string; type: string }>) => {
    update({
      addedColumns: addedColumns.map((a, i) => (i === idx ? { ...a, ...patch } : a)),
    });
  };
  const removeAddedColumn = (idx: number) => {
    update({ addedColumns: addedColumns.filter((_, i) => i !== idx) });
  };

  // PK auto-assignment: delegate to the platform-wide heuristic so
  // the source-of-truth is `isPrimaryKey` from the sync layer (DB
  // adapters introspect `information_schema.key_column_usage`) with
  // a name-based fallback for legacy rows / cloud connectors without
  // introspection (`id`, `<x>_id`, `uuid`, etc.).
  const pkIndex = useMemo(() => detectPrimaryKeyIndex(columns), [columns]);

  // Dropped properties leave the list (same convention as the
  // dataset detail) — the `dropped` chip in the counter is the only
  // visible reminder; re-include flow lives in the future
  // "Use upstream schema" reset.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const visible = columns.filter((c) => !excludedColumns.has(c.name));
    if (!q) return visible;
    return visible.filter((c) => c.name.toLowerCase().includes(q));
  }, [columns, query, excludedColumns]);

  const droppedNames = useMemo(
    () => columns.filter((c) => excludedColumns.has(c.name)).map((c) => c.name),
    [columns, excludedColumns],
  );

  const upstreamCount = countMappedColumns(
    'object_type',
    columns,
    (c) => typeOverrides[c.name] ?? c.type,
    (c) => excludedColumns.has(c.name),
  );
  // Same accounting as the dataset detail — dropped leaves the
  // total, added joins it, blocking aggregates everything that
  // prevents deploy.
  const droppedCount = droppedNames.length;
  const mappedCount = upstreamCount.mapped;
  const totalCount = upstreamCount.total - droppedCount + addedColumns.length;
  const blocking = upstreamCount.blocking + addedColumns.length;

  return (
    <section className={styles.detail}>
      <header className={styles.topBar}>
        <button type="button" className={styles.backBtn} onClick={onBack}>
          <ArrowLeft size={14} />
          <span>Back to outputs</span>
        </button>
        <div className={styles.topBarActions}>
          <button type="button" className={styles.iconBtn} aria-label="Focus on canvas">
            <Crosshair size={14} />
          </button>
          <button type="button" className={styles.iconBtn} aria-label="More">
            <MoreHorizontal size={14} />
          </button>
        </div>
      </header>

      <div className={styles.body}>
        {/* ── Name + icon ───────────────────────────────────── */}
        {/* The IconColorPicker renders its own 36×36 trigger button +
         *  popover (icons + colour palette). Selections fire
         *  onChangeIcon / onChangeColor synchronously so the canvas
         *  spec auto-save persists them on the next tick — propagation
         *  to the artifact node + outputs/deploy panels + the
         *  materialiser is automatic from there.
         *  Name + plural are controlled inputs bound to the same
         *  patcher so a single canvas survives reloads + post-deploy
         *  reflects every UI choice. */}
        <div className={styles.formField}>
          <label className={styles.fieldLabel}>Name and icon</label>
          <div className={styles.nameRow}>
            <IconColorPicker
              icon={iconName}
              color={iconColor}
              onChangeIcon={(next) => update({ iconName: next })}
              onChangeColor={(next) => update({ iconColor: next })}
            />
            <input
              className={styles.input}
              value={name}
              onChange={(e) => update({ name: e.target.value })}
              spellCheck={false}
            />
          </div>
        </div>

        <div className={styles.formField}>
          <label className={styles.fieldLabel}>Plural name</label>
          <input
            className={styles.input}
            value={pluralName}
            onChange={(e) => update({ pluralName: e.target.value })}
            spellCheck={false}
          />
        </div>

        <div className={styles.formField}>
          <label className={styles.fieldLabel}>Object type ID</label>
          <input
            className={`${styles.input} ${styles.inputReadOnly}`}
            value={output.outputId}
            readOnly
            spellCheck={false}
          />
        </div>

        <div className={styles.formField}>
          <label className={styles.fieldLabel}>Edits</label>
          <label className={styles.toggleRow}>
            <input
              type="checkbox"
              className={styles.toggle}
              checked={allowEdits}
              onChange={(e) => setAllowEdits(e.target.checked)}
            />
            <span>Allow edits to objects of this type</span>
          </label>
        </div>

        {/* ── Status row ──────────────────────────────────── */}
        <div className={styles.statusBlock}>
          <div className={styles.statusRow}>
            {blocking > 0 ? (
              <>
                <AlertCircle size={13} className={styles.statusErr} />
                <span>
                  {mappedCount}/{totalCount} columns mapped · {blocking} blocking deploy
                </span>
              </>
            ) : (
              <>
                <Check size={13} className={styles.statusOk} />
                <span>{mappedCount}/{totalCount} columns mapped</span>
              </>
            )}
            {droppedCount > 0 && (
              <Tooltip
                content={`Columns that will be dropped: ${droppedNames.join(', ')}`}
                placement="top"
              >
                <span className={styles.droppedChip}>
                  <AlertTriangle size={11} />
                  <span>{droppedCount} dropped</span>
                </span>
              </Tooltip>
            )}
          </div>
          {blocking === 0 && droppedCount === 0 && (
            <span className={styles.statusWarn}>Failed to load deploy state</span>
          )}
        </div>

        {/* ── Config sections ─────────────────────────────── */}
        <div className={styles.sections}>
          {SECTIONS.map((s) => {
            if (s.id !== 'writeMode') return null;
            // Section label flips from "Configure write mode" to the
            // chosen mode's name once the user commits something
            // other than `default`. Mirrors the dataset detail —
            // action-oriented copy until configured, state-oriented
            // after.
            const isConfigured = output.writeMode !== 'default';
            const label = isConfigured
              ? writeModeLabel(output.writeMode)
              : 'Configure write mode';
            return (
              <div key={s.id} className={styles.section}>
                <button
                  ref={writeModeBtnRef}
                  type="button"
                  className={styles.sectionHeader}
                  onClick={() => setWriteModeOpen((v) => !v)}
                  aria-haspopup="dialog"
                  aria-expanded={writeModeOpen}
                >
                  <span className={styles.sectionIcon}>{s.icon}</span>
                  <span
                    className={`${styles.sectionLabel} ${isConfigured ? styles.sectionLabelConfigured : ''}`}
                  >
                    {label}
                  </span>
                  <ChevronRight size={13} />
                </button>
              </div>
            );
          })}
        </div>

        <ConfigureWriteModePopover
          open={writeModeOpen}
          anchorEl={writeModeBtnRef.current}
          initialMode={output.writeMode}
          initialPrimaryKeys={output.writeModePrimaryKeys}
          columns={columns}
          columnsLoading={loading}
          outputKind="object_type"
          onApply={(next) => update({
            writeMode: next.writeMode,
            writeModePrimaryKeys: next.writeModePrimaryKeys,
          })}
          onClose={() => setWriteModeOpen(false)}
        />

        {/* ── Properties toolbar ──────────────────────────── */}
        <div className={styles.propertiesToolbar}>
          <div className={styles.searchRow}>
            <Search size={13} className={styles.searchIcon} />
            <input
              type="text"
              className={styles.searchInput}
              placeholder="Search properties…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button type="button" className={styles.configureBtn}>
            <Settings size={13} />
            <span>Configure output</span>
          </button>
        </div>

        {/* ── Properties list ─────────────────────────────── */}
        <div className={styles.propertiesList}>
          {loading && <div className={styles.muted}>Loading properties…</div>}
          {error && <div className={styles.errorState}>{error}</div>}
          {!loading && !error && filtered.length === 0 && (
            <div className={styles.muted}>
              {columns.length === 0 ? 'No columns in upstream' : 'No matches'}
            </div>
          )}
          {!loading && !error && filtered.map((col) => {
            const effectiveType = typeOverrides[col.name] ?? col.type;
            const isExcluded = excludedColumns.has(col.name);
            const status = validateColumn('object_type', col, effectiveType, {
              excluded: isExcluded,
            });
            // PK can't be re-included or excluded by user; ontology
            // requires a primary key. For others, only non-unsupported
            // rows are toggleable (writer rejects unsupported regardless).
            const isPk = columns[pkIndex]?.name === col.name;
            const canToggleExclude = !isPk && status.kind !== 'unsupported';
            return (
              <div key={col.name} className={styles.propertyRow}>
                <BaseTypePicker
                  domain="ontology"
                  currentType={effectiveType}
                  onChange={(next) => setTypeOverride(col.name, next)}
                />
                <input
                  className={styles.propertyNameInput}
                  value={columnNames[col.name] ?? toDisplayName(col.name)}
                  onChange={(e) => setColumnName(col.name, e.target.value)}
                  spellCheck={false}
                />
                {isPk && (
                  <span className={styles.pkBadges}>
                    <Tooltip content="Primary key" placement="top">
                      <span className={styles.pkBadgeIcon}>
                        {renderIconByName('key', 13, PK_GOLD)}
                      </span>
                    </Tooltip>
                    <Tooltip content="Title property" placement="top">
                      <span className={styles.pkBadgeIcon}>
                        {renderIconByName('bookmark', 13, TITLE_BLUE)}
                      </span>
                    </Tooltip>
                  </span>
                )}
                <ColumnStatusBadge status={status} />
                {canToggleExclude && (
                  <button
                    type="button"
                    className={styles.propMenuBtn}
                    onClick={() => toggleExcluded(col.name)}
                    aria-label={isExcluded ? 'Re-include property' : 'Exclude property'}
                    title={isExcluded ? 'Re-include in ontology' : 'Exclude from ontology'}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            );
          })}
          {/* Added rows — X deletes (the row was user-created, not
              upstream). Filtered by the same search query. */}
          {!loading && !error && addedColumns.map((a, idx) => {
            if (query.trim() && !a.name.toLowerCase().includes(query.trim().toLowerCase())) {
              return null;
            }
            const status = validateAddedColumn(a.name, false);
            return (
              <div key={`added-${idx}`} className={styles.propertyRow}>
                <BaseTypePicker
                  domain="ontology"
                  currentType={a.type}
                  onChange={(next) => updateAddedColumn(idx, { type: next })}
                />
                <input
                  className={styles.propertyNameInput}
                  value={a.name}
                  onChange={(e) => updateAddedColumn(idx, { name: e.target.value })}
                  spellCheck={false}
                />
                <ColumnStatusBadge status={status} />
                <button
                  type="button"
                  className={styles.propMenuBtn}
                  onClick={() => removeAddedColumn(idx)}
                  aria-label="Delete added property"
                  title="Delete property"
                >
                  <X size={13} />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <footer className={styles.footer}>
        <button type="button" className={styles.addPropertyBtn} onClick={addNewProperty}>
          <Plus size={13} />
          <span>Add property</span>
        </button>
        <button type="button" className={styles.implementBtn}>
          <span>Implement interface</span>
        </button>
      </footer>
    </section>
  );
}

// Foundry-style display naming: snake_case → Title Case. Lets the
// user edit afterwards; we only set the initial value.
function toDisplayName(raw: string): string {
  return raw
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}
