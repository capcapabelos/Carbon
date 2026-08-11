// app/(app)/[slug]/dataprep/components/FilterStage.tsx
// The "Filter" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'tx-filter' now carries empty
// sections, same pattern as every other custom-stage operator). Built
// frame-by-frame from two screenshots: Downloads/filter.png (the list
// view — its "AI description", "Select matching rows", matches
// operators.ts's own tx-filter description verbatim) and Downloads/
// filteredicion de condicion.png ("Edit condition" — the per-condition
// editor one row drills into). filter.png's own node header ("filter_12"
// + icon + ×) is ArtifactInspector's own generic panel chrome, already
// rendered by the shell for every operator — not reproduced here; this
// component only owns the body below it.
//
// Two views, toggled by local `editingId` state (same idea as UnionStage's
// manual-configuration sub-view, not a new architectural pattern): the
// list view ("Filter if [All/Any] conditions are met" + each condition as
// a one-line clickable summary + "Add condition") and the edit view (one
// condition's Column/Operator/Enter value(s), reached by clicking a row).
// The list view's "↕" button (@carbon/icons-react's ArrowsVertical, the
// closest icon match to the screenshot's glyph) toggles Move up/down
// controls on each row — the screenshot shows the icon but not what
// expanding it reveals, so this is an inferred behavior, not a confirmed
// one, flagged here the same way XmlParseStage flagged its own inferred
// "Specify child" field.
//
// The "UI | <>" switcher in the edit view is Carbon's own ContentSwitcher
// (same primitive CombineStage's mode switcher already established) toggling
// between the screenshot's own Column/Operator/Value form and a raw-
// expression escape hatch — reusing ExpressionStage's own monospace
// textarea styling (.expressionFormula) rather than inventing a second
// code-input look.
//
// The Operator list and per-type restriction are this stage's own
// synthesis, grounded the same way every previous stage's type filter has
// been: what the underlying engine would actually accept. Equals/Does not
// equal apply to every type; Contains/Does not contain/Starts with/Ends
// with are string-only (LIKE-family predicates); Greater/less-than
// (-or-equal) are numeric-only (`integer`/`double` — comparing text
// lexicographically isn't what a filter builder means by "greater than");
// Is one of/Is not one of and Is null/Is not null apply to every type.
// `unknown`-typed columns (raw_metadata, preferences — same stand-in
// JsonParseStage/ExplodeFlattenStage already established for not-yet-typed
// payloads) only offer Is null/Is not null, since nothing else is safe to
// assume about an untyped value.
//
// "Enter value(s)" in the screenshot is a "Type or select" combo — that
// implies a real backing list of the column's own distinct values, which
// doesn't exist in this mock-only pass (MOCK_COLUMNS has no data rows, just
// a name+type per column). Rather than fabricate a fake values list for a
// combo to select from, multi-value entry (Is one of/Is not one of) is a
// plain comma-separated TextInput — the same primitive TextToColumnsStage's
// "Delimiters" field already established for exactly this reason. Boolean
// columns get a true/false Dropdown instead of free text; numeric columns
// get a NumberInput; everything else gets a plain TextInput. Is null/Is not
// null need no value at all.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema; nothing here filters
// real rows. The operator's own two output ports (True/False — matched
// rows vs. unmatched rows, the industry-standard shape for a Filter tool,
// e.g. Alteryx's Filter tool) were added to operators.ts's own tx-filter
// entry (`outputs: ['True', 'False']`) as this pass's first step, ahead of
// this component — PrepCanvas already draws N named output ports generically
// off any operator's `outputs` array (the same mechanism prep-create-
// samples's Estimation/Validation/Holdout and join-join's L/J/R already
// use), so no canvas changes were needed beyond that one array.

'use client';

import { useEffect, useRef, useState } from 'react';
import { ContentSwitcher, Switch, Dropdown, TextInput, NumberInput, TextArea, Button, IconButton } from '@carbon/react';
import { Add, ArrowsVertical, ArrowUp, ArrowDown, TrashCan, Close } from '@carbon/icons-react';
import { MOCK_COLUMNS, type ColumnType } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type Combinator = 'All' | 'Any';
type FilterMode = 'ui' | 'code';

type FilterOperator =
  | 'equals' | 'not-equals'
  | 'contains' | 'not-contains' | 'starts-with' | 'ends-with'
  | 'greater-than' | 'gte' | 'less-than' | 'lte'
  | 'is-one-of' | 'is-not-one-of'
  | 'is-null' | 'is-not-null';

const OPERATOR_LABEL: Record<FilterOperator, string> = {
  equals: 'Equals',
  'not-equals': 'Does not equal',
  contains: 'Contains',
  'not-contains': 'Does not contain',
  'starts-with': 'Starts with',
  'ends-with': 'Ends with',
  'greater-than': 'Greater than',
  gte: 'Greater than or equal to',
  'less-than': 'Less than',
  lte: 'Less than or equal to',
  'is-one-of': 'Is one of',
  'is-not-one-of': 'Is not one of',
  'is-null': 'Is null',
  'is-not-null': 'Is not null',
};

