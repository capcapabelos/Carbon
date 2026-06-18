'use client';

// components/workspace/tabs/pipelines/rightRail/ConfigureExpectationsPopover.tsx
// Floating "Data expectations" panel — sibling of ConfigureWriteModePopover.
// Mounts via portal to the LEFT of the rail so it sits over the canvas
// instead of unfurling inside the sidebar.
//
// Each draft expectation is a card: header (label + help tooltip +
// invalid indicator + remove) → Error behavior (Fail/Warn) → a
// type-specific editor:
//   · primary_key      → ExpectationColumnsPicker (chips + reorder)
//   · row_level        → boolean expression input
//   · row_count        → min / max range
//   · value_is_one_of  → column select + allowed-values list
//   · value_is_not_null→ column select
//
// Staging: the draft list rides local state. Apply commits it in one
// `onApply(draft)` (→ canvas spec auto-save); Cancel / outside-click /
// Escape close without touching persisted state. Nested portalled menus
// (add-type `[data-exp-menu]`, error-behavior `[data-eb-menu]`, column
// dropdown `[data-exp-col-menu]`) are escape-hatched from the outside-
// click ladder.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ExternalLink, Plus, Trash2, HelpCircle, AlertCircle, Check } from 'lucide-react';
import Tooltip from '@/components/ui/Tooltip';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import PipelineConditionInput, { ExpressionForm } from '../PipelineConditionInput';
import { getExpression } from '@/lib/pipelines/expressions/catalog';
import {
  EXPECTATION_CATALOG,
  ERROR_BEHAVIORS,
  expectationLabel,
  expectationEntry,
  expectationValid,
  makeExpectation,
  serializeExpectations,
  expectationsValid,
  type DataExpectation,
  type ExpectationType,
  type ExpectationErrorBehavior,
} from '@/lib/pipelines/dataExpectations';
import { ExpectationColumnsPicker } from './ExpectationColumnsPicker';
import styles from './configureExpectationsPopover.module.css';

interface Props {
  open: boolean;
  anchorEl: HTMLElement | null;
  initialExpectations: DataExpectation[];
  columns: SchemaColumn[];
  columnsLoading?: boolean;
  onApply: (next: DataExpectation[]) => void;
  onClose: () => void;
}

const POPOVER_WIDTH = 460;
const POPOVER_MAX_HEIGHT = 600;
const MENU_WIDTH = 320;
// First-frame fallback before the menu has measured itself (offsetHeight
// takes over once mounted). ~6 two-line items.
const MENU_EST_HEIGHT = 340;
const GAP = 12;

