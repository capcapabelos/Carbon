// app/(app)/[slug]/dataprep/components/ExpressionStage.tsx
// The "Expression" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'prep-expression' now carries empty
// sections, same pattern as prep-auto-columns/prep-data-cleansing). The
// operator's job is "create a new column or update an existing one using an
// expression" (see operators.ts) — both paths live in ONE field: "Output
// column" is a ComboBox listing existing columns plus a pinned "+ New
// Column" entry; picking an existing column targets it for update, picking
// "+ New Column" (or just typing a name that isn't in the list —
// allowCustomValue) names a new one. "Type" alongside it only matters for
// the new-column path. The interface is modular — "Add expression" in the
// footer appends another independent block (Expression 1, Expression 2, …),
// each with its own target, formula, and column inserter.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema, "Save expression" is
// decorative, and nothing here is evaluated — inserting a column via the
// (optional) "Insert column reference" dropdown just stamps a
// `d[column_name]` token into the formula text at the cursor.

'use client';

import { useEffect, useRef, useState } from 'react';
import { ComboBox, Dropdown, TextArea, Button, IconButton } from '@carbon/react';
import { Add, TrashCan, ChevronDown, ChevronRight } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, type ColumnType } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

const TYPE_OPTIONS = Object.keys(TYPE_LABEL) as ColumnType[];
const COLUMN_NAMES = MOCK_COLUMNS.map((c) => c.name);
const NEW_COLUMN_SENTINEL = '+ New Column';
const OUTPUT_COLUMN_ITEMS = [NEW_COLUMN_SENTINEL, ...COLUMN_NAMES];

interface ExpressionBlockState {
  id: string;
  /** An existing column name (update path), a freshly typed name (create
   *  path, via allowCustomValue), or null before the user has picked. */
  outputColumn: string | null;
  columnType: ColumnType;
  formula: string;
}

