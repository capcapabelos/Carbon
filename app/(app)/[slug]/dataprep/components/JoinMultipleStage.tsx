// app/(app)/[slug]/dataprep/components/JoinMultipleStage.tsx
// The "Join multiple" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'join-multiple' now carries empty
// sections, same pattern as every other custom-stage operator). Like
// Union, this keeps the shell's default single input port but that one
// port can carry more than one incoming edge — each connected edge is one
// "Input #N", same derivation UnionStage uses for its own streams.
//
// Five sections, three of which vanish once "Join by record position" is
// picked (per the spec: choosing it from the start leaves only "Output"
// and "Columns to keep" behind, since there's no join column to pick and
// no cartesian-product risk when rows are matched by position instead):
//   1. Join options — by specific columns (default) or by record position.
//   2. Per connected input, which single column it joins on.
//   3. Cartesian joins — the overflow policy for the (potentially huge)
//      row-by-row product a many-to-many join across every input produces.
//   4. Output — only fully-joined rows, or all rows (default).
//   5. Columns to keep — every input's columns, partitioned by which
//      input they came from, all selected by default, plus the decimal
//      separator toggle.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for every connected input's schema alike, and
// every field here is local component state, not wired to the node's
// `properties`.

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Checkbox, Dropdown, Tag } from '@carbon/react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG, type ColumnType } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type JoinOptions = 'columns' | 'position';
type OutputRows = 'joined' | 'all';
type CartesianPolicy = 'error' | 'warn' | 'allow';

const CARTESIAN_OPTIONS: { id: CartesianPolicy; label: string }[] = [
  { id: 'error', label: 'Error on multidimensional joins of more than 16 records' },
  { id: 'warn', label: 'Warn on multidimensional joins of more than 16 records' },
  { id: 'allow', label: 'Allow all multidimensional joins' },
];

interface Stream {
  edgeId: string;
  label: string;
}

interface KeepRow {
  key: string;
  input: string;
  name: string;
  type: ColumnType;
}

