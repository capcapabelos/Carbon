// app/(app)/[slug]/dataprep/components/DataCleansingStage.tsx
// The "Data cleansing" artifact's dedicated Stage content — four sections,
// not the generic field-schema form (see nodeConfig.ts: 'prep-data-
// cleansing' now carries empty sections, same pattern as
// prep-auto-columns): remove null rows/columns, pick which columns this
// pass targets, how to backfill nulls, and which unwanted characters to
// strip.
//
// UI only, same scope as every other artifact stage so far — the column
// list (mockSchema.ts) is representative seed data, and every checkbox
// here is local component state, not wired to the node's `properties`.
//
// "Replace nulls" is a deliberate simplification: for real, "Replace with
// blanks" should default to checked only when the current column selection
// (the section above) contains at least one string column, and "Replace
// with 0" only when it contains at least one numeric (integer/double)
// column — re-evaluated live as the selection changes. There's no real
// input schema wired into this stage yet to drive that (see mockSchema.ts's
// own header), so both just default to checked here instead of faking a
// reactive rule against mock data.

'use client';

import { useEffect, useMemo, useState } from 'react';
import { Checkbox, Search, Tag } from '@carbon/react';
import { ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

const UNWANTED_CHARACTERS = [
  { id: 'letters', label: 'Letters' },
  { id: 'whitespace', label: 'All whitespace' },
  { id: 'numbers', label: 'Numbers' },
  { id: 'tabs', label: 'Tabs' },
  { id: 'lineBreaks', label: 'Line breaks' },
  { id: 'duplicateWhitespace', label: 'Duplicate white spaces' },
] as const;

export default function DataCleansingStage({ value, onChange }: CustomStageProps) {
  // 1. Remove null data
  const [removeNullRows, setRemoveNullRows] = useState(() => Boolean(value?.removeNullRows));
  const [removeNullColumns, setRemoveNullColumns] = useState(() => Boolean(value?.removeNullColumns));

  // 2. Select column(s) to cleanse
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

  // 3. Replace nulls — see the file header for why both just default to
  // checked instead of deriving from the (mock) selection above.
  const [replaceBlanks, setReplaceBlanks] = useState(() => (value?.replaceBlanks === undefined ? true : Boolean(value.replaceBlanks)));
  const [replaceZero, setReplaceZero] = useState(() => (value?.replaceZero === undefined ? true : Boolean(value.replaceZero)));

  // 4. Remove unwanted characters
  const [unwanted, setUnwanted] = useState<Set<string>>(() => new Set(Array.isArray(value?.unwanted) ? (value.unwanted as string[]) : []));
  const toggleUnwanted = (id: string) => {
    setUnwanted((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  useEffect(() => {
    onChange?.({
      removeNullRows, removeNullColumns, selectedColumns: Array.from(selectedColumns),
      replaceBlanks, replaceZero, unwanted: Array.from(unwanted),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [removeNullRows, removeNullColumns, selectedColumns, replaceBlanks, replaceZero, unwanted]);

  return (
    <div className={styles.dataCleansing}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Remove null data</span>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="dc-remove-null-rows"
            labelText="Remove null rows"
            checked={removeNullRows}
            onChange={(_e, { checked }) => setRemoveNullRows(checked)}
          />
          <Checkbox
            id="dc-remove-null-columns"
            labelText="Remove null columns"
            checked={removeNullColumns}
            onChange={(_e, { checked }) => setRemoveNullColumns(checked)}
          />
        </div>
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Select column(s) to cleanse</span>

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
                  id="dc-select-all"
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
                      id={`dc-col-${col.name}`}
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

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Replace nulls</span>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="dc-replace-blanks"
            labelText="Replace with blanks (string)"
            checked={replaceBlanks}
            onChange={(_e, { checked }) => setReplaceBlanks(checked)}
          />
          <Checkbox
            id="dc-replace-zero"
            labelText="Replace with 0 (numeric)"
            checked={replaceZero}
            onChange={(_e, { checked }) => setReplaceZero(checked)}
          />
        </div>
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Remove unwanted characters</span>
        <div className={styles.checkboxStack}>
          {UNWANTED_CHARACTERS.map((c) => (
            <Checkbox
              key={c.id}
              id={`dc-unwanted-${c.id}`}
              labelText={c.label}
              checked={unwanted.has(c.id)}
              onChange={() => toggleUnwanted(c.id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
