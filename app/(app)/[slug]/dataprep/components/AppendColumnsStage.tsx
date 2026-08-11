// app/(app)/[slug]/dataprep/components/AppendColumnsStage.tsx
// The "Append columns" artifact's dedicated Stage content — not the
// generic field-schema form (see nodeConfig.ts: 'join-append-columns' now
// carries empty sections, same pattern as every other custom-stage
// operator). This is the first operator with two named input ports
// (Target/Source — see operators.ts and PrepCanvas's warning badge for the
// canvas-shell half of this), so what the column list shows depends on
// which of those ports actually has an incoming edge right now, not just
// on local component state.
//
// UI only, same scope as every other artifact stage so far: there's no
// second fake dataset to stand in for "Source" distinctly from "Target",
// so both resolve to the same MOCK_COLUMNS (mockSchema.ts) — connecting
// the same upstream to both ports is exactly the "everything appears
// duplicated" case this is meant to demonstrate. Selection, the decimal
// separator toggle, and the overflow policy are all local state, not wired
// to the node's `properties`.

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Checkbox, Tag, InlineNotification } from '@carbon/react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG, type ColumnType } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

const APPENDED_ROWS_THRESHOLD = 16;
type OverflowPolicy = 'warn' | 'error' | 'ignore';

interface AppendRow {
  key: string;
  input: 'Target' | 'Source';
  name: string;
  type: ColumnType;
}

export default function AppendColumnsStage({ node, edges, value, onChange }: CustomStageProps) {
  const targetConnected = edges.some((e) => e.toNodeId === node.id && e.toPort === 'Target');
  const sourceConnected = edges.some((e) => e.toNodeId === node.id && e.toPort === 'Source');

  const rows = useMemo<AppendRow[]>(() => {
    const out: AppendRow[] = [];
    if (targetConnected) out.push(...MOCK_COLUMNS.map((c) => ({ key: `Target-${c.name}`, input: 'Target' as const, name: c.name, type: c.type })));
    if (sourceConnected) out.push(...MOCK_COLUMNS.map((c) => ({ key: `Source-${c.name}`, input: 'Source' as const, name: c.name, type: c.type })));
    return out;
  }, [targetConnected, sourceConnected]);

  const duplicatedCount = useMemo(() => {
    const counts = new Map<string, number>();
    rows.forEach((r) => counts.set(r.name, (counts.get(r.name) ?? 0) + 1));
    return [...counts.values()].filter((c) => c > 1).length;
  }, [rows]);

  const [selected, setSelected] = useState<Set<string>>(() => new Set(Array.isArray(value?.selected) ? (value.selected as string[]) : rows.map((r) => r.key)));
  // Every column starts selected — and re-selects fresh whenever which
  // ports are connected changes, since the row list itself just changed.
  // Skips its first run (didMount ref) so a persisted `value.selected`
  // (already seeded above) doesn't get immediately overwritten on mount.
  const didMountSelected = useRef(false);
  useEffect(() => {
    if (!didMountSelected.current) { didMountSelected.current = true; return; }
    setSelected(new Set(rows.map((r) => r.key)));
  }, [rows]);

  const allSelected = rows.length > 0 && selected.size === rows.length;
  const someSelected = selected.size > 0 && !allSelected;

  const toggleRow = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.key)));
  };

  const [useCommaDecimal, setUseCommaDecimal] = useState(() => Boolean(value?.useCommaDecimal));
  const [overflowPolicy, setOverflowPolicy] = useState<OverflowPolicy>(() => (value?.overflowPolicy as OverflowPolicy) ?? 'error');

  useEffect(() => {
    onChange?.({ selected: Array.from(selected), useCommaDecimal, overflowPolicy });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, useCommaDecimal, overflowPolicy]);

  return (
    <div className={styles.appendColumnsStage}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Columns</span>

        {!(targetConnected && sourceConnected) && (
          <InlineNotification
            kind="warning"
            lowContrast
            hideCloseButton
            title={
              !targetConnected && !sourceConnected
                ? 'Connect the Target and Source inputs to see columns.'
                : `Connect the ${targetConnected ? 'Source' : 'Target'} input to compare columns.`
            }
          />
        )}

        {rows.length > 0 && (
          <>
            <div className={styles.appendColumnsList}>
              <div className={styles.autoColumnsListHeader}>
                <Checkbox
                  id="append-columns-select-all"
                  labelText="Select all columns"
                  checked={allSelected}
                  indeterminate={someSelected}
                  onChange={toggleAll}
                />
              </div>

              <div className={styles.appendColumnsHeadingRow}>
                <span className={styles.appendColumnsHeading}>Input</span>
                <span className={styles.appendColumnsHeading}>Column name</span>
                <span className={styles.appendColumnsHeading}>Type</span>
              </div>

              {rows.map((row) => (
                <div key={row.key} className={styles.appendColumnsRow}>
                  <Checkbox
                    id={`append-col-${row.key}`}
                    labelText={`${row.name} (${row.input})`}
                    hideLabel
                    checked={selected.has(row.key)}
                    onChange={() => toggleRow(row.key)}
                  />
                  <Tag type={row.input === 'Target' ? 'blue' : 'magenta'} size="sm" className={styles.appendColumnsInputTag}>
                    {row.input}
                  </Tag>
                  <span className={styles.appendColumnsName}>{row.name}</span>
                  <Tag type={TYPE_TAG[row.type]} size="sm">{TYPE_LABEL[row.type]}</Tag>
                </div>
              ))}
            </div>
            <span className={styles.autoColumnsCount}>{selected.size} of {rows.length} columns selected</span>
            {duplicatedCount > 0 && (
              <span className={styles.autoColumnsCount}>Duplicated columns: {duplicatedCount}</span>
            )}
          </>
        )}

        <Checkbox
          id="append-use-comma-decimal"
          labelText="Use commas as decimal separators"
          helperText="Only applies to string ↔ numeric conversions."
          checked={useCommaDecimal}
          onChange={(_e, { checked }) => setUseCommaDecimal(checked)}
        />
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>If appended rows are greater than {APPENDED_ROWS_THRESHOLD}</span>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="append-overflow-warn"
            labelText="Warn"
            helperText="Continue data processing."
            checked={overflowPolicy === 'warn'}
            onChange={(_e, { checked }) => checked && setOverflowPolicy('warn')}
          />
          <Checkbox
            id="append-overflow-error"
            labelText="Error"
            helperText="Stop data processing."
            checked={overflowPolicy === 'error'}
            onChange={(_e, { checked }) => checked && setOverflowPolicy('error')}
          />
          <Checkbox
            id="append-overflow-ignore"
            labelText="Ignore"
            helperText="Continue data processing."
            checked={overflowPolicy === 'ignore'}
            onChange={(_e, { checked }) => checked && setOverflowPolicy('ignore')}
          />
        </div>
      </div>
    </div>
  );
}