export default function ExpressionStage({ value, onChange }: CustomStageProps) {
  const seedBlocks = Array.isArray(value?.blocks) ? (value.blocks as ExpressionBlockState[]) : null;

  // Per-instance counter (like DataPrepClient's own idRef/nextId), not a
  // module-level `let` — a module-scoped counter survives Fast Refresh
  // independently of this component's state, so after a few edit-triggered
  // reloads it can reset to 0 while `blocks` (already holding "expr-1",
  // "expr-2", …) doesn't, and the next "Add expression" mints a colliding
  // "expr-1" — two blocks sharing one React key, which is exactly what made
  // one card's collapse toggle appear to control every card.
  const blockSeqRef = useRef(seedBlocks?.length ?? 0);
  const createBlock = (): ExpressionBlockState => {
    blockSeqRef.current += 1;
    return { id: `expr-${blockSeqRef.current}`, outputColumn: null, columnType: 'string', formula: '' };
  };

  const [blocks, setBlocks] = useState<ExpressionBlockState[]>(() => (seedBlocks && seedBlocks.length > 0 ? seedBlocks : [createBlock()]));
  // Which cards are collapsed is transient view state, not configuration —
  // same treatment as FilterStage's editingId — so it doesn't seed from
  // `value` or get reported.
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const formulaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  useEffect(() => {
    onChange?.({ blocks });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks]);

  const updateBlock = (id: string, patch: Partial<ExpressionBlockState>) => {
    setBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  };

  const addBlock = () => setBlocks((prev) => [...prev, createBlock()]);
  const removeBlock = (id: string) => {
    setBlocks((prev) => prev.filter((b) => b.id !== id));
    setCollapsedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const toggleCollapsed = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allCollapsed = blocks.length > 0 && blocks.every((b) => collapsedIds.has(b.id));
  const toggleCollapseAll = () => {
    setCollapsedIds(allCollapsed ? new Set() : new Set(blocks.map((b) => b.id)));
  };

  // Inserts `d[column_name]` at the formula's current cursor position (or
  // appends it if the textarea isn't mounted/focused yet), then restores
  // focus with the cursor placed right after the inserted token.
  const insertColumnRef = (block: ExpressionBlockState, columnName: string) => {
    const token = `d[${columnName}]`;
    const el = formulaRefs.current[block.id];
    if (!el) {
      updateBlock(block.id, { formula: block.formula + token });
      return;
    }
    const start = el.selectionStart ?? block.formula.length;
    const end = el.selectionEnd ?? block.formula.length;
    const next = block.formula.slice(0, start) + token + block.formula.slice(end);
    updateBlock(block.id, { formula: next });
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  return (
    <div className={styles.expressionStage}>
      <div className={styles.expressionToolbar}>
        <Button kind="ghost" size="sm" onClick={toggleCollapseAll}>
          {allCollapsed ? 'Expand all' : 'Collapse all'}
        </Button>
      </div>

      {blocks.map((block, i) => {
        const isCollapsed = collapsedIds.has(block.id);
        return (
        <div key={block.id} className={styles.expressionBlock}>
          <div className={styles.expressionBlockHeader}>
            <span className={styles.configSectionTitle}>Expression {i + 1}</span>
            <div className={styles.expressionBlockHeaderActions}>
              <IconButton kind="ghost" size="sm" label={isCollapsed ? 'Expand' : 'Collapse'} onClick={() => toggleCollapsed(block.id)}>
                {isCollapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
              </IconButton>
              {blocks.length > 1 && (
                <IconButton kind="ghost" size="sm" label="Remove expression" onClick={() => removeBlock(block.id)}>
                  <TrashCan size={16} />
                </IconButton>
              )}
            </div>
          </div>

          {!isCollapsed && (
          <>
          <div className={styles.expressionColumnRow}>
            <div className={styles.fieldRow}>
              <div className={styles.fieldLabelRow}>
                <span className={styles.fieldLabel}>Output column</span>
              </div>
              <ComboBox
                id={`${block.id}-output-column`}
                titleText=""
                placeholder="Select or type a column"
                items={OUTPUT_COLUMN_ITEMS}
                allowCustomValue
                itemToElement={(item: string) =>
                  item === NEW_COLUMN_SENTINEL
                    ? <span className={styles.expressionNewColumnOption}>{item}</span>
                    : <span>{item}</span>
                }
                selectedItem={block.outputColumn}
                onChange={(d: { selectedItem?: string | null }) =>
                  updateBlock(block.id, {
                    outputColumn: !d.selectedItem || d.selectedItem === NEW_COLUMN_SENTINEL ? null : d.selectedItem,
                  })
                }
              />
            </div>

            <div className={styles.fieldRow}>
              <div className={styles.fieldLabelRow}>
                <span className={styles.fieldLabel}>Type</span>
              </div>
              <Dropdown
                id={`${block.id}-column-type`}
                size="md"
                titleText=""
                hideLabel
                label="Type"
                items={TYPE_OPTIONS}
                itemToString={(t: ColumnType | null) => (t ? TYPE_LABEL[t] : '')}
                selectedItem={block.columnType}
                onChange={(d: { selectedItem: ColumnType | null }) => updateBlock(block.id, { columnType: d.selectedItem ?? 'string' })}
              />
            </div>
          </div>

          <div className={styles.fieldRow}>
            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Insert column reference (optional)</span>
            </div>
            <Dropdown
              id={`${block.id}-insert-column`}
              size="md"
              titleText=""
              hideLabel
              label="Insert a column…"
              items={COLUMN_NAMES}
              selectedItem={null}
              onChange={(d: { selectedItem: string | null }) => {
                if (d.selectedItem) insertColumnRef(block, d.selectedItem);
              }}
            />
          </div>

          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Expression</span>
          </div>
          <TextArea
            id={`${block.id}-formula`}
            ref={(el) => { formulaRefs.current[block.id] = el; }}
            labelText="Expression"
            hideLabel
            placeholder="e.g. d[price] * d[quantity]"
            rows={6}
            className={styles.expressionFormula}
            value={block.formula}
            onChange={(e) => updateBlock(block.id, { formula: e.target.value })}
          />

          <Button kind="tertiary" size="sm">
            Save expression
          </Button>
          </>
          )}
        </div>
        );
      })}

      <div className={styles.expressionFooter}>
        <Button kind="ghost" size="md" renderIcon={Add} onClick={addBlock}>
          Add expression
        </Button>
      </div>
    </div>
  );
}