export function ConfigureExpectationsPopover({
  open, anchorEl, initialExpectations, columns, columnsLoading, onApply, onClose,
}: Props) {
  const columnNames = columns.map((c) => c.name);

  const [draft, setDraft] = useState<DataExpectation[]>(initialExpectations);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);

  const popoverRef = useRef<HTMLDivElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current) setDraft(initialExpectations);
    wasOpenRef.current = open;
  }, [open, initialExpectations]);

  const updatePos = useCallback(() => {
    if (!anchorEl) return;
    const btnRect = anchorEl.getBoundingClientRect();
    const railEl = anchorEl.closest('[data-rail-host]') as HTMLElement | null;
    const railRect = railEl?.getBoundingClientRect();
    const anchorLeft = railRect ? railRect.left : btnRect.left;
    let left = anchorLeft - POPOVER_WIDTH - GAP;
    if (left < 12) left = 12;
    // Sit higher than the trigger and leave a generous bottom margin so
    // the recursive condition tree + its nested dropdowns have room
    // below before they'd reach the screen edge.
    const BOTTOM_MARGIN = 96;
    let top = btnRect.top - 120;
    if (top + POPOVER_MAX_HEIGHT > window.innerHeight - BOTTOM_MARGIN) {
      top = Math.max(12, window.innerHeight - POPOVER_MAX_HEIGHT - BOTTOM_MARGIN);
    }
    if (top < 12) top = 12;
    setPos({ top, left });
  }, [anchorEl]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
    const onSR = () => updatePos();
    window.addEventListener('scroll', onSR, true);
    window.addEventListener('resize', onSR);
    return () => {
      window.removeEventListener('scroll', onSR, true);
      window.removeEventListener('resize', onSR);
    };
  }, [open, updatePos]);

  useEffect(() => {
    if (!open) return;
    const NESTED = '[data-exp-menu],[data-eb-menu],[data-exp-col-menu],[data-cond-tri]';
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popoverRef.current?.contains(t)) return;
      if (anchorEl?.contains(t)) return;
      if (t instanceof Element && t.closest(NESTED)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector(NESTED)) return;
      onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, anchorEl, onClose]);

  // ── Add-type menu plumbing ──────────────────────────────
  const updateMenuPos = useCallback(() => {
    const el = addBtnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    let left = r.left;
    if (left + MENU_WIDTH > window.innerWidth - 12) left = window.innerWidth - 12 - MENU_WIDTH;
    if (left < 12) left = 12;
    // Default below; flip above the trigger when the menu would overflow
    // the viewport bottom and there's more room above than below.
    const GAP_M = 4;
    const menuH = menuRef.current?.offsetHeight ?? MENU_EST_HEIGHT;
    const below = window.innerHeight - r.bottom;
    const top = below < menuH + 12 && r.top > below
      ? Math.max(12, r.top - menuH - GAP_M)
      : r.bottom + GAP_M;
    setMenuPos({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    updateMenuPos();
    const onSR = () => updateMenuPos();
    window.addEventListener('scroll', onSR, true);
    window.addEventListener('resize', onSR);
    return () => {
      window.removeEventListener('scroll', onSR, true);
      window.removeEventListener('resize', onSR);
    };
  }, [menuOpen, updateMenuPos]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t)) return;
      if (addBtnRef.current?.contains(t)) return;
      setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  useEffect(() => { if (!open) setMenuOpen(false); }, [open]);

  if (!open || !pos || typeof document === 'undefined') return null;

  const addExpectation = (type: ExpectationType) => {
    setDraft((d) => [...d, makeExpectation(type, columnNames)]);
    setMenuOpen(false);
  };
  const patchExpectation = (id: string, patch: Record<string, unknown>) =>
    setDraft((d) => d.map((e) => (e.id === id ? ({ ...e, ...patch } as DataExpectation) : e)));
  const removeExpectation = (id: string) =>
    setDraft((d) => d.filter((e) => e.id !== id));

  const dirty =
    serializeExpectations(draft) !== serializeExpectations(initialExpectations)
    && expectationsValid(draft);

  return <>{createPortal(
    <div
      ref={popoverRef}
      className={styles.popover}
      style={{ top: pos.top, left: pos.left, width: POPOVER_WIDTH }}
      role="dialog"
      aria-label="Configure output dataset data expectations"
    >
      <div className={styles.body}>
        <div className={styles.header}>
          <span className={styles.title}>Data expectations</span>
          <button type="button" className={styles.docsBtn} title="Open docs (coming soon)" aria-label="Open data-expectations docs">
            <ExternalLink size={12} />
          </button>
        </div>

        <p className={styles.description}>
          Expectations on output datasets can be used as checks to enforce
          pipeline stability. If checks fail during a dataset build, the build
          will fail in order to save time and resources and prevent downstream
          data issues.
        </p>

        {draft.length > 0 && (
          <div className={styles.list}>
            {draft.map((exp) => {
              const valid = expectationValid(exp);
              return (
                <div key={exp.id} className={styles.rowCard}>
                  <div className={styles.rowHead}>
                    <div className={styles.rowTitleRow}>
                      <span className={styles.rowLabel}>{expectationLabel(exp.type)}</span>
                      <Tooltip content={expectationEntry(exp.type)?.description ?? ''} placement="top">
                        <span className={styles.helpIcon}><HelpCircle size={13} /></span>
                      </Tooltip>
                    </div>
                    <div className={styles.rowActions}>
                      {!valid && (
                        <Tooltip content="This expectation is incomplete" placement="top">
                          <span className={styles.errIndicator}><AlertCircle size={14} /></span>
                        </Tooltip>
                      )}
                      <button
                        type="button"
                        className={styles.removeBtn}
                        onClick={() => removeExpectation(exp.id)}
                        aria-label="Remove expectation"
                        title="Remove expectation"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  <div className={styles.ebRow}>
                    <span className={styles.ebLabel}>Error behavior</span>
                    <ErrorBehaviorSelect
                      value={exp.errorBehavior}
                      onChange={(v) => patchExpectation(exp.id, { errorBehavior: v })}
                    />
                  </div>

                  <ExpectationEditor
                    exp={exp}
                    columns={columns}
                    columnNames={columnNames}
                    columnsLoading={columnsLoading}
                    onPatch={(patch) => patchExpectation(exp.id, patch)}
                  />
                </div>
              );
            })}
          </div>
        )}

        <div className={styles.addRow}>
          <button
            ref={addBtnRef}
            type="button"
            className={`${styles.addBtn} ${menuOpen ? styles.addBtnOpen : ''}`}
            onClick={() => setMenuOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <Plus size={14} />
            <span>Add data expectation</span>
            <ChevronDown size={13} className={`${styles.addCaret} ${menuOpen ? styles.addCaretFlipped : ''}`} />
          </button>
        </div>
      </div>

      <div className={styles.footer}>
        <button
          type="button"
          className={styles.applyBtn}
          disabled={!dirty}
          onClick={() => { onApply(draft); onClose(); }}
        >
          Apply
        </button>
        <button type="button" className={styles.cancelBtn} onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>,
    document.body,
  )}{menuOpen && menuPos && createPortal(
    <div
      ref={menuRef}
      className={styles.menu}
      data-exp-menu
      role="menu"
      aria-label="Expectation types"
      style={{ top: menuPos.top, left: menuPos.left, width: MENU_WIDTH }}
    >
      {EXPECTATION_CATALOG.filter((e) => !e.hidden).map((e) => (
        <button
          key={e.value}
          type="button"
          role="menuitem"
          className={styles.menuItem}
          onClick={() => addExpectation(e.value)}
        >
          <span className={styles.menuItemLabel}>{e.label}</span>
          <span className={styles.menuItemDesc}>{e.description}</span>
        </button>
      ))}
    </div>,
    document.body,
  )}</>;
}

// ── Error behavior (Fail / Warn) — compact portalled dropdown ───────
function ErrorBehaviorSelect({
  value, onChange,
}: { value: ExpectationErrorBehavior; onChange: (v: ExpectationErrorBehavior) => void }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const update = useCallback(() => {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 4, left: r.left });
  }, []);
  useLayoutEffect(() => { if (open) update(); }, [open, update]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const current = ERROR_BEHAVIORS.find((b) => b.value === value) ?? ERROR_BEHAVIORS[0];

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`${styles.ebTrigger} ${open ? styles.ebTriggerOpen : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span>{current.label}</span>
        <ChevronDown size={13} className={`${styles.addCaret} ${open ? styles.addCaretFlipped : ''}`} />
      </button>
      {open && pos && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          className={styles.ebMenu}
          data-eb-menu
          role="listbox"
          style={{ top: pos.top, left: pos.left }}
        >
          {ERROR_BEHAVIORS.map((b) => (
            <button
              key={b.value}
              type="button"
              role="option"
              aria-selected={b.value === value}
              className={styles.ebItem}
              onClick={() => { onChange(b.value); setOpen(false); }}
            >
              <span className={styles.ebItemTop}>
                <span className={styles.ebItemLabel}>{b.label}</span>
                {b.value === value && <Check size={13} className={styles.ebCheck} />}
              </span>
              <span className={styles.ebItemDesc}>{b.description}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

// ── Per-type editor ────────────────────────────────────────────────
function ExpectationEditor({
  exp, columns, columnNames, columnsLoading, onPatch,
}: {
  exp: DataExpectation;
  columns: SchemaColumn[];
  columnNames: string[];
  columnsLoading?: boolean;
  onPatch: (patch: Record<string, unknown>) => void;
}) {
  if (
    exp.type === 'primary_key'
    || exp.type === 'value_is_not_null'
    || exp.type === 'floats_and_doubles_are_not_nan'
  ) {
    return (
      <ExpectationColumnsPicker
        available={columns}
        loading={columnsLoading}
        selected={exp.columns}
        onChange={(cols) => onPatch({ columns: cols })}
      />
    );
  }

  if (exp.type === 'row_level') {
    // Reuse the splits tri-menu (Value / Columns / Expressions),
    // boolean-restricted: Value locked to True/False, Columns filtered
    // to boolean columns, Expressions = the shared catalog. `portal`
    // lifts its popover out of this card's clipped container.
    // `externalExpressionForm` keeps the picked expression's param form
    // OUT of the popover — it's rendered inline in the card below, so
    // the conditions section reads as labeled Left / Right / Conditions
    // slots (recursive, also portalled).
    const cond = exp.condition;
    const exprDef = cond?.kind === 'expression' ? getExpression(cond.expressionId) : null;
    return (
      <div className={styles.condBlock}>
        <div className={styles.blockLabel}>
          Expectation condition <span className={styles.required}>*</span>
        </div>
        <PipelineConditionInput
          portal
          externalExpressionForm
          value={cond}
          onChange={(next) => onPatch({ condition: next })}
          columns={columns}
          placeholder="Column, expression, or value"
          defaultBaseType="Boolean"
          typeLocked
          acceptableCompatGroups={['boolean']}
          expressionReturnTypes={['boolean']}
        />
        {cond?.kind === 'expression' && exprDef && (
          <ExpressionForm
            def={exprDef}
            args={cond.args}
            columns={columns}
            hideHeader
            portal
            inline
            onChangeArgs={(args) => onPatch({ condition: { ...cond, args } })}
            onSwap={() => onPatch({ condition: null })}
          />
        )}
      </div>
    );
  }

  if (exp.type === 'row_count') {
    return (
      <div className={styles.editor}>
        <div className={styles.condBlock}>
          <span className={styles.blockLabel}>Min row count</span>
          <input
            type="number"
            className={styles.numInputWide}
            placeholder="0"
            value={exp.min ?? ''}
            onChange={(e) => onPatch({ min: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </div>
        <div className={styles.condBlock}>
          <span className={styles.blockLabel}>Max row count</span>
          <input
            type="number"
            className={styles.numInputWide}
            placeholder="∞"
            value={exp.max ?? ''}
            onChange={(e) => onPatch({ max: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </div>
      </div>
    );
  }

  // value_is_one_of — single column select + allowed-values list.
  return (
    <div className={styles.editor}>
      <div className={styles.fieldRow}>
        <span className={styles.fieldLabel}>Column</span>
        <select
          className={styles.colSelect}
          value={exp.column}
          onChange={(e) => onPatch({ column: e.target.value })}
        >
          <option value="" disabled>
            {columnNames.length ? 'Select column…' : 'No columns'}
          </option>
          {columnNames.map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </select>
      </div>
      <ValueListEditor values={exp.values} onCommit={(values) => onPatch({ values })} />
    </div>
  );
}

// Comma-separated values editor — holds raw text locally, commits a
// parsed/trimmed array on blur or Enter (avoids parsing-on-keystroke
// jank that would eat trailing commas / spaces).
function ValueListEditor({
  values, onCommit,
}: { values: string[]; onCommit: (v: string[]) => void }) {
  const [text, setText] = useState(values.join(', '));
  useEffect(() => { setText(values.join(', ')); }, [values]);
  const commit = () => onCommit(text.split(',').map((s) => s.trim()).filter(Boolean));
  return (
    <input
      className={styles.codeInput}
      placeholder="value1, value2, …"
      value={text}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
    />
  );
}
