// app/(app)/[slug]/dataprep/components/AggregateStage.tsx
// The "Aggregate" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'tx-aggregate' now carries empty
// sections, same pattern as every other custom-stage operator), and the
// first Transformation-category stage: a different shape of operator than
// every Parse/Prep/Join stage so far — those reshape/clean a stream row by
// row; this one collapses many rows into fewer, and the industry UI for
// that is consistently two panes, not one form.
//
// No single vendor tool to mirror 1:1 (same situation as ExplodeFlattenStage)
// — researched across three self-service tools that all converge on the
// same two-pane shape, just under different names: Power Query's Group By
// dialog (Basic/Advanced, "Add grouping" + "Add aggregation" as separate
// repeatable lists), Tableau Prep's Aggregate step (a literal two-pane
// canvas — Grouped Fields left, Aggregated Fields right), and Alteryx's
// Summarize tool (a single unified action list where Group By is just
// another action — the one outlier, not followed here since the two-pane
// split reads clearer and matches this app's own established "Columns to
// group by (optional)" section, already used by RankStage/
// MultiRowFormulaStage). Alteryx's own doc line — "If no Group by field is
// specified, the entire file will be summarized" — is kept verbatim as
// this stage's own empty-group-by hint, since it's the correct behavior
// here too (plain SQL: no GROUP BY means one row for the whole input).
//
// "Group by" reuses the exact column-list primitive (search-free variant)
// RankStage's own "Columns to group by (optional)" section already
// established — select-all checkbox, per-column checkbox + type Tag, a
// running count. "Aggregations" is a repeatable-row list (RankStage's own
// "Select columns" row-list primitive, extended from 2 fields to 3): each
// row picks a column, a function, and an output column name, defaulting to
// "{function}_{column}" the first time both are set and left alone once
// the user edits it by hand (same discipline as RegexStage's
// matchColumnName default).
//
// The function list is the SQL-standard core every warehouse engine ships
// (Trino/Snowflake/Spark/BigQuery's SUM/AVG/COUNT/COUNT DISTINCT/MIN/MAX/
// STDDEV/VARIANCE/MEDIAN, plus FIRST/LAST as the common ARBITRARY/
// FIRST_VALUE/LAST_VALUE stand-in), and each function restricts which
// columns it accepts the same way the underlying SQL would actually
// reject them: Sum/Average/Median/Standard deviation/Variance only take
// `integer`/`double` columns (a real engine errors summing a string);
// Concatenate only takes `string` columns; Count/Count distinct/Min/Max/
// First/Last accept any column. Count is the one function whose column is
// optional — left blank it means COUNT(*) (every engine's own convention);
// picking a column narrows it to that column's non-null values.
// Concatenate additionally unlocks Start/Separator/End sub-fields (default
// separator: a comma) — Alteryx Summarize's own documented properties for
// its Concatenate action, reused verbatim since no engine-native
// equivalent reads as more standard than the tool that documents it best.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema; nothing here computes
// real aggregates.

'use client';

import { useEffect, useRef, useState } from 'react';
import { Checkbox, Dropdown, TextInput, Button, IconButton, Tag } from '@carbon/react';
import { Add, TrashCan, ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG, type ColumnType } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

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
  return null; // any type — count/count-distinct/min/max/first/last
}

function columnsFor(fn: AggregateFunction): string[] {
  const types = columnTypesFor(fn);
  return MOCK_COLUMNS.filter((c) => !types || types.includes(c.type)).map((c) => c.name);
}

function defaultOutputName(fn: AggregateFunction, column: string | null): string {
  return `${fn.replace('-', '_')}_${column ?? 'rows'}`;
}

interface AggregationRow {
  id: string;
  column: string | null;
  fn: AggregateFunction;
  outputName: string;
  concatStart: string;
  concatSeparator: string;
  concatEnd: string;
}

