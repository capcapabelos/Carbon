// app/(app)/[slug]/dataprep/components/AutoColumnsStage.tsx
// The "Auto columns" artifact's dedicated Stage content — a column picker,
// not the generic field-schema form (see nodeConfig.ts: 'prep-auto-columns'
// now carries empty sections, same pattern as src-database/src-external).
// The operator's job is "automatically change a column's type" (see
// operators.ts), so its config is which columns to target: pick
// individually, or use a type filter ("String" / "Dynamic or unknown") to
// narrow the list and select-all within it.
//
// UI only, same scope as every other artifact stage so far: the column list
// (mockSchema.ts, shared with DataCleansingStage and future column-picker
// stages) is representative seed data, not a real input schema — wiring an
// actual upstream schema is a separate step.

'use client';

import { useEffect, useMemo, useState } from 'react';
import { Checkbox, Tag } from '@carbon/react';
import { ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type Filter = 'all' | 'string' | 'unknown';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All columns' },
  { id: 'string', label: 'String' },
  { id: 'unknown', label: 'Dynamic / Unknown' },
];

export default function AutoColumnsStage({ value, onChange }: CustomStageProps) {
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>(() => (value?.filter as Filter) ?? 'all');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(Array.isArray(value?.selected) ? (value.selected as string[]) : []));

  const visibleColumns = useMemo(() => {
    if (filter === 'all') return MOCK_COLUMNS;
    if (filter === 'string') return MOCK_COLUMNS.filter((c) => c.type === 'string');
    return MOCK_COLUMNS.filter((c) => c.type === 'unknown');
  }, [filter]);

  const allVisibleSelected = visibleColumns.length > 0 && visibleColumns.every((c) => selected.has(c.name));
  const someVisibleSelected = !allVisibleSelected && visibleColumns.some((c) => selected.has(c.name));

  const toggleColumn = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleColumns.forEach((c) => next.delete(c.name));
      else visibleColumns.forEach((c) => next.add(c.name));
      return next;
    });
  };

  useEffect(() => {
    onChange?.({ filter, selected: Array.from(selected) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, selected]);

  return (
    <div className={styles.autoColumns}>
      <div className={styles.autoColumnsFilters}>
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`${styles.autoColumnsFilter} ${filter === f.id ? styles.autoColumnsFilterActive : ''}`}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      <button type="button" className={styles.autoColumnsSummary} onClick={() => setColumnsOpen((v) => !v)}>
        <span>{selected.size} of {MOCK_COLUMNS.length} selected</span>
        {columnsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>

      {columnsOpen && (
        <div className={styles.autoColumnsList}>
          <div className={styles.autoColumnsListHeader}>
            <Checkbox
              id="auto-columns-select-all"
              labelText={filter === 'all' ? 'Select all columns' : 'Select all visible'}
              checked={allVisibleSelected}
              indeterminate={someVisibleSelected}
              onChange={toggleAllVisible}
            />
          </div>

          <div className={styles.autoColumnsScroll}>
            {visibleColumns.map((col) => (
              <div key={col.name} className={styles.autoColumnsRow}>
                <Checkbox
                  id={`auto-columns-${col.name}`}
                  labelText={col.name}
                  checked={selected.has(col.name)}
                  onChange={() => toggleColumn(col.name)}
                />
                <Tag type={TYPE_TAG[col.type]} size="sm">{TYPE_LABEL[col.type]}</Tag>
              </div>
            ))}

            {visibleColumns.length === 0 && (
              <p className={styles.stageHint}>No {filter === 'unknown' ? 'dynamic or unknown' : filter} columns in this input.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
