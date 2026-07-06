// components/workspace/tabs/pipelines/rightRail/PipelineOutputDatasetDetail.tsx
// Detail view for a dataset-kind pipeline output. Lists the upstream
// dataset's columns + a single "Configure write mode" config section.
// Mounted from PipelineOutputsPanel when `selectedOutputId` matches
// a dataset output.

import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Crosshair, MoreHorizontal, Search, ChevronRight,
  Check, X, GripVertical, Plus, Trash2, AlertCircle, AlertTriangle,
} from 'lucide-react';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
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
import { ConfigureExpectationsPopover } from './ConfigureExpectationsPopover';
import { SelectLocationPopover } from './SelectLocationPopover';
import { writeModeLabel } from '@/lib/pipelines/writeMode';
import { summarizeExpectation } from '@/lib/pipelines/dataExpectations';
import styles from './pipelineOutputDatasetDetail.module.css';

interface Props {
  output: PipelineOutputSummary;
  onBack: () => void;
}

export function PipelineOutputDatasetDetail({ output, onBack }: Props) {
  // Single source of truth — the canvas-wide upstream schema cache.
  // `undefined` while the batch fetch is in flight; `[]` means the
  // upstream resolved to an empty schema (rare). No local fetch
  // here so we don't race the bottom-panel error collector + node
  // border, both of which read from the same Map.
  const cachedSchema = useUpstreamSchema(output.sourceDatasetId);
  const columns = cachedSchema ?? [];
  const loading = cachedSchema === undefined;
  const error: string | null = null;

  const [query, setQuery] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);
  // Each config-section row drives its own floating popover instead
  // of unfurling an inline body. The ref + open flag are paired so
  // the popover can anchor against the actual row the user clicked.
  const [writeModeOpen, setWriteModeOpen] = useState(false);
  const writeModeBtnRef = useRef<HTMLButtonElement>(null);
  const [expectationsOpen, setExpectationsOpen] = useState(false);
  const expectationsBtnRef = useRef<HTMLButtonElement>(null);
  const [locationOpen, setLocationOpen] = useState(false);
  const locationBtnRef = useRef<HTMLButtonElement>(null);

  // Persistence — read overrides + exclusions straight from the
  // canvas node via context, write through the same channel. The
  // canvas's debounced spec auto-save persists everything; the
  // detail view holds zero parallel state, which means switching
  // panels and coming back surfaces the same edits the user just
  // made and a page reload restores them too.
  const update = useUpdateOutputData(output.outputId);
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

  // Renamed columns persist by upstream key — drop the entry entirely
  // when the user clears the input so the upstream name surfaces
  // again instead of a literal empty string.
  const columnNames = output.columnNames;
  const setColumnName = (raw: string, displayName: string) => {
    const trimmed = displayName.trim();
    const next = { ...columnNames };
    if (trimmed === '' || trimmed === raw) delete next[raw];
    else next[raw] = displayName;
    update({ columnNames: next });
  };

  // Added columns — exist only in the user's edit, not in the
  // upstream schema. Indexed by position; the X button removes them
  // (unlike upstream rows where X toggles excluded).
  const addedColumns = output.addedColumns;
  const addNewColumn = () => {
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

  // "Use upstream schema" — normaliser. Accepts the CURRENT stack as
  // canonical: every warning the user's edits would produce (dropped
  // columns, type-override mismatches, added rows without source,
  // unsupported upstream types) collapses to ok. The state itself
  // is untouched — dropped stay dropped, overrides stay applied —
  // they just stop generating noise. Any subsequent edit auto-resets
  // `normalizedAt` via `updateOutputData`, restoring the warnings.
  const handleUseUpstreamSchema = () => {
    update({ normalizedAt: new Date().toISOString() });
  };

  const normalized = output.normalizedAt != null;

  // Dropped (excluded) upstream columns hide from the list entirely
  // — once the user removes a column from the output, it shouldn't
  // keep occupying space in the editor. The `dropped` counter +
  // tooltip surface what's been removed; re-include flow comes via
  // the future "Use upstream schema" reset.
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

  // PK detection — same source of truth as the object_type detail
  // (`isPrimaryKey` flag from sync layer, falling back to the heuristic
  // for legacy / cloud-connector datasets without introspection).
  // Key + bookmark travel as a pair — the visual convention of this
  // product is that both badges always render together on the PK row.
  const pkIndex = useMemo(() => detectPrimaryKeyIndex(columns), [columns]);

  const upstreamCount = countMappedColumns(
    'dataset',
    columns,
    (c) => typeOverrides[c.name] ?? c.type,
    (c) => excludedColumns.has(c.name),
    normalized,
  );
  // Foundry-style counter: dropped rows leave the visible total
  // (`19/19 mapped` even when one was originally there), added rows
  // join it. Blocking aggregates everything that prevents deploy:
  // mismatch, unmatched added, and the dropped columns themselves
  // (the user must normalise the situation before shipping). When
  // `normalized`, every warning collapses to ok and the dropped chip
  // disappears — the user has accepted the stack.
  const droppedCount = normalized ? 0 : droppedNames.length;
  const mappedCount = upstreamCount.mapped;
  const totalCount = upstreamCount.total - droppedNames.length + addedColumns.length;
  const blocking = normalized ? 0 : upstreamCount.blocking + addedColumns.length;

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
        <div className={styles.summaryCard}>
          <div className={styles.summaryTop}>
            <span className={styles.iconBox}>
              {renderIconByName('th-add', 16, '#2D8659')}
            </span>
            <input
              className={styles.nameInput}
              defaultValue={output.name}
              spellCheck={false}
            />
          </div>
          <button type="button" className={styles.summaryHint}>
            Output will be created after first build
          </button>
          <div className={styles.summaryStat}>
            {blocking > 0 ? (
              <>
                <AlertCircle size={13} className={styles.statWarn} />
                <span>
                  {mappedCount}/{totalCount} columns mapped · {blocking} blocking deploy
                </span>
              </>
            ) : (
              <>
                <Check size={13} className={styles.statOk} />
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
        </div>

        <div className={styles.sections}>
          {/* Write mode — once the user commits a non-default mode, the
              row label shifts from action-oriented ("Configure write
              mode") to state-oriented (the chosen mode itself). */}
          {(() => {
            const isConfigured = output.writeMode !== 'default';
            return (
              <div className={styles.section}>
                <button
                  ref={writeModeBtnRef}
                  type="button"
                  className={styles.sectionHeader}
                  onClick={() => setWriteModeOpen((v) => !v)}
                  aria-haspopup="dialog"
                  aria-expanded={writeModeOpen}
                >
                  <span className={styles.sectionIcon}>{renderIconByName('draw', 13)}</span>
                  <span className={`${styles.sectionLabel} ${isConfigured ? styles.sectionLabelConfigured : ''}`}>
                    {isConfigured ? writeModeLabel(output.writeMode) : 'Configure write mode'}
                  </span>
                  <ChevronRight size={13} />
                </button>
              </div>
            );
          })()}

          {/* Data expectations — same state→label shift: empty shows the
              call to action, configured shows the count (or the single
              expectation's summary). */}
          {(() => {
            const count = output.expectations.length;
            const label = count === 0
              ? 'Configure expectations'
              : count === 1
                ? summarizeExpectation(output.expectations[0])
                : `${count} data expectations`;
            return (
              <div className={styles.section}>
                <button
                  ref={expectationsBtnRef}
                  type="button"
                  className={styles.sectionHeader}
                  onClick={() => setExpectationsOpen((v) => !v)}
                  aria-haspopup="dialog"
                  aria-expanded={expectationsOpen}
                >
                  <span className={styles.sectionIcon}>{renderIconByName('shield', 13)}</span>
                  <span className={`${styles.sectionLabel} ${count > 0 ? styles.sectionLabelConfigured : ''}`}>
                    {label}
                  </span>
                  <ChevronRight size={13} />
                </button>
              </div>
            );
          })()}

          {/* Warehouse location — pick the catalog.schema this output dataset
              is saved under. Same state→label shift as the two sections above:
              unset shows the call to action, configured shows the coordinate. */}
          {(() => {
            const dest = output.warehouseDestination;
            const label = dest ? `${dest.catalogName}.${dest.schemaName}` : 'Select location';
            return (
              <div className={styles.section}>
                <button
                  ref={locationBtnRef}
                  type="button"
                  className={styles.sectionHeader}
                  onClick={() => setLocationOpen((v) => !v)}
                  aria-haspopup="dialog"
                  aria-expanded={locationOpen}
                >
                  <span className={styles.sectionIcon}>{renderIconByName('cloud-server', 13)}</span>
                  <span className={`${styles.sectionLabel} ${dest ? styles.sectionLabelConfigured : ''}`}>
                    {label}
                  </span>
                  <ChevronRight size={13} />
                </button>
              </div>
            );
          })()}
        </div>

        <ConfigureWriteModePopover
          open={writeModeOpen}
          anchorEl={writeModeBtnRef.current}
          initialMode={output.writeMode}
          initialPrimaryKeys={output.writeModePrimaryKeys}
          columns={columns}
          columnsLoading={loading}
          outputKind="dataset"
          onApply={(next) => update({
            writeMode: next.writeMode,
            writeModePrimaryKeys: next.writeModePrimaryKeys,
          })}
          onClose={() => setWriteModeOpen(false)}
        />

        <ConfigureExpectationsPopover
          open={expectationsOpen}
          anchorEl={expectationsBtnRef.current}
          initialExpectations={output.expectations}
          columns={columns}
          columnsLoading={loading}
          onApply={(next) => update({ expectations: next })}
          onClose={() => setExpectationsOpen(false)}
        />

        <SelectLocationPopover
          open={locationOpen}
          anchorEl={locationBtnRef.current}
          value={output.warehouseDestination}
          onApply={(dest) => update({ warehouseDestination: dest ?? undefined })}
          onClose={() => setLocationOpen(false)}
        />

        <div className={styles.columnsToolbar}>
          <div className={styles.searchRow}>
            <Search size={13} className={styles.searchIcon} />
            <input
              type="text"
              className={styles.searchInput}
              placeholder="Search columns…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <label className={styles.toggleRow}>
            <input
              type="checkbox"
              className={styles.toggle}
              checked={errorsOnly}
              onChange={(e) => setErrorsOnly(e.target.checked)}
            />
            <span>Show errors only</span>
          </label>
        </div>

        <div className={styles.columnsList}>
          {loading && <div className={styles.muted}>Loading columns…</div>}
          {error && <div className={styles.errorState}>{error}</div>}
          {!loading && !error && filtered.length === 0 && (
            <div className={styles.muted}>
              {columns.length === 0 ? 'No columns in upstream' : 'No matches'}
            </div>
          )}
          {!loading && !error && filtered.map((col) => {
            const effectiveType = typeOverrides[col.name] ?? col.type;
            const isExcluded = excludedColumns.has(col.name);
            const status = validateColumn('dataset', col, effectiveType, {
              excluded: isExcluded,
              normalized,
            });
            const isPk = columns[pkIndex]?.name === col.name;
            // Unsupported columns are auto-excluded by the writer —
            // hide the manual toggle so the user can't try to flip
            // them back on (writer would reject anyway).
            const canToggleExclude = status.kind !== 'unsupported';
            return (
              <div key={col.name} className={styles.columnRow}>
                <GripVertical size={13} className={styles.grip} />
                <BaseTypePicker
                  domain="dataset"
                  currentType={effectiveType}
                  onChange={(next) => setTypeOverride(col.name, next)}
                />
                <input
                  className={styles.columnNameInput}
                  value={columnNames[col.name] ?? col.name}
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
                    className={styles.colRemoveBtn}
                    onClick={() => toggleExcluded(col.name)}
                    aria-label={isExcluded ? 'Re-include column' : 'Exclude column'}
                    title={isExcluded ? 'Re-include in output' : 'Exclude from output'}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            );
          })}
          {/* Added rows — rendered after the upstream ones, share
              the same row layout. X here DELETES (the row was
              user-created, not upstream) rather than toggling
              exclusion. Filter respects the search query too. */}
          {!loading && !error && addedColumns.map((a, idx) => {
            if (query.trim() && !a.name.toLowerCase().includes(query.trim().toLowerCase())) {
              return null;
            }
            const status = validateAddedColumn(a.name, false, normalized);
            return (
              <div key={`added-${idx}`} className={styles.columnRow}>
                <GripVertical size={13} className={styles.grip} />
                <BaseTypePicker
                  domain="dataset"
                  currentType={a.type}
                  onChange={(next) => updateAddedColumn(idx, { type: next })}
                />
                <input
                  className={styles.columnNameInput}
                  value={a.name}
                  onChange={(e) => updateAddedColumn(idx, { name: e.target.value })}
                  spellCheck={false}
                />
                <ColumnStatusBadge status={status} />
                <button
                  type="button"
                  className={styles.colRemoveBtn}
                  onClick={() => removeAddedColumn(idx)}
                  aria-label="Delete added column"
                  title="Delete column"
                >
                  <X size={13} />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <footer className={styles.footer}>
        <div className={styles.footerRow}>
          <button
            type="button"
            className={styles.useUpstreamBtn}
            onClick={handleUseUpstreamSchema}
            title="Reset every column to its upstream type + name, re-include dropped, drop added"
          >
            {renderIconByName('properties', 13, '#fff')}
            <span>Use upstream schema</span>
          </button>
          <button type="button" className={styles.addColumnBtn} onClick={addNewColumn}>
            <Plus size={13} />
            <span>Add column</span>
          </button>
        </div>
        <button type="button" className={styles.clearBtn}>
          <Trash2 size={13} />
          <span>Clear columns</span>
        </button>
      </footer>
    </section>
  );
}
