// app/(app)/[slug]/dataprep/components/RankStage.tsx
// The "Rank" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'prep-rank' now carries empty
// sections, same pattern as prep-multi-row-formula). Four sections: which
// ranking method(s) to compute (independent checks — more than one can be
// selected at once, each producing its own rank column), whether ties in
// text columns break by dictionary order instead of plain alphanumeric,
// which columns to sort by and in what direction, and an optional group-by.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema, and every field here
// is local component state, not wired to the node's `properties`.

'use client';

import { useEffect, useRef, useState } from 'react';
import { Checkbox, Dropdown, Button, IconButton, Tag } from '@carbon/react';
import { Add, TrashCan, ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG } from '../mockSchema';
import { DICTIONARIES } from '../dictionaries';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

const COLUMN_NAMES = MOCK_COLUMNS.map((c) => c.name);

type RankingType = 'ordinal' | 'dense' | 'standard' | 'modifiedCompetition' | 'fractional';

// The five standard ranking methods (Ordinal/Dense/Standard/Modified
// competition/Fractional — the canonical taxonomy: "1234", "1223",
// "1224", "1334", "1 2.5 2.5 4"). More than one can be checked at once —
// each produces its own independent rank column.
const RANKING_TYPES: { id: RankingType; label: string; description: string }[] = [
  {
    id: 'ordinal',
    label: 'Ordinal',
    description: 'Every item receives a distinct ordinal number, even when tied with another.',
  },
  {
    id: 'dense',
    label: 'Dense',
    description: 'Items that tie receive the same ranking number; the following item receives the next number.',
  },
  {
    id: 'standard',
    label: 'Standard',
    description:
      "Each item is ranked by its position in the sorted list. Tied items receive the lowest possible rank; subsequent items are ranked as if the tied items occupied consecutive positions.",
  },
  {
    id: 'modifiedCompetition',
    label: 'Modified competition',
    description:
      "Items are ranked by their position in the sorted list. Tied items share the same rank, corresponding to their position; the next item receives the following rank regardless of the number of ties.",
  },
  {
    id: 'fractional',
    label: 'Fractional',
    description:
      'Items that tie receive the same rank — the mean of the ranks they would occupy; subsequent items are ranked as if the tied items occupied distinct, consecutive ranks.',
  },
];

type SortOrder = 'Ascending' | 'Descending';

interface SortColumnEntry {
  id: string;
  column: string | null;
  order: SortOrder;
}