export default function JoinMultipleStage({ node, edges, value, onChange }: CustomStageProps) {
  const streams = useMemo<Stream[]>(
    () => edges.filter((e) => e.toNodeId === node.id).map((e, i) => ({ edgeId: e.id, label: `Input #${i + 1}` })),
    [edges, node.id],
  );

  // 1. Join options
  const [joinOptions, setJoinOptions] = useState<JoinOptions>(() => (value?.joinOptions as JoinOptions) ?? 'columns');
  const byColumns = joinOptions === 'columns';

  // 2. Per-input join column
  const [joinColumns, setJoinColumns] = useState<Record<string, string | null>>(() => (value?.joinColumns as Record<string, string | null>) ?? {});
  const updateJoinColumn = (edgeId: string, value: string | null) => {
    setJoinColumns((prev) => ({ ...prev, [edgeId]: value }));
  };

  // 3. Cartesian joins
  const [cartesianPolicy, setCartesianPolicy] = useState<CartesianPolicy>(() => (value?.cartesianPolicy as CartesianPolicy) ?? 'error');

  // 4. Output
  const [outputRows, setOutputRows] = useState<OutputRows>(() => (value?.outputRows as OutputRows) ?? 'all');

  // 5. Columns to keep — every stream's columns, partitioned by input.
  const keepRows = useMemo<KeepRow[]>(
    () => streams.flatMap((s) => MOCK_COLUMNS.map((c) => ({ key: `${s.edgeId}-${c.name}`, input: s.label, name: c.name, type: c.type }))),
    [streams],
  );
  const [selectedKeep, setSelectedKeep] = useState<Set<string>>(() => new Set(Array.isArray(value?.selectedKeep) ? (value.selectedKeep as string[]) : keepRows.map((r) => r.key)));
  const didMountKeep = useRef(false);
  useEffect(() => {
    if (!didMountKeep.current) { didMountKeep.current = true; return; }
    setSelectedKeep(new Set(keepRows.map((r) => r.key)));
  }, [keepRows]);
  const allKeepSelected = keepRows.length > 0 && selectedKeep.size === keepRows.length;
  const someKeepSelected = selectedKeep.size > 0 && !allKeepSelected;
  const toggleKeepRow = (key: string) => {
    setSelectedKeep((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const toggleKeepAll = () => {
    setSelectedKeep(allKeepSelected ? new Set() : new Set(keepRows.map((r) => r.key)));
  };

  const [useCommaDecimal, setUseCommaDecimal] = useState(() => Boolean(value?.useCommaDecimal));

  useEffect(() => {
    onChange?.({ joinOptions, joinColumns, cartesianPolicy, outputRows, selectedKeep: Array.from(selectedKeep), useCommaDecimal });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joinOptions, joinColumns, cartesianPolicy, outputRows, selectedKeep, useCommaDecimal]);

  return (
    <div className={styles.joinMultipleStage}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Join options</span>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="join-multiple-by-columns"
            labelText="Join by specific columns"
            checked={joinOptions === 'columns'}
            onChange={(_e, { checked }) => checked && setJoinOptions('columns')}
          />
          <Checkbox
            id="join-multiple-by-position"
            labelText="Join by record position"
            checked={joinOptions === 'position'}
            onChange={(_e, { checked }) => checked && setJoinOptions('position')}
          />
        </div>
      </div>

      {byColumns && (
        <div className={styles.configSection}>
          <span className={styles.configSectionTitle}>Join columns</span>
          {streams.length === 0 && (
            <p className={styles.stageHint}>Connect at least 1 input to pick join columns.</p>
          )}
          {streams.map((s) => (
            <div key={s.edgeId}>
              <div className={styles.fieldLabelRow}>
                <span className={styles.fieldLabel}>Select column(s) for {s.label}</span>
              </div>
              <Dropdown
                id={`join-multiple-column-${s.edgeId}`}
                size="md"
                titleText=""
                hideLabel
                label="Select a column"
                items={MOCK_COLUMNS.map((c) => c.name)}
                selectedItem={joinColumns[s.edgeId] ?? null}
                onChange={(d: { selectedItem: string | null }) => updateJoinColumn(s.edgeId, d.selectedItem)}
              />
            </div>
          ))}
        </div>
      )}

      {byColumns && (
        <div className={styles.configSection}>
          <span className={styles.configSectionTitle}>Cartesian joins</span>
          <p className={styles.stageHint}>
            A join of every row of one table with every row of another — this can be computationally intensive.
          </p>
          <Dropdown
            id="join-multiple-cartesian-policy"
            size="md"
            titleText=""
            hideLabel
            label="Select a policy"
            items={CARTESIAN_OPTIONS.map((o) => o.id)}
            itemToString={(id: CartesianPolicy | null) => (id ? CARTESIAN_OPTIONS.find((o) => o.id === id)?.label ?? '' : '')}
            selectedItem={cartesianPolicy}
            onChange={(d: { selectedItem: CartesianPolicy | null }) => setCartesianPolicy(d.selectedItem ?? 'error')}
          />
        </div>
      )}

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Output</span>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="join-multiple-output-joined"
            labelText="Only rows that join from all connections"
            checked={outputRows === 'joined'}
            onChange={(_e, { checked }) => checked && setOutputRows('joined')}
          />
          <Checkbox
            id="join-multiple-output-all"
            labelText="All rows"
            checked={outputRows === 'all'}
            onChange={(_e, { checked }) => checked && setOutputRows('all')}
          />
        </div>
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Columns to keep</span>

        {keepRows.length > 0 ? (
          <>
            <div className={styles.appendColumnsList}>
              <div className={styles.autoColumnsListHeader}>
                <Checkbox
                  id="join-multiple-keep-select-all"
                  labelText="Select all columns"
                  checked={allKeepSelected}
                  indeterminate={someKeepSelected}
                  onChange={toggleKeepAll}
                />
              </div>

              <div className={styles.appendColumnsHeadingRow}>
                <span className={styles.appendColumnsHeading}>Input</span>
                <span className={styles.appendColumnsHeading}>Column name</span>
                <span className={styles.appendColumnsHeading}>Type</span>
              </div>

              {keepRows.map((row) => (
                <div key={row.key} className={styles.appendColumnsRow}>
                  <Checkbox
                    id={`join-multiple-keep-${row.key}`}
                    labelText={`${row.name} (${row.input})`}
                    hideLabel
                    checked={selectedKeep.has(row.key)}
                    onChange={() => toggleKeepRow(row.key)}
                  />
                  <Tag type="blue" size="sm" className={styles.appendColumnsInputTag}>{row.input}</Tag>
                  <span className={styles.appendColumnsName}>{row.name}</span>
                  <Tag type={TYPE_TAG[row.type]} size="sm">{TYPE_LABEL[row.type]}</Tag>
                </div>
              ))}
            </div>
            <span className={styles.autoColumnsCount}>{selectedKeep.size} of {keepRows.length} columns selected</span>
          </>
        ) : (
          <p className={styles.stageHint}>Connect at least 1 input to see columns.</p>
        )}

        <Checkbox
          id="join-multiple-use-comma-decimal"
          labelText="Use commas as decimal separators"
          helperText="Only applies to string ↔ numeric conversions."
          checked={useCommaDecimal}
          onChange={(_e, { checked }) => setUseCommaDecimal(checked)}
        />
      </div>
    </div>
  );
}
