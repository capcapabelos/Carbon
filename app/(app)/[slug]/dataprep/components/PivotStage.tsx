// app/(app)/[slug]/dataprep/components/PivotStage.tsx
// The "Pivot" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'tx-pivot' now carries empty
// sections, same pattern as every other custom-stage operator). Built
// frame-by-frame from two screenshots of this exact operator — Downloads/
// pivot rows---columns.PNG and Downloads/pivot columns---rows.PNG — whose
// own "AI description", "Rotate columns and rows", matches operators.ts's
// tx-pivot description verbatim. Both screenshots' own node header
// ("pivot_15" + icon + ×) and footer (Cancel/Apply) are the source tool's
// generic panel chrome, not reproduced here — same call every other
// custom stage in this pass has made (ArtifactInspector's own comment:
// custom stages skip the generic footer and only add their own if
// functionally necessary; none so far have needed to).
//
// A Rows → Columns / Columns → Rows switcher (Carbon's ContentSwitcher,
// same primitive CombineStage's own mode switcher and FilterStage's UI/
// Code toggle already established) forks the whole form into the two
// classic reshape directions — PIVOT and its inverse, UNPIVOT/melt:
//
// Rows → Columns (PIVOT): "Pivot Column" (any column type — becoming
// column headers doesn't inherently require one type over another, unlike
// every previous type-restricted selector in this app, so none is
// applied here); "Value & Aggregation" reuses AggregateStage's own
// function vocabulary and per-function column-type restriction verbatim,
// duplicated locally per this codebase's own no-shared-module convention
// across stage files (Sum/Average/Median/Standard deviation/Variance:
// numeric only; Concatenate: string only, with its own Start/Separator/
// End sub-fields; everything else: any type) — the screenshot's own
// example, SUM, is this stage's default; "Include Columns" lists every
// column except the two already consumed by Pivot Column/Value &
// Aggregation, since a real SQL PIVOT's non-pivoted, non-aggregated
// columns are exactly its implicit GROUP BY keys — each row's Role reads
// "Group by" for that reason, not a per-row computed state; "Missing
// Values" is this stage's own 3-way policy for a pivot combination that
// doesn't exist in the source (Default to null — the screenshot's own
// example and this stage's default — Default to zero, or Error), the same
// policy-dropdown shape every previous stage's edge-case field already
// uses.
//
// Columns → Rows (UNPIVOT/melt): "Pivot Columns" is a searchable checklist
// of every column — checking one melts it into the new Key/Value pair;
// its own Role column mirrors that checkbox state live ("Unpivoted"/
// "Fixed") rather than a fixed label, since this is the one table across
// both modes where a row's role genuinely depends on its own checkbox.
// "Output Column Names" (Key Column Name, default "Column Name"; Value
// Column Name, default "Value") is the exact Attribute/Value pair Power
// Query's own Unpivot Columns produces, under this tool's own names — the
// same concept ArrangeStage's "Add Label Column" already introduced to
// this app, just as the two REQUIRED outputs of a full-table unpivot
// instead of one optional label column beside a hand-picked value column.
// "Include Columns" reuses the exact same shared checklist component as
// Rows → Columns's own, restricted to the columns NOT checked in Pivot
// Columns (the ones the screenshot's own hint says "stay fixed") — each
// row's Role reads the static "Fixed" for the same reason Rows → Columns's
// own Include Columns table reads "Group by".
//
// Each ColumnRoleTable starts collapsed behind a one-line "N of M columns
// selected" summary — a follow-up pass after the first build, once three
// of these in one panel made the always-open version too tall against a
// real input schema. Expanding one reveals the search + list as before,
// now inside its own scrollable region (.pivotRoleScroll, capped height)
// with the "Column | Role" heading pinned above it, so a long column list
// scrolls in place instead of pushing the rest of the panel down. This
// pass only touched PivotStage's own table — the shared .autoColumnsList
// primitive every earlier stage's group-by/column picker still uses stays
// as it was.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema; nothing here pivots
// real data.

