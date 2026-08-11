// app/(app)/[slug]/dataprep/components/SelectStage.tsx
// The "Select" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'prep-select' now carries empty
// sections, same pattern as prep-sample/prep-row-id). Two sections: which
// columns to include (every column starts selected, each with its own
// editable type — MOCK_COLUMNS always stands in for a connected input here,
// same as every other column-picker stage, so the "no input" state — where
// type would read "Unknown" — isn't separately modeled), and a decimal
// separator toggle that only matters for string/numeric conversions.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema, and every field here
// is local component state, not wired to the node's `properties`.

'use client';

import { useEffect, useState } from 'react';
import { Checkbox, Dropdown } from '@carbon/react';
import { ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, type ColumnType } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

const TYPE_OPTIONS = Object.keys(TYPE_LABEL) as ColumnType[];

export default function SelectStage({ value, onChange }: CustomStageProps) {
  const [columnsOpen, setColumnsOpen] = useState(false);

  // Columns to include — all selected by default.
  const [selected, setSelected] = useState<Set<string>>(() => new Set(Array.isArray(value?.selected) ? (value.selected as string[]) : MOCK_COLUMNS.map((c) => c.name)));
  const allSelected = MOCK_COLUMNS.length > 0 && selected.size === MOCK_COLUMNS.length;
  const someSelected = selected.size > 0 && !allSelected;

  const toggleColumn = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };
  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(MOCK_COLUMNS.map((c) => c.name)));
  };

  // Each column's type can be changed independently of its original type.
  const [types, setTypes] = useState<Record<string, ColumnType>>(() =>
    (value?.types as Record<string, ColumnType>) ?? Object.fromEntries(MOCK_COLUMNS.map((c) => [c.name, c.type])),
  );
  const updateType = (name: string, type: ColumnType | null) => {
    if (!type) return;
    setTypes((prev) => ({ ...prev, [name]: type }));
  };

  // Only applies to string ↔ numeric conversions.
  const [useCommaDecimal, setUseCommaDecimal] = useState(() => Boolean(value?.useCommaDecimal));

  useEffect(() => {
    onChange?.({ selected: Array.from(selected), types, useCommaDecimal });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, types, useCommaDecimal]);

  return (
    <div className={styles.selectStage}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Columns to include</span>

        <button type="button" className={styles.autoColumnsSummary} onClick={() => setColumnsOpen((v) => !v)}>
          <span>{selected.size} of {MOCK_COLUMNS.length} columns selected</span>
          {columnsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {columnsOpen && (
          <div className={styles.autoColumnsList}>
            <div className={styles.autoColumnsListHeader}>
              <Checkbox
                id="select-columns-select-all"
                labelText="Select all columns"
                checked={allSelected}
                indeterminate={someSelected}
                onChange={toggleAll}
              />
            </div>

            <div className={styles.autoColumnsScroll}>
              {MOCK_COLUMNS.map((col) => (
                <div key={col.name} className={styles.autoColumnsRow}>
                  <Checkbox
                    id={`select-col-${col.name}`}
                    labelText={col.name}
                    checked={selected.has(col.name)}
                    onChange={() => toggleColumn(col.name)}
                  />
                  <Dropdown
                    id={`select-col-type-${col.name}`}
                    size="sm"
                    titleText=""
                    hideLabel
                    label="Type"
                    items={TYPE_OPTIONS}
                    itemToString={(t: ColumnType | null) => (t ? TYPE_LABEL[t] : '')}
                    selectedItem={types[col.name]}
                    onChange={(d: { selectedItem: ColumnType | null }) => updateType(col.name, d.selectedItem)}
                    className={styles.selectColumnTypeDropdown}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className={styles.configSection}>
        <Checkbox
          id="select-use-comma-decimal"
          labelText="Use commas as decimal separators"
          helperText="Only applies to string ↔ numeric conversions."
          checked={useCommaDecimal}
          onChange={(_e, { checked }) => setUseCommaDecimal(checked)}
        />
      </div>
    </div>
  );
}
