// app/(app)/[slug]/dataprep/components/JoinStage.tsx
// The "Join" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'join-join' now carries empty
// sections, same pattern as every other custom-stage operator). This is
// the second operator with named input ports (Left/Right — see
// operators.ts) and the first with named OUTPUT ports too (L/J/R — the
// canvas shell already supported multiple named outputs since Create
// samples, so no new PrepCanvas work was needed there, only the ports
// themselves on the operator).
//
// Three sections, the middle one collapsing when "Join by record
// position" is picked (the Left/Right join-column mapping only makes
// sense when joining by columns):
//   1. Output anchor diagrams — purely informational: a toggletip
//      explaining what rows land on each of the L/J/R output ports.
//   2. Join options — by specific columns (default, with its own
//      Left/Right column pickers) or by record position.
//   3. Columns to keep — Left + Right columns, partitioned the same way
//      AppendColumnsStage's table is (and with the same "duplicated" story
//      if the same upstream is wired into both ports — Left and Right are
//      meant to be two distinct sources for the join to do anything).
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for both the Left and Right input's schema
// alike, and every field here is local component state, not wired to the
// node's `properties`.

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Checkbox, Dropdown, Tag, InlineNotification, Toggletip, ToggletipButton, ToggletipContent } from '@carbon/react';
import { Information } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG, type ColumnType } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type JoinOptions = 'columns' | 'position';
type Side = 'Left' | 'Right';
type Anchor = 'L' | 'J' | 'R';

interface KeepRow {
  key: string;
  input: Side;
  name: string;
  type: ColumnType;
}

const ANCHORS: { id: Anchor; description: string }[] = [
  { id: 'L', description: "contains rows from the L input anchor that didn't join to rows from the R input anchor." },
  { id: 'J', description: 'contains rows from the L input anchor that joined to rows from the R input anchor.' },
  { id: 'R', description: "contains rows from the R input anchor that didn't join to rows from the L input anchor." },
];

// Two overlapping circles per anchor, à la the reference popover — L fills
// the left circle solid, R fills the right one, and J fills only their
// intersection (a copy of the right circle clipped to the left circle's
// shape draws exactly the lens between them).
function AnchorVennIcon({ variant }: { variant: Anchor }) {
  const clipId = `join-anchor-clip-${variant}`;
  return (
    <svg width="40" height="24" viewBox="0 0 40 24" aria-hidden="true" className={styles.joinAnchorIcon}>
      {variant === 'J' && (
        <>
          <defs>
            <clipPath id={clipId}><circle cx="14" cy="12" r="9" /></clipPath>
          </defs>
          <circle cx="26" cy="12" r="9" fill="var(--cds-support-info, #4589ff)" clipPath={`url(#${clipId})`} />
        </>
      )}
      <circle cx="14" cy="12" r="9" fill={variant === 'L' ? 'var(--cds-support-info, #4589ff)' : 'none'} stroke="var(--cds-icon-secondary)" strokeWidth="1.25" />
      <circle cx="26" cy="12" r="9" fill={variant === 'R' ? 'var(--cds-support-info, #4589ff)' : 'none'} stroke="var(--cds-icon-secondary)" strokeWidth="1.25" />
    </svg>
  );
}

