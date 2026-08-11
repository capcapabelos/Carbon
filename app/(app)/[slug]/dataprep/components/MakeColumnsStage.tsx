// app/(app)/[slug]/dataprep/components/MakeColumnsStage.tsx
// The "Make columns" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'tx-make-columns' now carries
// empty sections, same pattern as every other custom-stage operator).
// Dictated as three fields: how many output columns to reshape rows into
// (NumberInput, default 2), which order to fill them in, and an optional
// group-by.
//
// "Arrange columns" (Horizontally/Vertically) is this stage's own
// explanation of standard row-major vs. column-major fill order — the
// same distinction as NumPy's reshape(order='C') vs. order='F', or how a
// grid fills left-to-right-then-down vs. top-to-bottom-then-right: not
// dictated in those words, but the standard vocabulary for "which
// direction does a 1-D sequence wrap into a 2-D grid," added as a hint the
// same way every other mutually-exclusive-mode choice in this app gets one
// (CombineStage's mode hint, ExplodeFlattenStage's Array/Struct hint).
// "Columns to group by (Optional)" reuses RankStage's own simpler (search-
// free) group-by picker — the baseline version, since no reference this
// time called for the richer search-enabled one Arrange/Unique use.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema, and every field here
// is local component state, not wired to the node's `properties`.

'use client';

import { useEffect, useState } from 'react';
import { NumberInput, Checkbox, Tag } from '@carbon/react';
import { ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type ArrangeDirection = 'horizontally' | 'vertically';

const ARRANGE_HINT: Record<ArrangeDirection, string> = {
  horizontally: 'Fills each new row left to right before moving to the next row.',
  vertically: 'Fills each new column top to bottom before moving to the next column.',
};

export default function MakeColumnsStage({ value, onChange }: CustomStageProps) {
  const [numberOfColumns, setNumberOfColumns] = useState(() => (typeof value?.numberOfColumns === 'number' ? value.numberOfColumns : 2));
  const [direction, setDirection] = useState<ArrangeDirection>(() => (value?.direction as ArrangeDirection) ?? 'horizontally');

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
    onChange?.({ numberOfColumns, direction, groupBy: Array.from(groupBy) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [numberOfColumns, direction, groupBy]);

  return (
    <div className={styles.makeColumnsStage}>
      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Number of columns</span>
        </div>
        <NumberInput
          id="make-columns-count"
          hideLabel
          label="Number of columns"
          value={numberOfColumns}
          min={1}
          step={1}
          onChange={(_e, { value }) => setNumberOfColumns(Number(value) || 1)}
        />
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Arrange columns</span>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="make-columns-arrange-horizontally"
            labelText="Horizontally"
            checked={direction === 'horizontally'}
            onChange={(_e, { checked }) => checked && setDirection('horizontally')}
          />
          <Checkbox
            id="make-columns-arrange-vertically"
            labelText="Vertically"
            checked={direction === 'vertically'}
            onChange={(_e, { checked }) => checked && setDirection('vertically')}
          />
        </div>
        <p className={styles.stageHint}>{ARRANGE_HINT[direction]}</p>
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Columns to group by (Optional)</span>

        <button type="button" className={styles.autoColumnsSummary} onClick={() => setGroupByOpen((v) => !v)}>
          <span>{groupBy.size} of {MOCK_COLUMNS.length} selected</span>
          {groupByOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {groupByOpen && (
          <div className={styles.autoColumnsList}>
            <div className={styles.autoColumnsListHeader}>
              <Checkbox
                id="make-columns-group-by-select-all"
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
                    id={`make-columns-group-by-${col.name}`}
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