'use client';

import { useEffect, useMemo, useState } from 'react';
import { ContentSwitcher, Switch, Dropdown, TextInput, Search, Checkbox, Tag } from '@carbon/react';
import { ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS, type ColumnType } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type PivotMode = 'rows-to-columns' | 'columns-to-rows';
type MissingValuesPolicy = 'null' | 'zero' | 'error';

// Same function vocabulary and per-function column-type restriction as
// AggregateStage — see that component's own header comment for why each
// restriction is grounded in what the underlying SQL would actually
// accept. Duplicated locally rather than imported: no stage file in this
// app imports state/logic from another.
type AggregateFunction =
  | 'sum' | 'average' | 'count' | 'count-distinct' | 'min' | 'max'
  | 'first' | 'last' | 'std-dev' | 'variance' | 'median' | 'concatenate';

const FUNCTION_LABEL: Record<AggregateFunction, string> = {
  sum: 'Sum',
  average: 'Average',
  count: 'Count',
  'count-distinct': 'Count distinct',
  min: 'Min',
  max: 'Max',
  first: 'First',
  last: 'Last',
  'std-dev': 'Standard deviation',
  variance: 'Variance',
  median: 'Median',
  concatenate: 'Concatenate',
};
const FUNCTIONS = Object.keys(FUNCTION_LABEL) as AggregateFunction[];
const LABEL_TO_FUNCTION = Object.fromEntries(FUNCTIONS.map((f) => [FUNCTION_LABEL[f], f])) as Record<string, AggregateFunction>;
const NUMERIC_ONLY: AggregateFunction[] = ['sum', 'average', 'std-dev', 'variance', 'median'];

function columnTypesFor(fn: AggregateFunction): ColumnType[] | null {
  if (NUMERIC_ONLY.includes(fn)) return ['integer', 'double'];
  if (fn === 'concatenate') return ['string'];
  return null;
}
function columnsFor(fn: AggregateFunction): string[] {
  const types = columnTypesFor(fn);
  return MOCK_COLUMNS.filter((c) => !types || types.includes(c.type)).map((c) => c.name);
}

const MISSING_VALUES_LABEL: Record<MissingValuesPolicy, string> = {
  null: 'Default to null',
  zero: 'Default to zero',
  error: 'Error',
};
const MISSING_VALUES_POLICIES = Object.keys(MISSING_VALUES_LABEL) as MissingValuesPolicy[];