const OPERATORS_BY_TYPE: Record<ColumnType, FilterOperator[]> = {
  string: ['equals', 'not-equals', 'contains', 'not-contains', 'starts-with', 'ends-with', 'is-one-of', 'is-not-one-of', 'is-null', 'is-not-null'],
  integer: ['equals', 'not-equals', 'greater-than', 'gte', 'less-than', 'lte', 'is-one-of', 'is-not-one-of', 'is-null', 'is-not-null'],
  double: ['equals', 'not-equals', 'greater-than', 'gte', 'less-than', 'lte', 'is-one-of', 'is-not-one-of', 'is-null', 'is-not-null'],
  boolean: ['equals', 'not-equals', 'is-null', 'is-not-null'],
  unknown: ['is-null', 'is-not-null'],
};

const NO_VALUE_OPERATORS: FilterOperator[] = ['is-null', 'is-not-null'];
const MULTI_VALUE_OPERATORS: FilterOperator[] = ['is-one-of', 'is-not-one-of'];

interface FilterCondition {
  id: string;
  column: string | null;
  operator: FilterOperator;
  value: string;
  mode: FilterMode;
  code: string;
}

function columnType(name: string | null): ColumnType | null {
  return MOCK_COLUMNS.find((c) => c.name === name)?.type ?? null;
}

function summarize(cond: FilterCondition): string {
  if (cond.mode === 'code') return cond.code || 'Set condition';
  if (!cond.column) return 'Set condition';
  const label = OPERATOR_LABEL[cond.operator].toLowerCase();
  if (NO_VALUE_OPERATORS.includes(cond.operator)) return `${cond.column} ${label}`;
  if (MULTI_VALUE_OPERATORS.includes(cond.operator)) {
    const n = cond.value.split(',').map((v) => v.trim()).filter(Boolean).length;
    return n > 0 ? `${cond.column} ${label} ${n} value${n === 1 ? '' : 's'}` : `${cond.column} ${label} …`;
  }
  return cond.value ? `${cond.column} ${label} "${cond.value}"` : `${cond.column} ${label} …`;
}