export default function AggregateStage({ value, onChange }: CustomStageProps) {
  const seedAggregations = Array.isArray(value?.aggregations) ? (value.aggregations as AggregationRow[]) : null;
  const rowSeqRef = useRef(seedAggregations?.length ?? 0);
  const newRow = (): AggregationRow => {
    rowSeqRef.current += 1;
    return {
      id: `agg-${rowSeqRef.current}`,
      column: null,
      fn: 'sum',
      outputName: '',
      concatStart: '',
      concatSeparator: ',',
      concatEnd: '',
    };
  };

  const [aggregations, setAggregations] = useState<AggregationRow[]>(() => (seedAggregations && seedAggregations.length > 0 ? seedAggregations : [newRow()]));
  const addAggregation = () => setAggregations((prev) => [...prev, newRow()]);
  const removeAggregation = (id: string) => setAggregations((prev) => prev.filter((r) => r.id !== id));
  const updateAggregation = (id: string, patch: Partial<AggregationRow>) => {
    setAggregations((prev) => prev.map((row) => {
      if (row.id !== id) return row;
      const next = { ...row, ...patch };
      if ('column' in patch || 'fn' in patch) {
        const prevDefault = defaultOutputName(row.fn, row.column);
        if (row.outputName === '' || row.outputName === prevDefault) {
          next.outputName = defaultOutputName(next.fn, next.column);
        }
      }
      return next;
    }));
  };

  const [groupByOpen, setGroupByOpen] = useState(false);
  const [groupBy, setGroupBy] = useState<Set<string>>(() => new Set(Array.isArray(value?.groupBy) ? (value.groupBy as string[]) : []));
  const allGroupBySelected = MOCK_COLUMNS.length > 0 && groupBy.size === MOCK_COLUMNS.length;
  const someGroupBySelected = groupBy.size > 0 && !allGroupBySelected;
  const toggleGroupByColumn = (name: string) => {
    setGroupBy((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };
  const toggleGroupByAll = () => {
    setGroupBy(allGroupBySelected ? new Set() : new Set(MOCK_COLUMNS.map((c) => c.name)));
  };

  // Reports this stage's full state up to ArtifactInspector on every
  // change — groupBy (a Set) has to cross as a plain array first, since
  // JSON.stringify(Set) always reads as "{}" and would break the
  // inspector's own dirty diff. See LimitStage.tsx for the reference
  // shape this follows.
  useEffect(() => {
    onChange?.({ aggregations, groupBy: Array.from(groupBy) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aggregations, groupBy]);

  return (
    <div className={styles.aggregateStage}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Aggregations</span>
        <p className={styles.stageHint}>
          Sum, Average, Median, Standard deviation, and Variance require a numeric column; Concatenate requires a string
          column. Count with no column counts all rows; Count with a column counts only its non-null values.
        </p>

        <div className={styles.rankSortList}>
          {aggregations.map((row) => {
            const items = columnsFor(row.fn);
            return (
              <div key={row.id}>
                <div className={styles.aggregateRow}>
                  <Dropdown
                    id={`aggregate-column-${row.id}`}
                    size="md"
                    titleText=""
                    hideLabel
                    label={row.fn === 'count' ? 'All rows' : 'Column'}
                    items={items}
                    selectedItem={row.column}
                    onChange={(d: { selectedItem: string | null }) => updateAggregation(row.id, { column: d.selectedItem })}
                  />
                  <Dropdown
                    id={`aggregate-function-${row.id}`}
                    size="md"
                    titleText=""
                    hideLabel
                    label="Function"
                    items={FUNCTIONS.map((f) => FUNCTION_LABEL[f])}
                    selectedItem={FUNCTION_LABEL[row.fn]}
                    onChange={(d: { selectedItem: string | null }) => {
                      const fn = d.selectedItem ? LABEL_TO_FUNCTION[d.selectedItem] : 'sum';
                      const column = columnTypesFor(fn) && row.column && !columnsFor(fn).includes(row.column) ? null : row.column;
                      updateAggregation(row.id, { fn, column });
                    }}
                  />
                  <TextInput
                    id={`aggregate-output-name-${row.id}`}
                    hideLabel
                    labelText="Output column name"
                    placeholder="Output column name"
                    value={row.outputName}
                    onChange={(e) => updateAggregation(row.id, { outputName: e.target.value })}
                  />
                  <IconButton
                    kind="ghost"
                    size="sm"
                    label="Remove aggregation"
                    disabled={aggregations.length <= 1}
                    onClick={() => removeAggregation(row.id)}
                  >
                    <TrashCan size={16} />
                  </IconButton>
                </div>

                {row.fn === 'concatenate' && (
                  <div className={styles.aggregateConcatRow}>
                    <TextInput
                      id={`aggregate-concat-start-${row.id}`}
                      labelText="Start"
                      placeholder="(blank)"
                      value={row.concatStart}
                      onChange={(e) => updateAggregation(row.id, { concatStart: e.target.value })}
                    />
                    <TextInput
                      id={`aggregate-concat-separator-${row.id}`}
                      labelText="Separator"
                      value={row.concatSeparator}
                      onChange={(e) => updateAggregation(row.id, { concatSeparator: e.target.value })}
                    />
                    <TextInput
                      id={`aggregate-concat-end-${row.id}`}
                      labelText="End"
                      placeholder="(blank)"
                      value={row.concatEnd}
                      onChange={(e) => updateAggregation(row.id, { concatEnd: e.target.value })}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <Button kind="ghost" size="sm" renderIcon={Add} onClick={addAggregation}>
          Add aggregation
        </Button>
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Group by (optional)</span>
        <p className={styles.stageHint}>Leave empty to summarize the entire dataset into a single row.</p>

        <button type="button" className={styles.autoColumnsSummary} onClick={() => setGroupByOpen((v) => !v)}>
          <span>{groupBy.size} of {MOCK_COLUMNS.length} selected</span>
          {groupByOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {groupByOpen && (
          <div className={styles.autoColumnsList}>
            <div className={styles.autoColumnsListHeader}>
              <Checkbox
                id="aggregate-group-by-select-all"
                labelText="Select all columns"
                checked={allGroupBySelected}
                indeterminate={someGroupBySelected}
                onChange={toggleGroupByAll}
              />
            </div>

            <div className={styles.autoColumnsScroll}>
              {MOCK_COLUMNS.map((col) => (
                <div key={col.name} className={styles.autoColumnsRow}>
                  <Checkbox
                    id={`aggregate-group-by-${col.name}`}
                    labelText={col.name}
                    checked={groupBy.has(col.name)}
                    onChange={() => toggleGroupByColumn(col.name)}
                  />
                  <Tag type={TYPE_TAG[col.type]} size="sm">{TYPE_LABEL[col.type]}</Tag>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