export default function RankStage({ value, onChange }: CustomStageProps) {
  const seedSortColumns = Array.isArray(value?.sortColumns) ? (value.sortColumns as SortColumnEntry[]) : null;

  // Per-instance counter (like DataPrepClient's idRef/nextId) — NOT a
  // module-level `let`, which would survive Fast Refresh independently of
  // this component's state and can mint colliding ids after a few
  // edit-triggered dev reloads (see the fix on ExpressionStage's own
  // block-id generation for the exact failure mode this avoids).
  const sortRowSeqRef = useRef(seedSortColumns?.length ?? 0);
  const newSortRow = (): SortColumnEntry => {
    sortRowSeqRef.current += 1;
    return { id: `sort-${sortRowSeqRef.current}`, column: null, order: 'Ascending' };
  };

  // 1. Ranking type — independent checks, Ordinal on by default. At least
  // one must stay selected — unchecking the last one is a no-op rather
  // than leaving the set empty.
  const [rankingTypes, setRankingTypes] = useState<Set<RankingType>>(() => new Set(Array.isArray(value?.rankingTypes) ? (value.rankingTypes as RankingType[]) : ['ordinal']));
  const toggleRankingType = (id: RankingType) => {
    setRankingTypes((prev) => {
      if (prev.has(id) && prev.size === 1) return prev;
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // 2. Dictionary order
  const [useDictionaryOrder, setUseDictionaryOrder] = useState(() => Boolean(value?.useDictionaryOrder));
  const [dictionary, setDictionary] = useState<string | null>(() => (value?.dictionary as string) ?? DICTIONARIES[0]);

  // 3. Select columns — each row picks a column (no repeats across rows)
  // plus its own sort direction.
  const [sortColumns, setSortColumns] = useState<SortColumnEntry[]>(() => (seedSortColumns && seedSortColumns.length > 0 ? seedSortColumns : [newSortRow()]));

  const usedColumns = new Set(sortColumns.map((r) => r.column).filter(Boolean) as string[]);

  const addSortColumn = () => setSortColumns((prev) => [...prev, newSortRow()]);
  const removeSortColumn = (id: string) => setSortColumns((prev) => prev.filter((r) => r.id !== id));
  const updateSortColumn = (id: string, patch: Partial<SortColumnEntry>) => {
    setSortColumns((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  // 4. Columns to group by (optional)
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

  useEffect(() => {
    onChange?.({
      rankingTypes: Array.from(rankingTypes), useDictionaryOrder, dictionary,
      sortColumns, groupBy: Array.from(groupBy),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rankingTypes, useDictionaryOrder, dictionary, sortColumns, groupBy]);

  return (
    <div className={styles.rankStage}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Ranking type</span>
        <p className={styles.stageHint}>Select at least 1 ranking type.</p>
        <div className={styles.checkboxStack}>
          {RANKING_TYPES.map((t) => (
            <Checkbox
              key={t.id}
              id={`rank-type-${t.id}`}
              labelText={t.label}
              helperText={t.description}
              checked={rankingTypes.has(t.id)}
              onChange={() => toggleRankingType(t.id)}
            />
          ))}
        </div>
      </div>

      <div className={styles.configSection}>
        <Checkbox
          id="rank-use-dictionary-order"
          labelText="Use dictionary order"
          helperText="If unchecked, columns will be sorted in alphanumeric order."
          checked={useDictionaryOrder}
          onChange={(_e, { checked }) => setUseDictionaryOrder(checked)}
        />
        {useDictionaryOrder && (
          <div className={styles.fieldRow}>
            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Dictionary to use</span>
            </div>
            <Dropdown
              id="rank-dictionary"
              size="md"
              titleText=""
              hideLabel
              label="Select a dictionary"
              items={DICTIONARIES}
              selectedItem={dictionary}
              onChange={(d: { selectedItem: string | null }) => setDictionary(d.selectedItem)}
            />
          </div>
        )}
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Select columns</span>
        <div className={styles.rankSortList}>
          {sortColumns.map((row) => {
            const items = COLUMN_NAMES.filter((name) => name === row.column || !usedColumns.has(name));
            return (
              <div key={row.id} className={styles.rankSortRow}>
                <Dropdown
                  id={`rank-sort-column-${row.id}`}
                  size="md"
                  titleText=""
                  hideLabel
                  label="Column"
                  items={items}
                  selectedItem={row.column}
                  onChange={(d: { selectedItem: string | null }) => updateSortColumn(row.id, { column: d.selectedItem })}
                />
                <Dropdown
                  id={`rank-sort-order-${row.id}`}
                  size="md"
                  titleText=""
                  hideLabel
                  label="Order"
                  items={['Ascending', 'Descending'] as SortOrder[]}
                  selectedItem={row.order}
                  onChange={(d: { selectedItem: SortOrder | null }) => updateSortColumn(row.id, { order: d.selectedItem ?? 'Ascending' })}
                />
                <IconButton
                  kind="ghost"
                  size="sm"
                  label="Remove column"
                  disabled={sortColumns.length <= 1}
                  onClick={() => removeSortColumn(row.id)}
                >
                  <TrashCan size={16} />
                </IconButton>
              </div>
            );
          })}
        </div>
        <Button kind="ghost" size="sm" renderIcon={Add} onClick={addSortColumn} disabled={usedColumns.size >= COLUMN_NAMES.length}>
          Add column
        </Button>
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Columns to group by (optional)</span>

        <button type="button" className={styles.autoColumnsSummary} onClick={() => setGroupByOpen((v) => !v)}>
          <span>{groupBy.size} of {MOCK_COLUMNS.length} selected</span>
          {groupByOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {groupByOpen && (
          <div className={styles.autoColumnsList}>
            <div className={styles.autoColumnsListHeader}>
              <Checkbox
                id="rank-group-by-select-all"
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
                    id={`rank-group-by-${col.name}`}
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