export default function JoinStage({ node, edges, value, onChange }: CustomStageProps) {
  const leftConnected = edges.some((e) => e.toNodeId === node.id && e.toPort === 'Left');
  const rightConnected = edges.some((e) => e.toNodeId === node.id && e.toPort === 'Right');

  // 2. Join options
  const [joinOptions, setJoinOptions] = useState<JoinOptions>(() => (value?.joinOptions as JoinOptions) ?? 'columns');
  const byColumns = joinOptions === 'columns';
  const [leftColumn, setLeftColumn] = useState<string | null>(() => (value?.leftColumn as string) ?? null);
  const [rightColumn, setRightColumn] = useState<string | null>(() => (value?.rightColumn as string) ?? null);

  // 3. Columns to keep
  const rows = useMemo<KeepRow[]>(() => {
    const out: KeepRow[] = [];
    if (leftConnected) out.push(...MOCK_COLUMNS.map((c) => ({ key: `Left-${c.name}`, input: 'Left' as const, name: c.name, type: c.type })));
    if (rightConnected) out.push(...MOCK_COLUMNS.map((c) => ({ key: `Right-${c.name}`, input: 'Right' as const, name: c.name, type: c.type })));
    return out;
  }, [leftConnected, rightConnected]);

  const duplicatedCount = useMemo(() => {
    const counts = new Map<string, number>();
    rows.forEach((r) => counts.set(r.name, (counts.get(r.name) ?? 0) + 1));
    return [...counts.values()].filter((c) => c > 1).length;
  }, [rows]);

  const [selected, setSelected] = useState<Set<string>>(() => new Set(Array.isArray(value?.selected) ? (value.selected as string[]) : rows.map((r) => r.key)));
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

  useEffect(() => {
    onChange?.({ joinOptions, leftColumn, rightColumn, selected: Array.from(selected) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joinOptions, leftColumn, rightColumn, selected]);

  return (
    <div className={styles.joinStage}>
      <div className={styles.configSection}>
        <div className={styles.joinAnchorHeader}>
          <span className={styles.configSectionTitle}>Output anchor diagrams</span>
          <Toggletip align="bottom">
            <ToggletipButton label="Output anchor diagrams info">
              <Information size={16} />
            </ToggletipButton>
            <ToggletipContent>
              <div className={styles.joinAnchorGrid}>
                {ANCHORS.map((a) => (
                  <div key={a.id} className={styles.joinAnchorCard}>
                    <AnchorVennIcon variant={a.id} />
                    <span className={styles.joinAnchorLetter}>{a.id}</span>
                    <p className={styles.joinAnchorText}>The {a.id} output anchor {a.description}</p>
                  </div>
                ))}
              </div>
            </ToggletipContent>
          </Toggletip>
        </div>
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Join options</span>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="join-by-columns"
            labelText="Join by specific columns"
            checked={byColumns}
            onChange={(_e, { checked }) => checked && setJoinOptions('columns')}
          />
          <Checkbox
            id="join-by-position"
            labelText="Join by record position"
            checked={!byColumns}
            onChange={(_e, { checked }) => checked && setJoinOptions('position')}
          />
        </div>

        {byColumns && (
          <>
            <div>
              <div className={styles.fieldLabelRow}>
                <span className={styles.fieldLabel}>Left columns</span>
              </div>
              <Dropdown
                id="join-left-column"
                size="md"
                titleText=""
                hideLabel
                label="Select a column"
                items={MOCK_COLUMNS.map((c) => c.name)}
                selectedItem={leftColumn}
                onChange={(d: { selectedItem: string | null }) => setLeftColumn(d.selectedItem)}
              />
            </div>
            <div>
              <div className={styles.fieldLabelRow}>
                <span className={styles.fieldLabel}>Right columns</span>
              </div>
              <Dropdown
                id="join-right-column"
                size="md"
                titleText=""
                hideLabel
                label="Select a column"
                items={MOCK_COLUMNS.map((c) => c.name)}
                selectedItem={rightColumn}
                onChange={(d: { selectedItem: string | null }) => setRightColumn(d.selectedItem)}
              />
            </div>
          </>
        )}
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Columns to keep</span>

        {!(leftConnected && rightConnected) && (
          <InlineNotification
            kind="warning"
            lowContrast
            hideCloseButton
            title={
              !leftConnected && !rightConnected
                ? 'Connect the Left and Right inputs to see columns.'
                : `Connect the ${leftConnected ? 'Right' : 'Left'} input to compare columns.`
            }
          />
        )}

        {rows.length > 0 && (
          <>
            <div className={styles.appendColumnsList}>
              <div className={styles.autoColumnsListHeader}>
                <Checkbox
                  id="join-keep-select-all"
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
                    id={`join-keep-${row.key}`}
                    labelText={`${row.name} (${row.input})`}
                    hideLabel
                    checked={selected.has(row.key)}
                    onChange={() => toggleRow(row.key)}
                  />
                  <Tag type={row.input === 'Left' ? 'blue' : 'magenta'} size="sm" className={styles.appendColumnsInputTag}>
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
      </div>
    </div>
  );
}