export default function FilterStage({ value, onChange }: CustomStageProps) {
  const seedConditions = Array.isArray(value?.conditions) ? (value.conditions as FilterCondition[]) : null;
  const rowSeqRef = useRef(seedConditions?.length ?? 0);
  const newCondition = (): FilterCondition => {
    rowSeqRef.current += 1;
    return { id: `cond-${rowSeqRef.current}`, column: null, operator: 'equals', value: '', mode: 'ui', code: '' };
  };

  const [combinator, setCombinator] = useState<Combinator>(() => (value?.combinator as Combinator) ?? 'All');
  const [conditions, setConditions] = useState<FilterCondition[]>(() => (seedConditions && seedConditions.length > 0 ? seedConditions : [newCondition()]));
  // editingId/reorderMode are transient UI navigation state (which
  // condition's editor is open, whether the reorder controls show) — not
  // part of the operator's configuration, so they don't seed from `value`
  // or get reported through onChange.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [reorderMode, setReorderMode] = useState(false);

  const updateCondition = (id: string, patch: Partial<FilterCondition>) => {
    setConditions((prev) => prev.map((c) => {
      if (c.id !== id) return c;
      const next = { ...c, ...patch };
      if ('column' in patch) {
        const type = columnType(next.column);
        const valid = type ? OPERATORS_BY_TYPE[type] : OPERATORS_BY_TYPE.string;
        if (!valid.includes(next.operator)) next.operator = valid[0];
      }
      return next;
    }));
  };
  const addCondition = () => {
    const row = newCondition();
    setConditions((prev) => [...prev, row]);
    setEditingId(row.id);
  };
  const removeCondition = (id: string) => {
    setConditions((prev) => prev.filter((c) => c.id !== id));
    setEditingId(null);
  };
  const moveCondition = (id: string, dir: -1 | 1) => {
    setConditions((prev) => {
      const i = prev.findIndex((c) => c.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = prev.slice();
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };

  useEffect(() => {
    onChange?.({ combinator, conditions });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [combinator, conditions]);

  const editing = conditions.find((c) => c.id === editingId) ?? null;

  if (editing) {
    const type = columnType(editing.column);
    const operators = type ? OPERATORS_BY_TYPE[type] : [];
    const showValue = editing.column && !NO_VALUE_OPERATORS.includes(editing.operator);
    const isMulti = MULTI_VALUE_OPERATORS.includes(editing.operator);

    return (
      <div className={styles.filterStage}>
        <div className={styles.filterEditHeader}>
          <span className={styles.configSectionTitle}>Edit condition</span>
          <div className={styles.filterEditHeaderActions}>
            <ContentSwitcher
              size="sm"
              selectedIndex={editing.mode === 'ui' ? 0 : 1}
              onChange={({ index }) => updateCondition(editing.id, { mode: index === 0 ? 'ui' : 'code' })}
            >
              <Switch name="ui" text="UI" />
              <Switch name="code" text="<>" />
            </ContentSwitcher>
            <IconButton kind="ghost" size="sm" label="Back to conditions" onClick={() => setEditingId(null)}>
              <Close size={16} />
            </IconButton>
          </div>
        </div>

        {editing.mode === 'ui' ? (
          <div className={styles.configSection}>
            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Column</span>
            </div>
            <Dropdown
              id={`filter-column-${editing.id}`}
              size="md"
              titleText=""
              hideLabel
              label="Select a column"
              items={MOCK_COLUMNS.map((c) => c.name)}
              selectedItem={editing.column}
              onChange={(d: { selectedItem: string | null }) => updateCondition(editing.id, { column: d.selectedItem })}
            />

            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Operator</span>
            </div>
            <Dropdown
              id={`filter-operator-${editing.id}`}
              size="md"
              titleText=""
              hideLabel
              label="Select an operator"
              disabled={!editing.column}
              items={operators}
              itemToString={(op: FilterOperator | null) => (op ? OPERATOR_LABEL[op] : '')}
              selectedItem={editing.operator}
              onChange={(d: { selectedItem: FilterOperator | null }) => d.selectedItem && updateCondition(editing.id, { operator: d.selectedItem })}
            />

            {showValue && (
              <>
                <div className={styles.fieldLabelRow}>
                  <span className={styles.fieldLabel}>Enter value(s)</span>
                </div>
                {isMulti ? (
                  <TextInput
                    id={`filter-value-${editing.id}`}
                    hideLabel
                    labelText="Enter value(s)"
                    placeholder="Comma-separated, e.g. US, CA, MX"
                    value={editing.value}
                    onChange={(e) => updateCondition(editing.id, { value: e.target.value })}
                  />
                ) : type === 'boolean' ? (
                  <Dropdown
                    id={`filter-value-${editing.id}`}
                    size="md"
                    titleText=""
                    hideLabel
                    label="Select a value"
                    items={['true', 'false']}
                    selectedItem={editing.value || null}
                    onChange={(d: { selectedItem: string | null }) => updateCondition(editing.id, { value: d.selectedItem ?? '' })}
                  />
                ) : type === 'integer' || type === 'double' ? (
                  <NumberInput
                    id={`filter-value-${editing.id}`}
                    hideLabel
                    label="Enter a value"
                    value={editing.value === '' ? 0 : Number(editing.value)}
                    onChange={(_e, { value }) => updateCondition(editing.id, { value: String(value ?? 0) })}
                  />
                ) : (
                  <TextInput
                    id={`filter-value-${editing.id}`}
                    hideLabel
                    labelText="Enter a value"
                    placeholder="Type or select"
                    value={editing.value}
                    onChange={(e) => updateCondition(editing.id, { value: e.target.value })}
                  />
                )}
              </>
            )}
          </div>
        ) : (
          <div className={styles.configSection}>
            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Expression</span>
            </div>
            <TextArea
              id={`filter-code-${editing.id}`}
              className={styles.expressionFormula}
              hideLabel
              labelText="Expression"
              placeholder="e.g. age > 30 AND country = 'US'"
              value={editing.code}
              onChange={(e) => updateCondition(editing.id, { code: e.target.value })}
            />
          </div>
        )}

        <IconButton kind="ghost" size="md" label="Delete condition" className={styles.filterDeleteButton} onClick={() => removeCondition(editing.id)}>
          <TrashCan size={16} />
        </IconButton>
      </div>
    );
  }

  return (
    <div className={styles.filterStage}>
      <div className={styles.configSection}>
        <div className={styles.filterCombinatorRow}>
          <span>Filter if</span>
          <Dropdown
            id="filter-combinator"
            size="sm"
            titleText=""
            hideLabel
            label="All"
            items={['All', 'Any'] as Combinator[]}
            selectedItem={combinator}
            onChange={(d: { selectedItem: Combinator | null }) => setCombinator(d.selectedItem ?? 'All')}
          />
          <span>conditions are met</span>
        </div>

        <div className={styles.filterConditionsList}>
          {conditions.map((cond) => (
            <div key={cond.id} className={styles.filterConditionRow}>
              <button type="button" className={styles.filterConditionSummary} onClick={() => setEditingId(cond.id)}>
                <span className={styles.filterConditionBullet} />
                {summarize(cond)}
              </button>
              {reorderMode && (
                <div className={styles.filterConditionReorder}>
                  <IconButton kind="ghost" size="sm" label="Move up" disabled={conditions.indexOf(cond) === 0} onClick={() => moveCondition(cond.id, -1)}>
                    <ArrowUp size={16} />
                  </IconButton>
                  <IconButton kind="ghost" size="sm" label="Move down" disabled={conditions.indexOf(cond) === conditions.length - 1} onClick={() => moveCondition(cond.id, 1)}>
                    <ArrowDown size={16} />
                  </IconButton>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className={styles.filterAddRow}>
          <Button kind="ghost" size="sm" renderIcon={Add} onClick={addCondition}>
            Add condition
          </Button>
          <IconButton kind={reorderMode ? 'secondary' : 'ghost'} size="sm" label="Reorder conditions" onClick={() => setReorderMode((v) => !v)}>
            <ArrowsVertical size={16} />
          </IconButton>
        </div>
      </div>
    </div>
  );
}
