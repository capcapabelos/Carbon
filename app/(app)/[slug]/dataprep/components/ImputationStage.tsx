// app/(app)/[slug]/dataprep/components/ImputationStage.tsx
// The "Imputation" artifact's dedicated Stage content — four sections, not
// the generic field-schema form (see nodeConfig.ts: 'prep-imputation' now
// carries empty sections, same pattern as prep-auto-columns/prep-data-
// cleansing/prep-expression): which numeric columns to fill, what counts
// as a missing value, the fill strategy, and what extra output columns to
// emit alongside the imputed data.
//
// UI only, same scope as every other artifact stage so far — the column
// list (mockSchema.ts, filtered to numeric types) is representative seed
// data, and every field here is local component state, not wired to the
// node's `properties`.

'use client';

import { useEffect, useState } from 'react';
import { Checkbox, Dropdown, TextInput, Tag } from '@carbon/react';
import { ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

const NUMERIC_COLUMNS = MOCK_COLUMNS.filter((c) => c.type === 'integer' || c.type === 'double');

type ValueToReplace = 'null' | 'custom';
type ReplaceWith = 'Average' | 'Median' | 'Mode';
const REPLACE_WITH_OPTIONS: ReplaceWith[] = ['Average', 'Median', 'Mode'];

export default function ImputationStage({ value, onChange }: CustomStageProps) {
  const [columnsOpen, setColumnsOpen] = useState(false);

  // 1. Numeric columns to impute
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

  // 2. Value to replace
  const [valueToReplace, setValueToReplace] = useState<ValueToReplace>(() => (value?.valueToReplace as ValueToReplace) ?? 'null');
  const [customValue, setCustomValue] = useState(() => (value?.customValue as string) ?? '0.0000');

  // 3. Replace with
  const [replaceWith, setReplaceWith] = useState<ReplaceWith>(() => (value?.replaceWith as ReplaceWith) ?? 'Average');

  // 4. Output options
  const [includeIndicatorColumn, setIncludeIndicatorColumn] = useState(() => Boolean(value?.includeIndicatorColumn));
  const [separateColumn, setSeparateColumn] = useState(() => Boolean(value?.separateColumn));

  useEffect(() => {
    onChange?.({
      selectedColumns: Array.from(selectedColumns), valueToReplace, customValue,
      replaceWith, includeIndicatorColumn, separateColumn,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedColumns, valueToReplace, customValue, replaceWith, includeIndicatorColumn, separateColumn]);

  return (
    <div className={styles.imputation}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Numeric columns to impute</span>

        <button type="button" className={styles.autoColumnsSummary} onClick={() => setColumnsOpen((v) => !v)}>
          <span>{selectedColumns.size} of {NUMERIC_COLUMNS.length} columns selected</span>
          {columnsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {columnsOpen && (
          <div className={styles.autoColumnsList}>
            <div className={styles.autoColumnsListHeader}>
              <Checkbox
                id="imp-select-all"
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
                    id={`imp-col-${col.name}`}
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
        <span className={styles.configSectionTitle}>Value to replace</span>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="imp-value-null"
            labelText="Null(s)"
            checked={valueToReplace === 'null'}
            onChange={(_e, { checked }) => checked && setValueToReplace('null')}
          />
          <Checkbox
            id="imp-value-custom"
            labelText="Custom"
            checked={valueToReplace === 'custom'}
            onChange={(_e, { checked }) => checked && setValueToReplace('custom')}
          />
        </div>
        {valueToReplace === 'custom' && (
          <TextInput
            id="imp-custom-value"
            hideLabel
            labelText="Custom value"
            value={customValue}
            onChange={(e) => setCustomValue(e.target.value)}
          />
        )}
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Replace with</span>
        <Dropdown
          id="imp-replace-with"
          size="md"
          titleText=""
          hideLabel
          label="Replace with"
          items={REPLACE_WITH_OPTIONS}
          selectedItem={replaceWith}
          onChange={(d: { selectedItem: ReplaceWith | null }) => setReplaceWith(d.selectedItem ?? 'Average')}
        />
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Output options</span>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="imp-output-indicator"
            labelText="Include imputed value indicator column"
            checked={includeIndicatorColumn}
            onChange={(_e, { checked }) => setIncludeIndicatorColumn(checked)}
          />
          <Checkbox
            id="imp-output-separate"
            labelText="Output imputed values as separate column"
            checked={separateColumn}
            onChange={(_e, { checked }) => setSeparateColumn(checked)}
          />
        </div>
      </div>
    </div>
  );
}
