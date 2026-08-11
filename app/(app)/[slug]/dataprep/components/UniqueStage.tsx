// app/(app)/[slug]/dataprep/components/UniqueStage.tsx
// The "Unique" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'prep-unique' now carries empty
// sections, same pattern as prep-sort/prep-select). One section: which
// columns to find unique values across — search, select-all, and the
// column list, same pattern as DataCleansingStage's "Select column(s) to
// cleanse". At least 1 column must be selected.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema, and every field here
// is local component state, not wired to the node's `properties`.

'use client';

import { useEffect, useMemo, useState } from 'react';
import { Checkbox, Search, Tag } from '@carbon/react';
import { ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

export default function UniqueStage({ value, onChange }: CustomStageProps) {
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedColumns, setSelectedColumns] = useState<Set<string>>(() => new Set(Array.isArray(value?.selectedColumns) ? (value.selectedColumns as string[]) : []));

  const q = search.trim().toLowerCase();
  const visibleColumns = useMemo(
    () => (q ? MOCK_COLUMNS.filter((c) => c.name.toLowerCase().includes(q)) : MOCK_COLUMNS),
    [q],
  );
  const allVisibleSelected = visibleColumns.length > 0 && visibleColumns.every((c) => selectedColumns.has(c.name));
  const someVisibleSelected = !allVisibleSelected && visibleColumns.some((c) => selectedColumns.has(c.name));

  const toggleColumn = (name: string) => {
    setSelectedColumns((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelectedColumns((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleColumns.forEach((c) => next.delete(c.name));
      else visibleColumns.forEach((c) => next.add(c.name));
      return next;
    });
  };

  useEffect(() => {
    onChange?.({ selectedColumns: Array.from(selectedColumns) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedColumns]);

  return (
    <div className={styles.uniqueStage}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Columns to find unique values</span>
        <p className={styles.stageHint}>Select at least 1 column.</p>

        <button type="button" className={styles.autoColumnsSummary} onClick={() => setColumnsOpen((v) => !v)}>
          <span>{selectedColumns.size} of {MOCK_COLUMNS.length} columns selected</span>
          {columnsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {columnsOpen && (
          <>
            <Search
              size="sm"
              labelText="Search columns"
              placeholder="Search columns…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />

            <div className={styles.autoColumnsList}>
              <div className={styles.autoColumnsListHeader}>
                <Checkbox
                  id="unique-select-all"
                  labelText="Select all columns"
                  checked={allVisibleSelected}
                  indeterminate={someVisibleSelected}
                  onChange={toggleAllVisible}
                />
              </div>

              <div className={styles.autoColumnsScroll}>
                {visibleColumns.map((col) => (
                  <div key={col.name} className={styles.autoColumnsRow}>
                    <Checkbox
                      id={`unique-col-${col.name}`}
                      labelText={col.name}
                      checked={selectedColumns.has(col.name)}
                      onChange={() => toggleColumn(col.name)}
                    />
                    <Tag type={TYPE_TAG[col.type]} size="sm">{TYPE_LABEL[col.type]}</Tag>
                  </div>
                ))}

                {visibleColumns.length === 0 && (
                  <p className={styles.stageHint}>No columns match &ldquo;{search}&rdquo;.</p>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