// The shared "Column | Role" checklist both modes' own "Include Columns"
// section uses, and Columns → Rows's "Pivot Columns" reuses too (its own
// Role just happens to mirror the checkbox instead of a fixed string).
function ColumnRoleTable({
  idPrefix, columns, selected, onToggle, onToggleAll, roleFor,
}: {
  idPrefix: string;
  columns: { name: string }[];
  selected: Set<string>;
  onToggle: (name: string) => void;
  onToggleAll: (visible: string[]) => void;
  roleFor: (name: string) => { label: string; type: 'gray' | 'blue' };
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const visible = useMemo(
    () => (q ? columns.filter((c) => c.name.toLowerCase().includes(q)) : columns),
    [q, columns],
  );
  const visibleNames = visible.map((c) => c.name);
  const allVisibleSelected = visibleNames.length > 0 && visibleNames.every((n) => selected.has(n));
  const someVisibleSelected = !allVisibleSelected && visibleNames.some((n) => selected.has(n));

  return (
    <>
      <button type="button" className={styles.pivotRoleSummary} onClick={() => setOpen((v) => !v)}>
        <span>{selected.size} of {columns.length} columns selected</span>
        {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>

      {open && (
        <>
          <Search size="sm" labelText="Filter columns" placeholder="Filter columns…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className={styles.pivotRoleList}>
            <div className={styles.pivotRoleHeadingRow}>
              <Checkbox
                id={`${idPrefix}-select-all`}
                labelText="Column"
                checked={allVisibleSelected}
                indeterminate={someVisibleSelected}
                onChange={() => onToggleAll(visibleNames)}
              />
              <span className={styles.pivotRoleHeading}>Role</span>
            </div>
            <div className={styles.pivotRoleScroll}>
              {visible.map((col) => {
                const role = roleFor(col.name);
                return (
                  <div key={col.name} className={styles.pivotRoleRow}>
                    <Checkbox
                      id={`${idPrefix}-${col.name}`}
                      labelText={col.name}
                      checked={selected.has(col.name)}
                      onChange={() => onToggle(col.name)}
                    />
                    <Tag type={role.type} size="sm" className={styles.pivotRoleTag}>{role.label}</Tag>
                  </div>
                );
              })}
              {visible.length === 0 && <p className={styles.stageHint}>No columns match &ldquo;{search}&rdquo;.</p>}
            </div>
          </div>
        </>
      )}
    </>
  );
}

export default function PivotStage({ value, onChange }: CustomStageProps) {
  const [mode, setMode] = useState<PivotMode>(() => (value?.mode as PivotMode) ?? 'rows-to-columns');

  // Rows → Columns
  const [pivotColumn, setPivotColumn] = useState<string | null>(() => (value?.pivotColumn as string) ?? null);
  const [valueColumn, setValueColumn] = useState<string | null>(() => (value?.valueColumn as string) ?? null);
  const [valueFunction, setValueFunction] = useState<AggregateFunction>(() => (value?.valueFunction as AggregateFunction) ?? 'sum');
  const [concatStart, setConcatStart] = useState(() => (value?.concatStart as string) ?? '');
  const [concatSeparator, setConcatSeparator] = useState(() => (value?.concatSeparator as string) ?? ',');
  const [concatEnd, setConcatEnd] = useState(() => (value?.concatEnd as string) ?? '');
  const [missingValues, setMissingValues] = useState<MissingValuesPolicy>(() => (value?.missingValues as MissingValuesPolicy) ?? 'null');
  const [r2cExcluded, setR2cExcluded] = useState<Set<string>>(() => new Set(Array.isArray(value?.r2cExcluded) ? (value.r2cExcluded as string[]) : []));

  const r2cConsumed = new Set([pivotColumn, valueColumn].filter(Boolean) as string[]);
  const r2cAvailable = MOCK_COLUMNS.filter((c) => !r2cConsumed.has(c.name));
  const r2cIncluded = new Set(r2cAvailable.map((c) => c.name).filter((n) => !r2cExcluded.has(n)));
  const toggleR2cInclude = (name: string) => {
    setR2cExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  };
  const toggleR2cIncludeAll = (visible: string[]) => {
    setR2cExcluded((prev) => {
      const allIncluded = visible.every((n) => !prev.has(n));
      const next = new Set(prev);
      visible.forEach((n) => (allIncluded ? next.add(n) : next.delete(n)));
      return next;
    });
  };

  // Columns → Rows
  const [pivotColumns, setPivotColumns] = useState<Set<string>>(() => new Set(Array.isArray(value?.pivotColumns) ? (value.pivotColumns as string[]) : []));
  const [keyColumnName, setKeyColumnName] = useState(() => (value?.keyColumnName as string) ?? 'Column Name');
  const [valueColumnName, setValueColumnName] = useState(() => (value?.valueColumnName as string) ?? 'Value');
  const [c2rExcluded, setC2rExcluded] = useState<Set<string>>(() => new Set(Array.isArray(value?.c2rExcluded) ? (value.c2rExcluded as string[]) : []));

  const togglePivotColumn = (name: string) => {
    setPivotColumns((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  };
  const togglePivotColumnAll = (visible: string[]) => {
    setPivotColumns((prev) => {
      const allSelected = visible.every((n) => prev.has(n));
      const next = new Set(prev);
      visible.forEach((n) => (allSelected ? next.delete(n) : next.add(n)));
      return next;
    });
  };

  const c2rAvailable = MOCK_COLUMNS.filter((c) => !pivotColumns.has(c.name));
  const c2rIncluded = new Set(c2rAvailable.map((c) => c.name).filter((n) => !c2rExcluded.has(n)));
  const toggleC2rInclude = (name: string) => {
    setC2rExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  };
  const toggleC2rIncludeAll = (visible: string[]) => {
    setC2rExcluded((prev) => {
      const allIncluded = visible.every((n) => !prev.has(n));
      const next = new Set(prev);
      visible.forEach((n) => (allIncluded ? next.add(n) : next.delete(n)));
      return next;
    });
  };

  const valueColumnItems = columnsFor(valueFunction);

  // All four Sets (r2cExcluded/pivotColumns/c2rExcluded) cross as plain
  // string[] — JSON.stringify(Set) always reads "{}" and would break the
  // inspector's dirty diff otherwise. Both modes' fields are reported
  // together regardless of which one is active, so switching modes and
  // back doesn't lose the other mode's in-progress configuration.
  useEffect(() => {
    onChange?.({
      mode,
      pivotColumn, valueColumn, valueFunction, concatStart, concatSeparator, concatEnd,
      missingValues, r2cExcluded: Array.from(r2cExcluded),
      pivotColumns: Array.from(pivotColumns), keyColumnName, valueColumnName, c2rExcluded: Array.from(c2rExcluded),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mode, pivotColumn, valueColumn, valueFunction, concatStart, concatSeparator, concatEnd,
    missingValues, r2cExcluded, pivotColumns, keyColumnName, valueColumnName, c2rExcluded,
  ]);

  return (
    <div className={styles.pivotStage}>
      <div className={styles.configSection}>
        <ContentSwitcher
          selectedIndex={mode === 'rows-to-columns' ? 0 : 1}
          onChange={({ index }) => setMode(index === 0 ? 'rows-to-columns' : 'columns-to-rows')}
        >
          <Switch name="rows-to-columns" text="Rows → Columns" />
          <Switch name="columns-to-rows" text="Columns → Rows" />
        </ContentSwitcher>
      </div>

      {mode === 'rows-to-columns' ? (
        <>
          <div className={styles.configSection}>
            <span className={styles.configSectionTitle}>Pivot Column</span>
            <p className={styles.stageHint}>Distinct values from this column become new column headers.</p>
            <Dropdown
              id="pivot-column"
              size="md"
              titleText=""
              hideLabel
              label="Select a column"
              items={MOCK_COLUMNS.map((c) => c.name)}
              selectedItem={pivotColumn}
              onChange={(d: { selectedItem: string | null }) => setPivotColumn(d.selectedItem)}
            />
          </div>

          <div className={styles.configSection}>
            <span className={styles.configSectionTitle}>Value & Aggregation</span>
            <p className={styles.stageHint}>Column whose aggregated values fill the new column headers.</p>
            <div className={styles.pivotValueRow}>
              <Dropdown
                id="pivot-value-column"
                size="md"
                titleText=""
                hideLabel
                label="Select a column"
                items={valueColumnItems}
                selectedItem={valueColumn}
                onChange={(d: { selectedItem: string | null }) => setValueColumn(d.selectedItem)}
              />
              <Dropdown
                id="pivot-value-function"
                size="md"
                titleText=""
                hideLabel
                label="Function"
                items={FUNCTIONS.map((f) => FUNCTION_LABEL[f])}
                selectedItem={FUNCTION_LABEL[valueFunction]}
                onChange={(d: { selectedItem: string | null }) => {
                  const fn = d.selectedItem ? LABEL_TO_FUNCTION[d.selectedItem] : 'sum';
                  setValueFunction(fn);
                  if (valueColumn && !columnsFor(fn).includes(valueColumn)) setValueColumn(null);
                }}
              />
            </div>
            {valueFunction === 'concatenate' && (
              <div className={styles.aggregateConcatRow}>
                <TextInput id="pivot-concat-start" labelText="Start" placeholder="(blank)" value={concatStart} onChange={(e) => setConcatStart(e.target.value)} />
                <TextInput id="pivot-concat-separator" labelText="Separator" value={concatSeparator} onChange={(e) => setConcatSeparator(e.target.value)} />
                <TextInput id="pivot-concat-end" labelText="End" placeholder="(blank)" value={concatEnd} onChange={(e) => setConcatEnd(e.target.value)} />
              </div>
            )}
          </div>

          <div className={styles.configSection}>
            <span className={styles.configSectionTitle}>Include Columns</span>
            <p className={styles.stageHint}>Choose which columns to include in your output alongside the pivoted values.</p>
            <ColumnRoleTable
              idPrefix="pivot-include-r2c"
              columns={r2cAvailable}
              selected={r2cIncluded}
              onToggle={toggleR2cInclude}
              onToggleAll={toggleR2cIncludeAll}
              roleFor={() => ({ label: 'Group by', type: 'gray' })}
            />
          </div>

          <div className={styles.configSection}>
            <span className={styles.configSectionTitle}>Missing Values</span>
            <p className={styles.stageHint}>When a pivot combination doesn&rsquo;t exist in the source data.</p>
            <Dropdown
              id="pivot-missing-values"
              size="md"
              titleText=""
              hideLabel
              direction="top"
              label="Select a policy"
              items={MISSING_VALUES_POLICIES.map((p) => MISSING_VALUES_LABEL[p])}
              selectedItem={MISSING_VALUES_LABEL[missingValues]}
              onChange={(d: { selectedItem: string | null }) => {
                const found = MISSING_VALUES_POLICIES.find((p) => MISSING_VALUES_LABEL[p] === d.selectedItem);
                setMissingValues(found ?? 'null');
              }}
            />
          </div>
        </>
      ) : (
        <>
          <div className={styles.configSection}>
            <span className={styles.configSectionTitle}>Pivot Columns</span>
            <p className={styles.stageHint}>Select columns to reshape into rows. Unselected columns stay fixed.</p>
            <ColumnRoleTable
              idPrefix="pivot-columns-c2r"
              columns={MOCK_COLUMNS}
              selected={pivotColumns}
              onToggle={togglePivotColumn}
              onToggleAll={togglePivotColumnAll}
              roleFor={(name) => (pivotColumns.has(name) ? { label: 'Unpivoted', type: 'blue' } : { label: 'Fixed', type: 'gray' })}
            />
          </div>

          <div className={styles.configSection}>
            <span className={styles.configSectionTitle}>Output Column Names</span>
            <p className={styles.stageHint}>Name the two new columns created by unpivoting.</p>

            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Key Column Name</span>
            </div>
            <TextInput id="pivot-key-column-name" hideLabel labelText="Key Column Name" value={keyColumnName} onChange={(e) => setKeyColumnName(e.target.value)} />

            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Value Column Name</span>
            </div>
            <TextInput id="pivot-value-column-name" hideLabel labelText="Value Column Name" value={valueColumnName} onChange={(e) => setValueColumnName(e.target.value)} />
          </div>

          <div className={styles.configSection}>
            <span className={styles.configSectionTitle}>Include Columns</span>
            <p className={styles.stageHint}>Choose which columns to include in your output alongside the unpivoted values.</p>
            <ColumnRoleTable
              idPrefix="pivot-include-c2r"
              columns={c2rAvailable}
              selected={c2rIncluded}
              onToggle={toggleC2rInclude}
              onToggleAll={toggleC2rIncludeAll}
              roleFor={() => ({ label: 'Fixed', type: 'gray' })}
            />
          </div>
        </>
      )}
    </div>
  );
}
