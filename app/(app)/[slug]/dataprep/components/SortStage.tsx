// app/(app)/[slug]/dataprep/components/SortStage.tsx
// The "Sort" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'prep-sort' now carries empty
// sections, same pattern as prep-rank/prep-select). Two sections: whether
// to sort by dictionary order instead of plain alphanumeric order (and, if
// so, which dictionary), and which columns to sort by — reusing the exact
// row-list pattern (column left, order right, no repeats) already built
// for RankStage's "Select columns" section.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema, and every field here
// is local component state, not wired to the node's `properties`.

'use client';

import { useEffect, useRef, useState } from 'react';
import { Checkbox, Dropdown, Button, IconButton } from '@carbon/react';
import { Add, TrashCan } from '@carbon/icons-react';
import { MOCK_COLUMNS } from '../mockSchema';
import { DICTIONARIES } from '../dictionaries';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

const COLUMN_NAMES = MOCK_COLUMNS.map((c) => c.name);

type SortOrder = 'Ascending' | 'Descending';

interface SortColumnEntry {
  id: string;
  column: string | null;
  order: SortOrder;
}

export default function SortStage({ value, onChange }: CustomStageProps) {
  const seedSortColumns = Array.isArray(value?.sortColumns) ? (value.sortColumns as SortColumnEntry[]) : null;
  const sortRowSeqRef = useRef(seedSortColumns?.length ?? 0);
  const newSortRow = (): SortColumnEntry => {
    sortRowSeqRef.current += 1;
    return { id: `sort-${sortRowSeqRef.current}`, column: null, order: 'Ascending' };
  };

  // 1. Sort by dictionary
  const [sortByDictionary, setSortByDictionary] = useState(() => Boolean(value?.sortByDictionary));
  const [dictionary, setDictionary] = useState<string | null>(() => (value?.dictionary as string) ?? DICTIONARIES[0]);

  // 2. Sort by column — each row picks a column (no repeats) and its own
  // sort direction.
  const [sortColumns, setSortColumns] = useState<SortColumnEntry[]>(() => (seedSortColumns && seedSortColumns.length > 0 ? seedSortColumns : [newSortRow()]));
  const usedColumns = new Set(sortColumns.map((r) => r.column).filter(Boolean) as string[]);

  const addSortColumn = () => setSortColumns((prev) => [...prev, newSortRow()]);
  const removeSortColumn = (id: string) => setSortColumns((prev) => prev.filter((r) => r.id !== id));
  const updateSortColumn = (id: string, patch: Partial<SortColumnEntry>) => {
    setSortColumns((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  useEffect(() => {
    onChange?.({ sortByDictionary, dictionary, sortColumns });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortByDictionary, dictionary, sortColumns]);

  return (
    <div className={styles.sortStage}>
      <div className={styles.configSection}>
        <Checkbox
          id="sort-by-dictionary"
          labelText="Sort by dictionary"
          helperText="If unchecked, columns will be sorted in alphanumeric order."
          checked={sortByDictionary}
          onChange={(_e, { checked }) => setSortByDictionary(checked)}
        />
        {sortByDictionary && (
          <div className={styles.fieldRow}>
            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Dictionary to use</span>
            </div>
            <Dropdown
              id="sort-dictionary"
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
        <span className={styles.configSectionTitle}>Sort by column</span>
        {sortByDictionary && (
          <p className={styles.stageHint}>Values will be sorted by dictionary order.</p>
        )}

        <div className={styles.rankSortList}>
          {sortColumns.map((row) => {
            const items = COLUMN_NAMES.filter((name) => name === row.column || !usedColumns.has(name));
            return (
              <div key={row.id} className={styles.rankSortRow}>
                <Dropdown
                  id={`sort-column-${row.id}`}
                  size="md"
                  titleText=""
                  hideLabel
                  label="Column"
                  items={items}
                  selectedItem={row.column}
                  onChange={(d: { selectedItem: string | null }) => updateSortColumn(row.id, { column: d.selectedItem })}
                />
                <Dropdown
                  id={`sort-order-${row.id}`}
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
    </div>
  );
}
