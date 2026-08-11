// app/(app)/[slug]/dataprep/components/MultiColumnBinningStage.tsx
// The "Multi column binning" artifact's dedicated Stage content — three
// sections, not the generic field-schema form (see nodeConfig.ts:
// 'prep-multi-column-binning' now carries empty sections, same pattern as
// prep-imputation): which numeric columns to bin, how tiles are cut, and
// how many.
//
// UI only, same scope as every other artifact stage so far — the column
// list (mockSchema.ts, filtered to numeric types) is representative seed
// data, and every field here is local component state, not wired to the
// node's `properties`.

'use client';

import { useEffect, useState } from 'react';
import { Checkbox, NumberInput, Tag } from '@carbon/react';
import { ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

const NUMERIC_COLUMNS = MOCK_COLUMNS.filter((c) => c.type === 'integer' || c.type === 'double');

type TileMethod = 'equalRows' | 'equalIntervals';

export default function MultiColumnBinningStage({ value, onChange }: CustomStageProps) {
  const [columnsOpen, setColumnsOpen] = useState(false);

  // 1. Numeric columns
  const [selectedColumns, setSelectedColumns] = useState<Set<string>>(() => new Set(Array.isArray(value?.selectedColumns) ? (value.selectedColumns as string[]) : []));
  const allSelected = NUMERIC_COLUMNS.length > 0 && selectedColumns.size === NUMERIC_COLUMNS.length;
  const someSelected = selectedColumns.size > 0 && !allSelected;

  const toggleColumn = (name: string) => {
    setSelectedColumns((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };
  const toggleAll = () => {
    setSelectedColumns(allSelected ? new Set() : new Set(NUMERIC_COLUMNS.map((c) => c.name)));
  };

  // 2. Tile method
  const [tileMethod, setTileMethod] = useState<TileMethod>(() => (value?.tileMethod as TileMethod) ?? 'equalRows');

  // 3. Number of tiles
  const [tileCount, setTileCount] = useState(() => (typeof value?.tileCount === 'number' ? value.tileCount : 5));

  useEffect(() => {
    onChange?.({ selectedColumns: Array.from(selectedColumns), tileMethod, tileCount });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedColumns, tileMethod, tileCount]);

  return (
    <div className={styles.multiColumnBinning}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Numeric columns</span>
        <p className={styles.stageHint}>Select at least 1 column.</p>

        <button type="button" className={styles.autoColumnsSummary} onClick={() => setColumnsOpen((v) => !v)}>
          <span>{selectedColumns.size} of {NUMERIC_COLUMNS.length} columns selected</span>
          {columnsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {columnsOpen && (
          <div className={styles.autoColumnsList}>
            <div className={styles.autoColumnsListHeader}>
              <Checkbox
                id="mcb-select-all"
                labelText="Select all numeric columns"
                checked={allSelected}
                indeterminate={someSelected}
                onChange={toggleAll}
              />
            </div>

            <div className={styles.autoColumnsScroll}>
              {NUMERIC_COLUMNS.map((col) => (
                <div key={col.name} className={styles.autoColumnsRow}>
                  <Checkbox
                    id={`mcb-col-${col.name}`}
                    labelText={col.name}
                    checked={selectedColumns.has(col.name)}
                    onChange={() => toggleColumn(col.name)}
                  />
                  <Tag type={TYPE_TAG[col.type]} size="sm">{TYPE_LABEL[col.type]}</Tag>
                </div>
              ))}

              {NUMERIC_COLUMNS.length === 0 && (
                <p className={styles.stageHint}>No numeric columns in this input.</p>
              )}
            </div>
          </div>
        )}
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Tile method</span>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="mcb-tile-equal-rows"
            labelText="Equal rows"
            checked={tileMethod === 'equalRows'}
            onChange={(_e, { checked }) => checked && setTileMethod('equalRows')}
          />
          <Checkbox
            id="mcb-tile-equal-intervals"
            labelText="Equal intervals"
            checked={tileMethod === 'equalIntervals'}
            onChange={(_e, { checked }) => checked && setTileMethod('equalIntervals')}
          />
        </div>
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Number of tiles</span>
        <NumberInput
          id="mcb-tile-count"
          hideLabel
          label="Number of tiles"
          value={tileCount}
          min={1}
          max={1000}
          step={1}
          onChange={(_e, { value }) => setTileCount(Number(value) || 1)}
        />
        <p className={styles.stageHint}>Enter a number between 1 and 1000.</p>
      </div>
    </div>
  );
}
