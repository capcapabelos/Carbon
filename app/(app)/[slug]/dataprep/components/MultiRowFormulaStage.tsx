// app/(app)/[slug]/dataprep/components/MultiRowFormulaStage.tsx
// The "Multi row formula" artifact's dedicated Stage content — not the
// generic field-schema form (see nodeConfig.ts: 'prep-multi-row-formula'
// now carries empty sections, same pattern as prep-expression/prep-multi-
// column-binning). The operator's job is "create a new column or update an
// existing one using an expression that references multiple rows" (see
// operators.ts), so the target picker mirrors ExpressionStage's own
// update/create split, but as an explicit mode toggle (two checks) rather
// than one combobox — this operator also needs a row window and a group-by,
// which ExpressionStage's simpler per-row formula doesn't.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema, "Save" is decorative,
// and nothing here is evaluated.

'use client';

import { useEffect, useState } from 'react';
import { Checkbox, Dropdown, TextInput, NumberInput, TextArea, Button, Tag } from '@carbon/react';
import { ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG, type ColumnType } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

const TYPE_OPTIONS = Object.keys(TYPE_LABEL) as ColumnType[];
const COLUMN_NAMES = MOCK_COLUMNS.map((c) => c.name);

type Mode = 'update' | 'create';

const NON_EXISTENT_ROW_OPTIONS = ['0', 'Empty', 'Null', 'Set to values of closest valid row'] as const;
type NonExistentRowValue = (typeof NON_EXISTENT_ROW_OPTIONS)[number];

export default function MultiRowFormulaStage({ value, onChange }: CustomStageProps) {
  // 1. Update existing column / Create new column
  const [mode, setMode] = useState<Mode>(() => (value?.mode as Mode) ?? 'update');

  // 2. Target — existing column (update) or name + type (create) — plus
  // number of rows, shared by both modes.
  const [outputColumn, setOutputColumn] = useState<string | null>(() => (value?.outputColumn as string) ?? null);
  const [newColumnName, setNewColumnName] = useState(() => (value?.newColumnName as string) ?? 'NewColumn');
  const [newColumnType, setNewColumnType] = useState<ColumnType>(() => (value?.newColumnType as ColumnType) ?? 'string');
  const [numberOfRows, setNumberOfRows] = useState(() => (typeof value?.numberOfRows === 'number' ? value.numberOfRows : 1));

  // 3. Expression card — just the formula + Save this time (no output/type/
  // insert-column fields — those live in the section above instead).
  const [formula, setFormula] = useState(() => (value?.formula as string) ?? '');

  // 4. Value for non-existent rows
  const [nonExistentRowValue, setNonExistentRowValue] = useState<NonExistentRowValue>(() => (value?.nonExistentRowValue as NonExistentRowValue) ?? '0');

  // 5. Group by — every input column, regardless of type.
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
    onChange?.({
      mode, outputColumn, newColumnName, newColumnType, numberOfRows,
      formula, nonExistentRowValue, groupBy: Array.from(groupBy),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, outputColumn, newColumnName, newColumnType, numberOfRows, formula, nonExistentRowValue, groupBy]);

  return (
    <div className={styles.multiRowFormula}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Target</span>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="mrf-mode-update"
            labelText="Update existing column"
            checked={mode === 'update'}
            onChange={(_e, { checked }) => checked && setMode('update')}
          />
          <Checkbox
            id="mrf-mode-create"
            labelText="Create new column"
            checked={mode === 'create'}
            onChange={(_e, { checked }) => checked && setMode('create')}
          />
        </div>

        {mode === 'update' ? (
          <div className={styles.fieldRow}>
            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Output column</span>
            </div>
            <Dropdown
              id="mrf-output-column"
              size="md"
              titleText=""
              hideLabel
              label="Select a column to update"
              items={COLUMN_NAMES}
              selectedItem={outputColumn}
              onChange={(d: { selectedItem: string | null }) => setOutputColumn(d.selectedItem)}
            />
          </div>
        ) : (
          <div className={styles.expressionColumnRow}>
            <div className={styles.fieldRow}>
              <div className={styles.fieldLabelRow}>
                <span className={styles.fieldLabel}>Output column</span>
              </div>
              <TextInput
                id="mrf-new-column-name"
                hideLabel
                labelText="New column name"
                value={newColumnName}
                onChange={(e) => setNewColumnName(e.target.value)}
              />
            </div>
            <div className={styles.fieldRow}>
              <div className={styles.fieldLabelRow}>
                <span className={styles.fieldLabel}>Type</span>
              </div>
              <Dropdown
                id="mrf-new-column-type"
                size="md"
                titleText=""
                hideLabel
                label="Type"
                items={TYPE_OPTIONS}
                itemToString={(t: ColumnType | null) => (t ? TYPE_LABEL[t] : '')}
                selectedItem={newColumnType}
                onChange={(d: { selectedItem: ColumnType | null }) => setNewColumnType(d.selectedItem ?? 'string')}
              />
            </div>
          </div>
        )}

        <div className={styles.fieldRow}>
          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Number of rows</span>
          </div>
          <NumberInput
            id="mrf-number-of-rows"
            hideLabel
            label="Number of rows"
            value={numberOfRows}
            min={1}
            step={1}
            onChange={(_e, { value }) => setNumberOfRows(Number(value) || 1)}
          />
        </div>
      </div>

      <div className={styles.expressionBlock}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Expression</span>
        </div>
        <TextArea
          id="mrf-formula"
          labelText="Expression"
          hideLabel
          placeholder="e.g. avg(d[revenue]) over the trailing window"
          rows={6}
          className={styles.expressionFormula}
          value={formula}
          onChange={(e) => setFormula(e.target.value)}
        />
        <Button kind="tertiary" size="sm">
          Save
        </Button>
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Values for non-existent rows</span>
        <p className={styles.stageHint}>
          Sets the value to be used in the calculation if no row is selected by your expression.
        </p>
        <Dropdown
          id="mrf-non-existent-rows"
          size="md"
          titleText=""
          hideLabel
          label="Value for non-existent rows"
          items={[...NON_EXISTENT_ROW_OPTIONS]}
          selectedItem={nonExistentRowValue}
          onChange={(d: { selectedItem: NonExistentRowValue | null }) => setNonExistentRowValue(d.selectedItem ?? '0')}
        />
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Group by</span>

        <button type="button" className={styles.autoColumnsSummary} onClick={() => setGroupByOpen((v) => !v)}>
          <span>{groupBy.size} of {MOCK_COLUMNS.length} selected</span>
          {groupByOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {groupByOpen && (
          <div className={styles.autoColumnsList}>
            <div className={styles.autoColumnsListHeader}>
              <Checkbox
                id="mrf-group-by-select-all"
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
                    id={`mrf-group-by-${col.name}`}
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
