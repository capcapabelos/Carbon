// app/(app)/[slug]/dataprep/components/RowIdStage.tsx
// The "Row ID" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'prep-row-id' now carries empty
// sections, same pattern as prep-rank/prep-multi-row-formula). Five
// sections: the new column's name, its starting value, its data type
// (string unlocks a character-count field, integer keeps it disabled),
// where the column lands, and an optional group-by.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema, and every field here
// is local component state, not wired to the node's `properties`.

'use client';

import { useEffect, useState } from 'react';
import { Checkbox, TextInput, NumberInput, Tag } from '@carbon/react';
import { ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type DataType = 'integer' | 'string';
type Position = 'first' | 'last';

export default function RowIdStage({ value, onChange }: CustomStageProps) {
  // 1. New column name
  const [columnName, setColumnName] = useState(() => (value?.columnName as string) ?? 'RowID');

  // 2. Starting value
  const [startingValue, setStartingValue] = useState(() => (typeof value?.startingValue === 'number' ? value.startingValue : 1));

  // 3. Data type — string unlocks "number of characters" below.
  const [dataType, setDataType] = useState<DataType>(() => (value?.dataType as DataType) ?? 'integer');

  // 4. Number of characters — only meaningful (and only editable) when
  // Data type is "string".
  const [charCount, setCharCount] = useState(() => (typeof value?.charCount === 'number' ? value.charCount : 6));

  // 5. Position — last column by default.
  const [position, setPosition] = useState<Position>(() => (value?.position as Position) ?? 'last');

  // 6. Columns to group by (optional)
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
    onChange?.({ columnName, startingValue, dataType, charCount, position, groupBy: Array.from(groupBy) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columnName, startingValue, dataType, charCount, position, groupBy]);

  return (
    <div className={styles.rowIdStage}>
      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>New column name</span>
        </div>
        <TextInput
          id="row-id-column-name"
          hideLabel
          labelText="New column name"
          value={columnName}
          onChange={(e) => setColumnName(e.target.value)}
        />
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Starting value</span>
        </div>
        <NumberInput
          id="row-id-starting-value"
          hideLabel
          label="Starting value"
          value={startingValue}
          step={1}
          onChange={(_e, { value }) => setStartingValue(Number(value) || 0)}
        />
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Data type</span>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="row-id-type-integer"
            labelText="Integer"
            checked={dataType === 'integer'}
            onChange={(_e, { checked }) => checked && setDataType('integer')}
          />
          <Checkbox
            id="row-id-type-string"
            labelText="String"
            checked={dataType === 'string'}
            onChange={(_e, { checked }) => checked && setDataType('string')}
          />
        </div>
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Number of characters</span>
        </div>
        <NumberInput
          id="row-id-char-count"
          hideLabel
          label="Number of characters"
          value={charCount}
          min={1}
          step={1}
          disabled={dataType === 'integer'}
          onChange={(_e, { value }) => setCharCount(Number(value) || 1)}
        />
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Position</span>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="row-id-position-first"
            labelText="First column"
            checked={position === 'first'}
            onChange={(_e, { checked }) => checked && setPosition('first')}
          />
          <Checkbox
            id="row-id-position-last"
            labelText="Last column"
            checked={position === 'last'}
            onChange={(_e, { checked }) => checked && setPosition('last')}
          />
        </div>
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Columns to group by (optional)</span>

        <button type="button" className={styles.autoColumnsSummary} onClick={() => setGroupByOpen((v) => !v)}>
          <span>{groupBy.size} of {MOCK_COLUMNS.length} selected</span>
          {groupByOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {groupByOpen && (
          <div className={styles.autoColumnsList}>
            <div className={styles.autoColumnsListHeader}>
              <Checkbox
                id="row-id-group-by-select-all"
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
                    id={`row-id-group-by-${col.name}`}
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
