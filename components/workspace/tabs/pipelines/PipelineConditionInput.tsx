'use client';

// components/workspace/tabs/pipelines/PipelineConditionInput.tsx
// ═══════════════════════════════════════════════════════════════════
// Reusable "Column, expression, or value" input. Used in the Split
// builder (and any future filter / condition UI) for either side of
// a predicate. The popover splits the input space into three
// orthogonal kinds:
//
//   • Value       — typed literal (String / Integer / Date / …)
//                   driven by the canonical BASE_TYPES catalog.
//   • Columns     — pick a column from the dataset schema.
//   • Expressions — free-form expression text (compiled downstream).
//
// `value` is a discriminated union so the consumer can compile the
// right SQL fragment per case without inspecting JSX:
//
//   { kind: 'value', baseType: 'Integer', value: '42' }
//   { kind: 'column', columnName: 'tonnage' }
//   { kind: 'expression', expression: 'tonnage * 2.2' }
//   null  (nothing picked)
//
// The Value tab's type selector is a nested popover that lists every
// entry in BASE_TYPES grouped by its `group` field (String, Numeric,
// Boolean, …). Picking a type updates the literal's coercion shape;
// the compiler casts the text value at compile-time accordingly.
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar as CalendarIcon, ChevronDown, ChevronLeft, ChevronRight, MinusCircle, Plus, Trash2 } from 'lucide-react';
import {
  DATASET_TYPES,
  getBaseType,
  getCompatGroup,
  getDefaultValueForBaseType,
  getTypeLabel,
  normalizeDbType,
  type BaseTypeEntry,
} from '@/lib/types/base-types';
import {
  EXPRESSIONS,
  getExpression,
  type ExpressionDef,
} from '@/lib/pipelines/expressions/catalog';
// The discriminated union for condition operands lives in lib/ so
// server-side compilers / validators can reason about it without
// taking a dependency on this UI module. Re-exported here for callers
// that consume the type alongside the component.
import type {
  ConditionValue,
  ExpressionArg,
  CaseBranch,
} from '@/lib/pipelines/conditionValue';
import { renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './pipelineConditionInput.module.css';

export type { ConditionValue, ExpressionArg, CaseBranch };

interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

type Tab = 'value' | 'columns' | 'expressions';

interface Props {
  value: ConditionValue;
  onChange: (next: ConditionValue) => void;
  columns: SchemaColumn[];
  placeholder?: string;
  // Bias which tab opens by default when there's no committed value.
  // Used by expression params marked `defaultTab: 'value'` so literal-
  // leaning slots (regex pattern, format string, …) open straight to
  // the Value tab. Non-binding — the user can switch freely.
  defaultTab?: Tab;
  // Bias the Value tab's initial baseType. Used by the right-hand
  // operand of an operator to seed itself with the left's type
  // ("operand type alignment" — comparing a Timestamp column starts
  // the right side with a Timestamp editor instead of String). Non-
  // binding: committed values keep whatever the user explicitly
  // chose. Pair with `typeLocked` to make the alignment strict.
  defaultBaseType?: string;
  // Hide the TypeSelector chip in the Value tab so the slot's type
  // can't drift from `defaultBaseType`. Used on the right operand of
  // a binary operator where the type must match the left's for the
  // comparison to compile. Columns/Expressions tabs stay available,
  // and their types are still valid via their own type-resolution.
  typeLocked?: boolean;
  // Limit which columns surface in the Columns tab to those whose
  // compat group is in this list. Used on the right operand to hide
  // columns that can't be coerced to the left's type (e.g. an Array
  // column when the left is a scalar). When the filter empties the
  // list, the empty-state lists the accepted types so the user knows
  // why their dataset has nothing to pick.
  acceptableCompatGroups?: string[];
  // The target slot's base type. Used ONLY to flag columns that will be
  // cast on pick (column type ≠ target → "Cast" badge in the Columns
  // list, in place of the type label). Distinct from `defaultBaseType`
  // so a caller can surface the cast affordance WITHOUT triggering the
  // value-tab auto-seed.
  targetBaseType?: string;
  // Render the popover into a body portal with fixed positioning
  // instead of inline `position: absolute`. Needed when this input is
  // nested inside an `overflow`-clipped container (e.g. the data-
  // expectations popover) where an absolute popover would be cropped.
  // Default false → splits keep their inline behavior unchanged. The
  // portalled popover carries `data-cond-tri` so the host popover's
  // outside-click ladder can escape-hatch it.
  portal?: boolean;
  // Restrict the Expressions tab to expressions whose `returnType` is
  // in this list. Used by the row-level expectation to surface only
  // boolean-returning predicates (the condition must evaluate to a
  // boolean). Omitted → full catalog (splits, filters, etc.).
  expressionReturnTypes?: string[];
  // When true, a committed expression's param form is NOT rendered
  // inside the popover — the popover always shows the catalog (so the
  // trigger re-opens to "change expression"), and the PARENT renders
  // the param form itself (e.g. inline in the data-expectations card
  // via the exported `ExpressionForm`). Default false → splits show
  // the form in the popover as before.
  externalExpressionForm?: boolean;
}

function initialTab(value: ConditionValue, fallback: Tab = 'value'): Tab {
  if (value?.kind === 'column')     return 'columns';
  if (value?.kind === 'expression') return 'expressions';
  return fallback;
}

export function displayLabel(value: ConditionValue): string | null {
  if (value === null) return null;
  switch (value.kind) {
    // An empty literal (`{ kind: 'value', baseType: 'String', value: '' }`)
    // surfaces the parent's placeholder instead of a `<BaseType>` stub —
    // the type chip is visually noisy and provides no actionable info to
    // the user. The TypeSelector inside the popover already shows the
    // type for slots that need to advertise it.
    case 'value':  return value.value || null;
    case 'column': return value.columnName;
    case 'expression': {
      const def = getExpression(value.expressionId);
      // Special-case the auto-cast wrap so users immediately see what
      // coercion is happening: `name → Integer` is far more legible
      // than a generic `fx Cast` chip when the wrap was applied
      // transparently by the operand-type-alignment pass.
      if (def?.id === 'cast') {
        const inner = value.args.value;
        const target = value.args.target_type;
        if (
          inner && typeof inner === 'object' && !Array.isArray(inner) &&
          (inner as ConditionValue)?.kind === 'column' &&
          typeof target === 'string'
        ) {
          return `${(inner as { columnName: string }).columnName} → ${target}`;
        }
      }
      return def ? `fx ${def.name}` : `fx ${value.expressionId}`;
    }
  }
}

// Seed args record for a freshly-picked expression. Each param gets
// its identity element (null / [] / default enum option / []) so the
// form has consistent state to render against from the first click.
function defaultArgs(def: ExpressionDef): Record<string, ExpressionArg> {
  const args: Record<string, ExpressionArg> = {};
  for (const p of def.params) {
    switch (p.kind) {
      case 'value':
        // Variadic params seed ONE empty slot (not zero) so the form
        // shows a fillable row immediately instead of an empty state.
        args[p.name] = p.variadic ? [null] : null;
        break;
      case 'enum':
        args[p.name] = p.defaultValue ?? p.options[0]?.value ?? '';
        break;
      case 'boolean':
        args[p.name] = p.defaultValue ?? false;
        break;
      case 'branches':
        args[p.name] = [];
        break;
    }
  }
  return args;
}

export default function PipelineConditionInput({
  value,
  onChange,
  columns,
  placeholder = 'Column, expression, or value',
  defaultTab,
  defaultBaseType,
  typeLocked = false,
  acceptableCompatGroups,
  targetBaseType,
  portal = false,
  expressionReturnTypes,
  externalExpressionForm = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>(() => initialTab(value, defaultTab ?? 'value'));
  const wrapperRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [portalPos, setPortalPos] = useState<{ top: number; left: number } | null>(null);

  // Per-tab working state. Independent so the user can switch tabs
  // without losing what they were typing. The committed value (via
  // onChange) reflects only the tab they actively pick from. The
  // expression form state lives on the committed value itself (args
  // record), so no local mirror is needed for expressions.
  const [valueBaseType, setValueBaseType] = useState<string>(
    value?.kind === 'value' ? value.baseType : (defaultBaseType ?? targetBaseType ?? 'String'),
  );
  const [valueText, setValueText] = useState<string>(
    value?.kind === 'value' ? value.value : '',
  );

  useEffect(() => {
    if (value?.kind === 'value') {
      setValueBaseType(value.baseType);
      setValueText(value.value);
    } else if (!defaultBaseType && targetBaseType) {
      // Bias the Value-tab editor to the target slot's type without
      // seeding a literal — seeding stays gated on defaultBaseType so
      // an unmapped slot never looks mapped.
      setValueBaseType(targetBaseType);
    }
  }, [value, defaultBaseType, targetBaseType]);

  // Operand type alignment — auto-seed.
  // Two complementary mechanisms keep the slot's literal in sync with
  // the picked baseType, so the input never shows an empty value the
  // user has to fill from scratch:
  //
  // 1) Upstream-driven (right operand of a binary operator). When
  //    `defaultBaseType` changes the slot re-seeds in either of two
  //    cases:
  //      a) the slot is empty (initial state) — seed with the new
  //         type's default;
  //      b) the slot holds a literal whose baseType is now misaligned
  //         with the upstream (user re-picked the left column to a
  //         different type) — re-seed to keep operand types matched
  //         for the comparison to compile.
  //    Column / expression values on this slot are left untouched —
  //    those are explicit user picks, not auto-fills.
  //    `lastSeededTypeRef` prevents a re-seed loop after the user
  //    clears manually: we only seed once per distinct upstream type.
  // 2) User-driven (any slot where the user picks a type via the
  //    in-slot TypeSelector). When the user changes baseType and the
  //    current text is empty or was itself an auto-seed, swap the
  //    text to the new type's default. `isAutoSeededRef` tracks
  //    whether the current text is auto-seeded so an explicit user
  //    edit isn't overwritten on subsequent type changes.
  const lastSeededTypeRef = useRef<string | null>(null);
  const isAutoSeededRef = useRef<boolean>(false);
  useEffect(() => {
    if (!defaultBaseType) return;
    const isEmpty = value === null;
    const isMismatchedLiteral =
      value !== null &&
      value.kind === 'value' &&
      value.baseType !== defaultBaseType;
    const shouldSeed =
      (isEmpty || isMismatchedLiteral) &&
      lastSeededTypeRef.current !== defaultBaseType;
    if (shouldSeed) {
      lastSeededTypeRef.current = defaultBaseType;
      const seeded = getDefaultValueForBaseType(defaultBaseType);
      setValueBaseType(defaultBaseType);
      setValueText(seeded);
      isAutoSeededRef.current = true;
      onChange({ kind: 'value', baseType: defaultBaseType, value: seeded });
    }
  }, [defaultBaseType, value, onChange]);

  // Columns tab disable + tooltip reason. Disabled when the dataset
  // has no columns at all, or when `acceptableCompatGroups` filters
  // the entire schema out. Reason text feeds the dark tooltip on hover.
  const columnsTabDisabled = useMemo(() => {
    if (columns.length === 0) return true;
    if (!acceptableCompatGroups || acceptableCompatGroups.length === 0) return false;
    const allowed = new Set(acceptableCompatGroups);
    return columns.every((c) => !allowed.has(getCompatGroup(c.type)));
  }, [columns, acceptableCompatGroups]);

  const columnsTabDisabledReason = useMemo(() => {
    if (!columnsTabDisabled) return undefined;
    if (columns.length === 0) return 'This dataset has no columns yet.';
    return `No columns available with one of the accepted types: ${(acceptableCompatGroups ?? []).join(' | ')}.`;
  }, [columnsTabDisabled, columns.length, acceptableCompatGroups]);

  // If the disable activates while the user is on Columns tab (e.g.
  // the left was re-typed to a complex type and the dataset has no
  // such columns), fall back to Value so the body doesn't render an
  // empty dead tab.
  useEffect(() => {
    if (tab === 'columns' && columnsTabDisabled) setTab('value');
  }, [tab, columnsTabDisabled]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      const t = e.target as Node;
      // When portalled the popover lives outside `wrapperRef`, so it
      // needs its own containment check. Inline mode is unaffected
      // (the popover is a descendant of the wrapper anyway).
      if (wrapperRef.current?.contains(t)) return;
      if (popoverRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Portal positioning — fixed coords anchored to the trigger, kept in
  // sync on scroll/resize. Only runs in portal mode. Measures the
  // popover's REAL height (not a guess) so the flip-above decision is
  // accurate — a stale guess detaches the menu from its field.
  useLayoutEffect(() => {
    if (!open || !portal) return;
    const compute = () => {
      const r = wrapperRef.current?.getBoundingClientRect();
      if (!r) return;
      const el = popoverRef.current;
      const popH = el?.offsetHeight || 360;
      const popW = el?.offsetWidth || 560;
      let left = Math.min(r.left, window.innerWidth - popW - 12);
      if (left < 12) left = 12;
      let top = r.bottom + 4;
      if (top + popH > window.innerHeight - 12) {
        // Not enough room below: open above the field if it fits there,
        // otherwise clamp to keep the popover on-screen.
        const above = r.top - popH - 4;
        top = above >= 12 ? above : Math.max(12, window.innerHeight - popH - 12);
      }
      if (top < 12) top = 12;
      setPortalPos({ top, left });
    };
    compute();
    // Re-measure after paint once the popover's real height is known.
    const raf = requestAnimationFrame(compute);
    // Reposition whenever the popover's OWN size changes — switching to
    // a taller tab (e.g. Expressions) must re-trigger the flip-above so
    // the menu never spills past the bottom of the screen.
    const el = popoverRef.current;
    const ro = typeof ResizeObserver !== 'undefined' && el
      ? new ResizeObserver(() => compute())
      : null;
    if (ro && el) ro.observe(el);
    window.addEventListener('scroll', compute, true);
    window.addEventListener('resize', compute);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('scroll', compute, true);
      window.removeEventListener('resize', compute);
      // Drop the stale position so the next open starts hidden until
      // re-measured (no flash at the previous spot).
      setPortalPos(null);
    };
  }, [open, portal]);

  useEffect(() => {
    if (open) {
      // Re-align the tab with whatever's committed when re-opening
      // (helps when the user mid-edits then closes without committing).
      setTab(initialTab(value, defaultTab ?? 'value'));
    }
  }, [open, value, defaultTab]);

  const triggerLabel = displayLabel(value);

  const maybePortal = (node: React.ReactNode) =>
    portal && typeof document !== 'undefined' ? createPortal(node, document.body) : node;

  return (
    <div className={styles.wrapper} ref={wrapperRef}>
      <button
        type="button"
        className={styles.trigger}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        {triggerLabel ? (
          <span className={styles.triggerValue} title={triggerLabel}>{triggerLabel}</span>
        ) : (
          <span className={styles.triggerPlaceholder}>{placeholder}</span>
        )}
        <ChevronDown size={12} className={styles.triggerCaret} />
      </button>

      {open && maybePortal(
        <div
          ref={popoverRef}
          className={styles.popover}
          role="dialog"
          data-cond-tri={portal ? '' : undefined}
          style={portal ? {
            position: 'fixed',
            top: portalPos?.top ?? 0,
            left: portalPos?.left ?? 0,
            zIndex: 10050,
            // Hidden until positioned — prevents a one-frame flash at the
            // CSS-absolute fallback spot (top-left of the viewport).
            visibility: portalPos ? 'visible' : 'hidden',
          } : undefined}
        >
          <div className={styles.tabBar} role="tablist">
            <TabBtn active={tab === 'value'} onClick={() => setTab('value')}>Value</TabBtn>
            <TabBtn
              active={tab === 'columns'}
              onClick={() => setTab('columns')}
              disabled={columnsTabDisabled}
              disabledReason={columnsTabDisabledReason}
            >
              Columns
            </TabBtn>
            <TabBtn active={tab === 'expressions'} onClick={() => setTab('expressions')}>Expressions</TabBtn>
          </div>

          <div className={styles.body}>
            {tab === 'value' && (
              <ValueTab
                baseType={valueBaseType}
                typeLocked={typeLocked}
                onBaseTypeChange={(bt) => {
                  setValueBaseType(bt);
                  // Seed text with the new type's default when the
                  // slot is empty or was auto-seeded — so picking
                  // "Timestamp" from String surfaces an ISO anchor
                  // instead of an empty input. User-typed values
                  // (auto-seed flag cleared on edit) are preserved.
                  const shouldSeed = isAutoSeededRef.current || valueText === '';
                  const next = shouldSeed ? getDefaultValueForBaseType(bt) : valueText;
                  if (shouldSeed) {
                    setValueText(next);
                    isAutoSeededRef.current = true;
                  }
                  onChange({ kind: 'value', baseType: bt, value: next });
                }}
                text={valueText}
                onTextChange={(t) => {
                  setValueText(t);
                  isAutoSeededRef.current = false;
                  onChange({ kind: 'value', baseType: valueBaseType, value: t });
                }}
              />
            )}
            {tab === 'columns' && (
              <ColumnsTab
                columns={columns}
                acceptableCompatGroups={acceptableCompatGroups}
                targetBaseType={targetBaseType}
                selected={value?.kind === 'column' ? value.columnName : null}
                onPick={(name) => {
                  onChange({ kind: 'column', columnName: name });
                  setOpen(false);
                }}
              />
            )}
            {tab === 'expressions' && (
              value?.kind === 'expression' && !externalExpressionForm && getExpression(value.expressionId) ? (
                <ExpressionForm
                  def={getExpression(value.expressionId)!}
                  args={value.args}
                  columns={columns}
                  onChangeArgs={(args) =>
                    onChange({ kind: 'expression', expressionId: value.expressionId, args })
                  }
                  onSwap={() => onChange(null)}
                />
              ) : (
                <ExpressionsCatalog
                  allowedReturnTypes={expressionReturnTypes}
                  onPick={(expr) => {
                    onChange({ kind: 'expression', expressionId: expr.id, args: defaultArgs(expr) });
                    // In external-form mode there's no in-popover form to
                    // configure next — close so the user lands on the
                    // param form rendered in the card.
                    if (externalExpressionForm) setOpen(false);
                  }}
                />
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────── Tab button

function TabBtn({
  active, onClick, children, disabled, disabledReason,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const [hover, setHover] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);

  const showTooltip = disabled && hover && disabledReason && btnRef.current && typeof document !== 'undefined';

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        role="tab"
        aria-selected={active}
        aria-disabled={disabled || undefined}
        className={`${styles.tabBtn} ${active ? styles.tabBtnActive : ''} ${disabled ? styles.tabBtnDisabled : ''}`}
        onClick={disabled ? undefined : onClick}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
      >
        {children}
      </button>
      {showTooltip && createPortal(
        (() => {
          const r = btnRef.current!.getBoundingClientRect();
          return (
            <div
              className={styles.darkTooltip}
              style={{ left: r.left + r.width / 2, top: r.bottom + 8 }}
              role="tooltip"
            >
              {disabledReason}
              <span className={styles.darkTooltipArrow} aria-hidden="true" />
            </div>
          );
        })(),
        document.body,
      )}
    </>
  );
}

// ─────────────────────────────────────────────── Value tab

function ValueTab({
  baseType, onBaseTypeChange, text, onTextChange, typeLocked,
}: {
  baseType: string;
  onBaseTypeChange: (bt: string) => void;
  text: string;
  onTextChange: (t: string) => void;
  typeLocked?: boolean;
}) {
  // Type-locked branch (right operand of a binary operator). The user
  // can't drift out of the left's compatGroup, but if the group has
  // multiple interchangeable types (Integer / Long / Float / … all
  // numeric) we keep a restricted TypeSelector so they can still
  // refine the literal's precision. For complex editors (Array,
  // Object) we keep the chip even on single-type groups — it acts as
  // a header for the multi-row body below. For single-type simple
  // groups (String, Boolean, Date, …) the chip is dead UI; render
  // just the editor.
  //
  // `compact` mirrors `!typeLocked` for source slots — the inline
  // rich calendar is reserved for target slots where the calendar
  // can claim the popover body; source slots use a compact value
  // display with a calendar pop-out instead.
  if (typeLocked) {
    const compatGroup = getBaseType(baseType)?.compatGroup;
    const peers = DATASET_TYPES.filter((bt) => bt.compatGroup === compatGroup);
    const isComplex = baseType === 'Array' || baseType === 'Object';
    if (isComplex) {
      // Locked complex type (Array / Object): the type is fixed, so the
      // header is a STATIC label (icon + name) — NOT an interactive
      // TypeSelector (which, for the now-legacy Array/Object, would be
      // an empty no-op dropdown). The multi-row editor sits beneath it.
      return (
        <div className={styles.lockedComplexWrap}>
          <div className={styles.lockedTypeHeader}>
            {renderDataTypeIcon(baseType, 13)}
            <span>{getTypeLabel(baseType)}</span>
          </div>
          <ValueEditor baseType={baseType} value={text} onChange={onTextChange} />
        </div>
      );
    }
    if (peers.length <= 1) {
      return (
        <div className={styles.lockedValueWrap}>
          <ValueEditor baseType={baseType} value={text} onChange={onTextChange} />
        </div>
      );
    }
    return (
      <ValueCell
        baseType={baseType}
        onBaseTypeChange={onBaseTypeChange}
        value={text}
        onChange={onTextChange}
        restrictToCompatGroup={compatGroup}
      />
    );
  }
  return (
    <ValueCell
      baseType={baseType}
      onBaseTypeChange={onBaseTypeChange}
      value={text}
      onChange={onTextChange}
      compact
    />
  );
}

// ─────────────────────────────────────────────── ValueCell
// The atomic "type selector + value editor" pair. Top-level in the
// Value tab; reused recursively as each Key/Value slot inside the
// structured (Object/Map) and array editors. Recursion is what makes
// arbitrarily-nested literals possible — Map of Strings, Array of
// Maps, Vector of Doubles, all on the same component.

function ValueCell({
  baseType, onBaseTypeChange, value, onChange,
  restrictToCompatGroup, restrictToTypes, includeNullOption, compact,
}: {
  baseType: string;
  onBaseTypeChange: (bt: string) => void;
  value: string;
  onChange: (next: string) => void;
  restrictToCompatGroup?: string;
  restrictToTypes?: string[];
  includeNullOption?: boolean;
  compact?: boolean;
}) {
  return (
    <div className={styles.valueCell}>
      <TypeSelector
        value={baseType}
        onChange={onBaseTypeChange}
        restrictToCompatGroup={restrictToCompatGroup}
        restrictToTypes={restrictToTypes}
        includeNullOption={includeNullOption}
      />
      {baseType !== NULL_TYPE && (
        <ValueEditor baseType={baseType} value={value} onChange={onChange} compact={compact} />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────── ValueEditor dispatcher
// Routes to a per-compatGroup editor. The wire format stays a single
// string for every editor — each one parses/produces its own string
// representation (ISO 8601 for datetimes, JSON.stringify for
// structured shapes, etc.) so the compiler downstream has a uniform
// surface to coerce against the target SQL type.
//
// Fase 2: structured (json) → StructuredValueInput (key-value rows
// with nested ValueCells); array → ArrayValueInput (item rows). Both
// use the recursion described above. The text/number/boolean/datetime
// editors stay as Fase 1.

function ValueEditor({
  baseType, value, onChange, compact,
}: {
  baseType: string;
  value: string;
  onChange: (next: string) => void;
  // Render compact display variants (text + calendar button) instead
  // of full inline calendar UI. Used in source slots where space is
  // tighter; target slots use the full editor.
  compact?: boolean;
}) {
  const group = getBaseType(baseType)?.compatGroup ?? 'string';

  switch (group) {
    case 'numeric':
    case 'decimal':
      // Decimal has its own compatGroup so it can't lock-pair with
      // the integer/float family (precision drift), but it still uses
      // the same numeric input. NumberValueInput's INT_BASES check
      // routes Decimal to step="any" since it accepts fractions.
      return <NumberValueInput baseType={baseType} value={value} onChange={onChange} />;
    case 'boolean':
      return <BooleanValueInput value={value} onChange={onChange} />;
    case 'date':
    case 'timestamp':
      return <DateTimeValueInput baseType={baseType} value={value} onChange={onChange} compact={compact} />;
    case 'json':
      return <StructuredValueInput value={value} onChange={onChange} />;
    case 'array':
      return <ArrayValueInput value={value} onChange={onChange} />;
    case 'binary':
      return <BinaryValueInput value={value} onChange={onChange} />;
    case 'string':
    case 'geo':
    default:
      return <TextValueInput value={value} onChange={onChange} />;
  }
}

// ─────────────────────────────────────────────── Per-type editors

function TextValueInput({
  value, onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder="No value set"
      className={styles.valueInput}
    />
  );
}

/** Integer-typed bases that should restrict step to 1 in the browser's
 *  native number spinner. Floating-point and Decimal accept any step. */
const INT_BASES = new Set(['Short', 'Integer', 'Long']);

function NumberValueInput({
  baseType, value, onChange,
}: {
  baseType: string;
  value: string;
  onChange: (next: string) => void;
}) {
  // `type="number"` so the browser paints native ↑↓ spinner arrows
  // inside the input. The value is still string-backed (not numeric)
  // so Long and Decimal keep arbitrary precision — the browser
  // preserves the raw text the user types; we never parseFloat here.
  const step = INT_BASES.has(baseType) ? '1' : 'any';
  return (
    <input
      type="number"
      step={step}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder="0"
      className={styles.valueInput}
      spellCheck={false}
    />
  );
}

function BooleanValueInput({
  value, onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  // Auto-seed always commits a valid 'true' or 'false', so the select
  // doesn't need an empty option — the user simply picks one of the
  // two real values on both sides of the operator.
  return (
    <select
      value={value === 'true' ? 'true' : 'false'}
      onChange={(e) => onChange(e.target.value)}
      className={styles.valueInput}
    >
      <option value="true">true</option>
      <option value="false">false</option>
    </select>
  );
}

function DateTimeValueInput({
  baseType, value, onChange, compact,
}: {
  baseType: string;
  value: string;
  onChange: (next: string) => void;
  compact?: boolean;
}) {
  if (baseType === 'Timestamp') return <TimestampValueInput value={value} onChange={onChange} compact={compact} />;
  if (baseType === 'Date')      return <DateValueInput value={value} onChange={onChange} compact={compact} />;
  // Legacy Time (deprecated base type) — native picker fallback. Kept
  // so existing data referencing a Time column still renders.
  return (
    <input
      type="time"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={styles.valueInput}
    />
  );
}

// ── Date picker — relative presets + calendar grid ─────────────────
// Inline editor (not a popover) — renders directly inside the Value
// tab body. Left pane lists six relative presets (Today / Yesterday /
// 1 week ago / …); right pane shows a 6×7 calendar grid with month +
// year selectors and prev/next nav. Picking either commits an ISO
// 8601 date (YYYY-MM-DD). Relative selections resolve to a concrete
// date at pick time and are stored as that date — they don't stay
// dynamic between builds (notice banner makes this explicit).

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const WEEKDAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

interface RelativePreset {
  key: string;
  label: string;
  resolve: (now: Date) => Date;
}

const RELATIVE_PRESETS: RelativePreset[] = [
  { key: 'today',     label: 'Today',         resolve: (n) => n },
  { key: 'yesterday', label: 'Yesterday',     resolve: (n) => { const d = new Date(n); d.setDate(d.getDate() - 1); return d; } },
  { key: '1w',        label: '1 week ago',    resolve: (n) => { const d = new Date(n); d.setDate(d.getDate() - 7); return d; } },
  { key: '1mo',       label: '1 month ago',   resolve: (n) => { const d = new Date(n); d.setMonth(d.getMonth() - 1); return d; } },
  { key: '3mo',       label: '3 months ago',  resolve: (n) => { const d = new Date(n); d.setMonth(d.getMonth() - 3); return d; } },
  { key: '1y',        label: '1 year ago',    resolve: (n) => { const d = new Date(n); d.setFullYear(d.getFullYear() - 1); return d; } },
];

function parseISODate(s: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return null;
  return { year: +m[1], month: +m[2] - 1, day: +m[3] };
}

function formatISODate(parts: { year: number; month: number; day: number }): string {
  return `${parts.year}-${String(parts.month + 1).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

interface CalendarCell {
  year: number;
  month: number;
  day: number;
  muted: boolean;
}

function buildCalendarGrid(year: number, month: number): CalendarCell[] {
  const cells: CalendarCell[] = [];
  const startDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const prevMonth = month === 0 ? 11 : month - 1;
  const prevYear = month === 0 ? year - 1 : year;
  const prevLastDay = new Date(prevYear, prevMonth + 1, 0).getDate();
  for (let i = startDayOfWeek - 1; i >= 0; i--) {
    cells.push({ year: prevYear, month: prevMonth, day: prevLastDay - i, muted: true });
  }

  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ year, month, day: d, muted: false });
  }

  const nextMonth = month === 11 ? 0 : month + 1;
  const nextYear = month === 11 ? year + 1 : year;
  let trailingDay = 1;
  while (cells.length < 42) {
    cells.push({ year: nextYear, month: nextMonth, day: trailingDay++, muted: true });
  }
  return cells;
}

// ── CalendarPicker — shared presets + month/year nav + day grid ────
// Headless wrapper around the calendar UI. Shared by DateValueInput
// and TimestampValueInput; the parent owns the wire format (Date
// emits YYYY-MM-DD, Timestamp emits ISO 8601 with time + offset) and
// passes the relevant date parts in / commits back.

function CalendarPicker({
  selectedDate, onPickDate, onPickPreset,
}: {
  selectedDate: { year: number; month: number; day: number } | null;
  onPickDate: (cell: CalendarCell) => void;
  onPickPreset: (preset: RelativePreset) => void;
}) {
  const today = useMemo(() => new Date(), []);
  const [viewYear, setViewYear] = useState<number>(selectedDate?.year ?? today.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(selectedDate?.month ?? today.getMonth());

  // Re-anchor on external changes (preset pick lands outside current month).
  useEffect(() => {
    if (selectedDate) {
      setViewYear(selectedDate.year);
      setViewMonth(selectedDate.month);
    }
  }, [selectedDate?.year, selectedDate?.month]);

  const cells = useMemo(() => buildCalendarGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const yearOptions = useMemo(() => {
    const base = today.getFullYear();
    return Array.from({ length: 41 }, (_, i) => base - 20 + i);
  }, [today]);

  const prevMonth = () => {
    if (viewMonth === 0) { setViewMonth(11); setViewYear(viewYear - 1); }
    else setViewMonth(viewMonth - 1);
  };
  const nextMonth = () => {
    if (viewMonth === 11) { setViewMonth(0); setViewYear(viewYear + 1); }
    else setViewMonth(viewMonth + 1);
  };

  return (
    <div className={styles.dateBody}>
      <div className={styles.datePresets}>
        {RELATIVE_PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            className={styles.datePresetBtn}
            onClick={() => onPickPreset(p)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className={styles.dateCalendar}>
        <div className={styles.calHeader}>
          <select
            value={viewMonth}
            onChange={(e) => setViewMonth(Number(e.target.value))}
            className={styles.calMonthSelect}
          >
            {MONTH_NAMES.map((m, i) => (
              <option key={i} value={i}>{m}</option>
            ))}
          </select>
          <select
            value={viewYear}
            onChange={(e) => setViewYear(Number(e.target.value))}
            className={styles.calYearSelect}
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          <button type="button" className={styles.calNavBtn} onClick={prevMonth} aria-label="Previous month">
            <ChevronLeft size={14} />
          </button>
          <button type="button" className={styles.calNavBtn} onClick={nextMonth} aria-label="Next month">
            <ChevronRight size={14} />
          </button>
        </div>
        <div className={styles.calWeekHeader}>
          {WEEKDAY_LABELS.map((w) => (
            <div key={w} className={styles.calWeekday}>{w}</div>
          ))}
        </div>
        <div className={styles.calDays}>
          {cells.map((c, i) => {
            const isSelected =
              selectedDate !== null &&
              c.year === selectedDate.year &&
              c.month === selectedDate.month &&
              c.day === selectedDate.day;
            const cls = [
              styles.calDay,
              c.muted ? styles.calDayMuted : '',
              isSelected ? styles.calDaySelected : '',
            ].filter(Boolean).join(' ');
            return (
              <button
                key={`${c.year}-${c.month}-${c.day}-${i}`}
                type="button"
                className={cls}
                onClick={() => onPickDate(c)}
              >
                {c.day}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function DateValueInput({
  value, onChange, compact,
}: {
  value: string;
  onChange: (next: string) => void;
  compact?: boolean;
}) {
  if (compact) return <DateCompactInput value={value} onChange={onChange} />;
  return <DateCalendarInput value={value} onChange={onChange} />;
}

function DateCalendarInput({
  value, onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const selected = useMemo(() => parseISODate(value), [value]);

  const pickPreset = (p: RelativePreset) => {
    const d = p.resolve(new Date());
    onChange(formatISODate({ year: d.getFullYear(), month: d.getMonth(), day: d.getDate() }));
  };
  const pickDate = (c: CalendarCell) => {
    onChange(formatISODate({ year: c.year, month: c.month, day: c.day }));
  };

  return (
    <div className={styles.dateEditor}>
      <div className={styles.dateNotice}>
        Relative date selections are not dynamic and remain constant between builds.
      </div>
      <CalendarPicker selectedDate={selected} onPickDate={pickDate} onPickPreset={pickPreset} />
    </div>
  );
}

// Compact source variant — value display + calendar button that opens
// the rich calendar in a sub-popover. Wire format identical to the
// rich variant (YYYY-MM-DD), only the trigger UX differs.
function DateCompactInput({
  value, onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={styles.compactDtWrap} ref={wrapperRef}>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="YYYY-MM-DD"
        className={styles.valueInput}
        spellCheck={false}
      />
      <button
        type="button"
        className={styles.compactDtBtn}
        onClick={() => setOpen((o) => !o)}
        aria-label="Open calendar"
      >
        <CalendarIcon size={13} />
      </button>
      {open && (
        <div className={styles.compactDtPopover}>
          <DateCalendarInput value={value} onChange={onChange} />
        </div>
      )}
    </div>
  );
}

// ── Timestamp picker — calendar + hour/minute fields ───────────────
// Same UX as DateValueInput plus a time row at the bottom. Wire format
// is full ISO 8601 with offset preserved across edits (default offset
// `+01:00` from the auto-seed anchor; if the user pastes a `Z`-suffixed
// timestamp the picker preserves that instead).

interface TimestampParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  offset: string;
}

function parseTimestamp(s: string): TimestampParts | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if (!m) return null;
  return {
    year:   +m[1],
    month:  +m[2] - 1,
    day:    +m[3],
    hour:   +m[4],
    minute: +m[5],
    second: m[6] ? +m[6] : 0,
    offset: m[7] || '+01:00',
  };
}

function formatTimestamp(p: TimestampParts): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month + 1)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}${p.offset}`;
}

function TimestampValueInput({
  value, onChange, compact,
}: {
  value: string;
  onChange: (next: string) => void;
  compact?: boolean;
}) {
  if (compact) return <TimestampCompactInput value={value} onChange={onChange} />;
  return <TimestampCalendarInput value={value} onChange={onChange} />;
}

function TimestampCalendarInput({
  value, onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const selected = useMemo(() => parseTimestamp(value), [value]);
  const fallback = useMemo<TimestampParts>(() => {
    const n = new Date();
    return {
      year: n.getFullYear(), month: n.getMonth(), day: n.getDate(),
      hour: 0, minute: 0, second: 0,
      offset: '+01:00',
    };
  }, []);
  const parts = selected ?? fallback;

  const commit = (next: Partial<TimestampParts>) => {
    onChange(formatTimestamp({ ...parts, ...next }));
  };

  const pickPreset = (p: RelativePreset) => {
    const d = p.resolve(new Date());
    commit({ year: d.getFullYear(), month: d.getMonth(), day: d.getDate() });
  };
  const pickDate = (c: CalendarCell) => {
    commit({ year: c.year, month: c.month, day: c.day });
  };

  const setHour = (raw: string) => {
    const n = Number(raw);
    if (Number.isNaN(n)) return;
    commit({ hour: Math.max(0, Math.min(23, n | 0)) });
  };
  const setMinute = (raw: string) => {
    const n = Number(raw);
    if (Number.isNaN(n)) return;
    commit({ minute: Math.max(0, Math.min(59, n | 0)) });
  };

  const selectedDate = { year: parts.year, month: parts.month, day: parts.day };

  return (
    <div className={styles.dateEditor}>
      <div className={styles.dateNotice}>
        Relative date selections are not dynamic and remain constant between builds.
      </div>
      <CalendarPicker selectedDate={selectedDate} onPickDate={pickDate} onPickPreset={pickPreset} />
      <div className={styles.timeRow}>
        <span className={styles.timeLabel}>Time</span>
        <input
          type="number"
          min={0}
          max={23}
          value={parts.hour}
          onChange={(e) => setHour(e.target.value)}
          className={styles.timeInput}
          aria-label="Hour"
        />
        <span className={styles.timeSep}>:</span>
        <input
          type="number"
          min={0}
          max={59}
          value={parts.minute}
          onChange={(e) => setMinute(e.target.value)}
          className={styles.timeInput}
          aria-label="Minute"
        />
        <span className={styles.timeOffset}>{parts.offset}</span>
      </div>
    </div>
  );
}

// Compact source variant for Timestamp — ISO text input + calendar
// button that pops the full calendar+time picker.
function TimestampCompactInput({
  value, onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={styles.compactDtWrap} ref={wrapperRef}>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="YYYY-MM-DDTHH:mm:ss.sssZ"
        className={styles.valueInput}
        spellCheck={false}
      />
      <button
        type="button"
        className={styles.compactDtBtn}
        onClick={() => setOpen((o) => !o)}
        aria-label="Open calendar"
      >
        <CalendarIcon size={13} />
      </button>
      {open && (
        <div className={styles.compactDtPopover}>
          <TimestampCalendarInput value={value} onChange={onChange} />
        </div>
      )}
    </div>
  );
}

function BinaryValueInput({
  value, onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  // Free-form text — accepts base64 or hex; the compiler decides which
  // encoding to apply based on the column's storage codec at
  // materialise. Visually mirrors the String editor: same placeholder,
  // same chrome — Binary literals are typed in by the user as text.
  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder="No value set"
      className={styles.valueInput}
      spellCheck={false}
    />
  );
}

// ─────────────────────────────────────────────── Structured editors
//
// Both editors keep their internal entry state local (with React `id`
// keys for stable mapping) and serialise to a JSON string on every
// mutation. The compiler downstream parses the JSON and coerces each
// element against its declared base type. Initial state is rebuilt
// from the incoming JSON when a structured value is re-opened — keys
// default to String, scalars are guessed by `typeof` heuristic so a
// round-trip is non-destructive in the common shapes.

function newEntryId(): string {
  return `e_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/** Guess a base type for a parsed JSON scalar — used when rehydrating
 *  the editor from a saved JSON literal. Round-trip is lossy in the
 *  worst case (e.g., Integer vs Long), but the compiler re-coerces
 *  against the declared target type at materialise, so the user-
 *  facing impact is only the default Type picker selection. */
function guessBaseType(v: unknown): string {
  if (typeof v === 'boolean')  return 'Boolean';
  if (typeof v === 'number')   return Number.isInteger(v) ? 'Integer' : 'Double';
  if (Array.isArray(v))        return 'Array';
  if (v && typeof v === 'object') return 'Object';
  return 'String';
}

/** Coerce a string from a per-type editor back to its JSON-native
 *  representation. The reverse direction of `guessBaseType` — used
 *  when serialising entries to the wire JSON. */
function coerceForJson(value: string, baseType: string): unknown {
  const group = getBaseType(baseType)?.compatGroup ?? 'string';
  if (value === '') return null;
  switch (group) {
    case 'numeric': {
      const n = Number(value);
      return Number.isFinite(n) ? n : value;
    }
    case 'boolean': {
      if (value === 'true')  return true;
      if (value === 'false') return false;
      return null;
    }
    case 'json':
    case 'array': {
      try { return JSON.parse(value); } catch { return value; }
    }
    default:
      return value;
  }
}

// ─────────────────────────────────────────────── Object/Map editor

// JSON-style heterogeneous object editor. Keys are always strings
// (matching JSON semantics — no key TypeSelector). Each value can be
// any base type or Null, with its own per-entry TypeSelector. Cover
// both the Map use case (user picks the same value type for every
// entry, by convention) and the Struct use case (mixed types) under
// one UI.

interface MapEntry {
  id: string;
  key: string;
  valueBaseType: string;  // can be a real BASE_TYPES value or NULL_TYPE
  value: string;
}

function parseMapEntries(json: string): MapEntry[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return [];
    return Object.entries(parsed).map(([k, v]) => {
      if (v === null) {
        return { id: newEntryId(), key: k, valueBaseType: NULL_TYPE, value: '' };
      }
      return {
        id: newEntryId(),
        key: k,
        valueBaseType: guessBaseType(v),
        value: typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? ''),
      };
    });
  } catch {
    return [];
  }
}

function serializeMapEntries(entries: MapEntry[]): string {
  const obj: Record<string, unknown> = {};
  for (const e of entries) {
    if (!e.key) continue;
    obj[e.key] = e.valueBaseType === NULL_TYPE ? null : coerceForJson(e.value, e.valueBaseType);
  }
  return Object.keys(obj).length === 0 ? '' : JSON.stringify(obj);
}

function StructuredValueInput({
  value, onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const [entries, setEntries] = useState<MapEntry[]>(() => parseMapEntries(value));

  const commit = (next: MapEntry[]) => {
    setEntries(next);
    onChange(serializeMapEntries(next));
  };

  const addEntry = () =>
    commit([
      ...entries,
      {
        id: newEntryId(),
        key: '',
        // New entries start as Null so the user picks the value type
        // explicitly — same UX rhythm as Array elements.
        valueBaseType: NULL_TYPE,
        value: '',
      },
    ]);

  const patch = (id: string, p: Partial<MapEntry>) =>
    commit(entries.map((e) => (e.id === id ? { ...e, ...p } : e)));

  const remove = (id: string) =>
    commit(entries.filter((e) => e.id !== id));

  return (
    <div className={styles.structuredWrap}>
      {entries.length === 0 && (
        <div className={styles.structuredEmpty}>No entries yet — add one to start.</div>
      )}
      {entries.map((entry) => (
        <div key={entry.id} className={styles.structuredEntry}>
          <div className={styles.structuredHeader}>
            <span className={styles.structuredLabel}>Key</span>
            <button
              type="button"
              className={styles.structuredRemoveBtn}
              onClick={() => remove(entry.id)}
              aria-label="Remove entry"
              title="Remove"
            >
              <Trash2 size={12} />
            </button>
          </div>
          <input
            type="text"
            value={entry.key}
            onChange={(e) => patch(entry.id, { key: e.target.value })}
            placeholder="Key name"
            className={styles.valueInput}
            spellCheck={false}
          />
          <span className={styles.structuredLabel}>Value</span>
          <ValueCell
            baseType={entry.valueBaseType}
            onBaseTypeChange={(bt) => {
              if (bt === NULL_TYPE) {
                patch(entry.id, { valueBaseType: bt, value: '' });
              } else if (entry.valueBaseType === NULL_TYPE) {
                patch(entry.id, { valueBaseType: bt, value: getDefaultValueForBaseType(bt) });
              } else {
                patch(entry.id, { valueBaseType: bt });
              }
            }}
            value={entry.value}
            onChange={(v) => patch(entry.id, { value: v })}
            includeNullOption
          />
        </div>
      ))}
      <button type="button" className={styles.structuredAddBtn} onClick={addEntry}>
        <Plus size={12} />
        <span>Add entry</span>
      </button>
    </div>
  );
}

// ─────────────────────────────────────────────── Array/Vector editor

interface ArrayItem {
  id: string;
  baseType: string;
  value: string;
}

function parseArrayItems(json: string): ArrayItem[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((v) => {
      if (v === null) {
        return { id: newEntryId(), baseType: NULL_TYPE, value: '' };
      }
      return {
        id: newEntryId(),
        baseType: guessBaseType(v),
        value: typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? ''),
      };
    });
  } catch {
    return [];
  }
}

function serializeArrayItems(items: ArrayItem[]): string {
  const arr = items.map((it) =>
    it.baseType === NULL_TYPE ? null : coerceForJson(it.value, it.baseType),
  );
  return arr.length === 0 ? '' : JSON.stringify(arr);
}

function ArrayValueInput({
  value, onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const [items, setItems] = useState<ArrayItem[]>(() => parseArrayItems(value));

  // Anchor type = first non-Null item's baseType. Establishes the
  // homogeneous-array constraint: once a real type is picked, every
  // subsequent slot is restricted to that type or Null. If all items
  // are Null (or the array is empty), there's no anchor yet and the
  // first picker offers the full BASE_TYPES catalog.
  const anchorType = useMemo(
    () => items.find((it) => it.baseType !== NULL_TYPE)?.baseType ?? null,
    [items],
  );

  const commit = (next: ArrayItem[]) => {
    setItems(next);
    onChange(serializeArrayItems(next));
  };

  const addItem = () =>
    commit([
      ...items,
      // New items default to Null. The user picks a real type from
      // the per-item TypeSelector — restricted to the anchor if one
      // exists, otherwise free.
      { id: newEntryId(), baseType: NULL_TYPE, value: '' },
    ]);

  const patch = (id: string, p: Partial<ArrayItem>) =>
    commit(items.map((it) => (it.id === id ? { ...it, ...p } : it)));

  const remove = (id: string) =>
    commit(items.filter((it) => it.id !== id));

  // Per-item TypeSelector options: if an anchor exists, restrict to
  // [anchor] (Null is always shown via includeNullOption). Otherwise
  // null restriction → all base types available for the first pick.
  const restrictForItems = anchorType ? [anchorType] : undefined;

  return (
    <div className={styles.structuredWrap}>
      {items.length === 0 && (
        <div className={styles.structuredEmpty}>No items yet — add one to start.</div>
      )}
      {items.map((item, i) => (
        <div key={item.id} className={styles.structuredArrayRow}>
          <span className={styles.structuredArrayIdx}>{i}</span>
          <div className={styles.structuredArrayCell}>
            <ValueCell
              baseType={item.baseType}
              onBaseTypeChange={(bt) => {
                // Switching from Null → real type seeds the value with
                // that type's default literal so the editor isn't empty.
                // Switching to Null wipes the value (it's irrelevant).
                if (bt === NULL_TYPE) {
                  patch(item.id, { baseType: bt, value: '' });
                } else if (item.baseType === NULL_TYPE) {
                  patch(item.id, { baseType: bt, value: getDefaultValueForBaseType(bt) });
                } else {
                  patch(item.id, { baseType: bt });
                }
              }}
              value={item.value}
              onChange={(v) => patch(item.id, { value: v })}
              restrictToTypes={restrictForItems}
              includeNullOption
            />
          </div>
          <button
            type="button"
            className={styles.structuredRemoveBtn}
            onClick={() => remove(item.id)}
            aria-label="Remove item"
            title="Remove"
          >
            <Trash2 size={12} />
          </button>
        </div>
      ))}
      <button type="button" className={styles.structuredAddBtn} onClick={addItem}>
        <Plus size={12} />
        <span>Add item</span>
      </button>
    </div>
  );
}

// ─────────────────────────────────────────────── Type selector (sub-popover)
// Trigger + popover that lists every BASE_TYPES entry grouped by its
// `group` field. The trigger displays the current pick (default
// "String"); selecting an option closes the sub-popover and commits.

// Sentinel value representing a null array element / object value.
// Not a real base type — kept out of BASE_TYPES so it never appears
// in unrelated selectors. TypeSelector renders it as a special row
// when `includeNullOption` is set; ValueEditor skips rendering when
// the slot's baseType is NULL_TYPE.
const NULL_TYPE = 'Null';

function TypeSelector({
  value, onChange, restrictToCompatGroup, restrictToTypes, includeNullOption,
}: {
  value: string;
  onChange: (next: string) => void;
  // When set, only types whose `compatGroup` matches are listed —
  // used by the right operand of a binary operator that's been
  // type-aligned: the user can still pick between Integer / Long /
  // Float / etc. (interchangeable for comparison) but can't drift
  // out of the numeric family entirely.
  restrictToCompatGroup?: string;
  // Explicit allow-list of base type values. Takes precedence over
  // `restrictToCompatGroup`. Used by the array element picker to
  // pin subsequent elements to the first non-null item's type.
  restrictToTypes?: string[];
  // Prepend a "Null" pseudo-option above the base types. Used by
  // array/object value slots where null is a legitimate cell value.
  includeNullOption?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [dropUp, setDropUp] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Flip the dropdown above the trigger when there isn't enough room
  // below — keeps it on-screen when the slot is low (e.g. deep in a
  // recursive expression tree near the bottom of the viewport).
  useLayoutEffect(() => {
    if (!open) { setDropUp(false); return; }
    const r = wrapperRef.current?.getBoundingClientRect();
    if (!r) return;
    const h = popRef.current?.offsetHeight || 248;
    const below = window.innerHeight - r.bottom;
    setDropUp(below < h + 12 && r.top > below);
  }, [open]);

  // Group BASE_TYPES preserving the catalog order. BASE_TYPES is the
  // Foundry-aligned active set defined in lib/types/base-types.ts —
  // deprecated types live in LEGACY_BASE_TYPES (lookup-only) and never
  // surface here. `restrictToTypes` (explicit allow-list) takes
  // precedence over `restrictToCompatGroup` (group filter).
  const groupedTypes = useMemo(() => {
    const types = restrictToTypes
      ? DATASET_TYPES.filter((bt) => restrictToTypes.includes(bt.value))
      : restrictToCompatGroup
      ? DATASET_TYPES.filter((bt) => bt.compatGroup === restrictToCompatGroup)
      : DATASET_TYPES;
    const order: string[] = [];
    const byGroup = new Map<string, BaseTypeEntry[]>();
    for (const bt of types) {
      if (!byGroup.has(bt.group)) {
        order.push(bt.group);
        byGroup.set(bt.group, []);
      }
      byGroup.get(bt.group)!.push(bt);
    }
    return order.map((g) => ({ group: g, items: byGroup.get(g)! }));
  }, [restrictToCompatGroup, restrictToTypes]);

  const isNull = value === NULL_TYPE;
  const currentEntry = isNull ? null : getBaseType(value);

  return (
    <div className={styles.typeWrap} ref={wrapperRef}>
      <button
        type="button"
        className={styles.typeTrigger}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={currentEntry?.description}
      >
        <span className={styles.typeIcon}>
          {isNull
            ? <MinusCircle size={13} className={styles.typeNullIcon} />
            : renderDataTypeIcon(value, 13)}
        </span>
        <span className={styles.typeLabel}>{value}</span>
        <ChevronDown size={11} className={styles.typeCaret} />
      </button>
      {open && (
        <div ref={popRef} className={`${styles.typePopover} ${dropUp ? styles.typePopoverUp : ''}`} role="listbox">
          {includeNullOption && (
            <div className={styles.typeGroup}>
              <button
                type="button"
                role="option"
                aria-selected={isNull}
                className={`${styles.typeOption} ${isNull ? styles.typeOptionSelected : ''}`}
                onClick={() => { onChange(NULL_TYPE); setOpen(false); }}
                title="Absence of value"
              >
                <span className={styles.typeIcon}>
                  <MinusCircle size={13} className={styles.typeNullIcon} />
                </span>
                <span className={styles.typeOptionName}>Null</span>
                <span className={styles.typeOptionDesc}>Absence of value</span>
              </button>
            </div>
          )}
          {groupedTypes.map(({ group, items }) => (
            <div key={group} className={styles.typeGroup}>
              <div className={styles.typeGroupHeader}>{group}</div>
              {items.map((bt) => {
                const selected = bt.value === value;
                return (
                  <button
                    key={bt.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`${styles.typeOption} ${selected ? styles.typeOptionSelected : ''}`}
                    onClick={() => { onChange(bt.value); setOpen(false); }}
                    title={bt.description}
                  >
                    <span className={styles.typeIcon}>
                      {renderDataTypeIcon(bt.value, 13)}
                    </span>
                    <span className={styles.typeOptionName}>{bt.label ?? bt.value}</span>
                    <span className={styles.typeOptionDesc}>{bt.description}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────── Columns tab

function ColumnsTab({
  columns, selected, onPick, acceptableCompatGroups, targetBaseType,
}: {
  columns: SchemaColumn[];
  selected: string | null;
  onPick: (name: string) => void;
  acceptableCompatGroups?: string[];
  targetBaseType?: string;
}) {
  const [search, setSearch] = useState('');

  // Two-stage filtering: first by compat-group acceptance (so the
  // empty-state can distinguish "no columns at all" vs "no castable
  // columns" vs "no search matches"), then by search query.
  const acceptable = useMemo(() => {
    if (!acceptableCompatGroups || acceptableCompatGroups.length === 0) return columns;
    const allowed = new Set(acceptableCompatGroups);
    return columns.filter((c) => allowed.has(getCompatGroup(c.type)));
  }, [columns, acceptableCompatGroups]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return acceptable;
    return acceptable.filter((c) => c.name.toLowerCase().includes(q));
  }, [acceptable, search]);

  if (columns.length === 0) {
    return <div className={styles.empty}>This dataset has no columns yet.</div>;
  }
  if (acceptable.length === 0 && acceptableCompatGroups && acceptableCompatGroups.length > 0) {
    return (
      <div className={styles.empty}>
        No columns available with one of the accepted types:{' '}
        {acceptableCompatGroups.join(' | ')}.
      </div>
    );
  }

  return (
    <div className={styles.tabSearchableList}>
      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search columns…"
        className={styles.tabSearchInput}
        spellCheck={false}
      />
      {filtered.length === 0 ? (
        <div className={styles.empty}>No columns match “{search}”.</div>
      ) : (
        <ul className={styles.columnsList} role="listbox">
          {filtered.map((c) => {
            const isSelected = c.name === selected;
            // A pick whose base type differs from the target is wrapped in
            // cast(column → target) on commit — flag it with a "Cast" badge
            // so the user knows the column won't map verbatim. Same-type
            // columns show their type label.
            const needsCast =
              targetBaseType != null && normalizeDbType(c.type) !== targetBaseType;
            return (
              <li key={c.name}>
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`${styles.columnRow} ${isSelected ? styles.columnRowSelected : ''}`}
                  onClick={() => onPick(c.name)}
                >
                  <span className={styles.columnIcon}>
                    {renderDataTypeIcon(c.type, 13)}
                  </span>
                  <span className={styles.columnName}>{c.name}</span>
                  {needsCast ? (
                    <span className={styles.columnCast} title={`Cast ${c.type} → ${targetBaseType}`}>
                      Cast
                    </span>
                  ) : (
                    <span className={styles.columnType}>{getTypeLabel(c.type)}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────── Expressions tab
// Two modes:
//   • Catalog browse → flat list (search + detail preview) + Use button
//   • Form          → per-param renderer for the currently-committed
//                     expression, with a Change link to swap.
// The committed `ConditionValue` decides which mode renders. Re-opening
// the popover on an already-picked expression lands directly in form
// mode so users resume editing instantly.

// ── Catalog browse ──────────────────────────────────────────────────

function ExpressionsCatalog({
  onPick,
  allowedReturnTypes,
}: {
  onPick: (expr: ExpressionDef) => void;
  allowedReturnTypes?: string[];
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const visible = EXPRESSIONS.filter((e) => !e.hidden);
    const base = allowedReturnTypes && allowedReturnTypes.length
      ? visible.filter((e) => allowedReturnTypes.includes(e.returnType))
      : visible;
    const sorted = [...base].sort((a, b) => a.name.localeCompare(b.name));
    const q = search.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.id.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q),
    );
  }, [search, allowedReturnTypes]);

  const selected = selectedId ? getExpression(selectedId) ?? null : null;

  return (
    <div className={styles.expressionsPane}>
      <div className={styles.expressionsList}>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search expressions…"
          className={styles.tabSearchInput}
          spellCheck={false}
        />
        {filtered.length === 0 && (
          <div className={styles.empty}>No expressions match “{search}”.</div>
        )}
        {filtered.map((expr) => {
          const isSelected = expr.id === selectedId;
          return (
            <button
              key={expr.id}
              type="button"
              className={`${styles.expressionsListItem} ${isSelected ? styles.expressionsListItemActive : ''}`}
              onClick={() => setSelectedId(expr.id)}
              title={expr.description}
            >
              {expr.name}
            </button>
          );
        })}
      </div>
      <div className={styles.expressionsDetail}>
        {selected ? (
          <ExpressionDetail expr={selected} onUse={() => onPick(selected)} />
        ) : (
          <div className={styles.expressionsDetailEmpty}>
            Pick an expression on the left to see its parameters.
          </div>
        )}
      </div>
    </div>
  );
}

function ExpressionDetail({
  expr, onUse,
}: {
  expr: ExpressionDef;
  onUse: () => void;
}) {
  return (
    <div className={styles.expressionsDetailInner}>
      <div className={styles.expressionsDetailHead}>
        <span className={styles.expressionsDetailTitle}>{expr.name}</span>
        <span className={styles.expressionsDetailVersion}>{expr.version}</span>
      </div>
      <p className={styles.expressionsDetailDesc}>{expr.description}</p>
      {expr.params.length > 0 && (
        <>
          <div className={styles.expressionsDetailParamsLabel}>Parameters:</div>
          <ul className={styles.expressionsDetailParams}>
            {expr.params.map((p) => (
              <li key={p.name}>
                <span className={styles.expressionsDetailParamName}>{p.label}</span>
                {p.kind === 'value' && p.variadic && (
                  <span className={styles.expressionsDetailParamType}> — variadic{p.baseType ? ` ${p.baseType}` : ''}</span>
                )}
                {p.kind === 'value' && !p.variadic && p.baseType && (
                  <span className={styles.expressionsDetailParamType}> — {p.baseType}</span>
                )}
                {p.kind === 'enum' && (
                  <span className={styles.expressionsDetailParamType}> — enum</span>
                )}
                {p.kind === 'boolean' && (
                  <span className={styles.expressionsDetailParamType}> — toggle</span>
                )}
                {p.kind === 'branches' && (
                  <span className={styles.expressionsDetailParamType}> — when/then pairs</span>
                )}
                {p.description && (
                  <span className={styles.expressionsDetailParamDesc}>{p.description}</span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {expr.examples && expr.examples.length > 0 && (
        <>
          <div className={styles.expressionsDetailParamsLabel}>Example:</div>
          <code className={styles.expressionsDetailExample}>{expr.examples[0]}</code>
        </>
      )}
      <button type="button" className={styles.expressionsUseBtn} onClick={onUse}>
        Use this expression
      </button>
    </div>
  );
}

// ── Form mode ───────────────────────────────────────────────────────
// Renders a per-param form for the committed expression. Each param
// kind has a dedicated sub-component (ValueParamField / VariadicParam
// Field / EnumParamField / BranchesParamField). All onChange updates
// flow up to the parent via the shared `updateArg(name, next)`
// callback, which produces a fresh args record and commits it.

export function ExpressionForm({
  def, args, columns, onChangeArgs, onSwap, portal = false, hideHeader = false, inline = false,
}: {
  def: ExpressionDef;
  args: Record<string, ExpressionArg>;
  columns: SchemaColumn[];
  onChangeArgs: (next: Record<string, ExpressionArg>) => void;
  onSwap: () => void;
  // Portal the nested per-param condition popovers (needed when this
  // form is rendered inside an `overflow`-clipped card).
  portal?: boolean;
  // Skip the "fx <name> · Change" header + description — used when the
  // parent already surfaces the expression selector (the data-
  // expectations card renders the picker above and the params below).
  hideHeader?: boolean;
  // Recursive inline mode: each param slot picks via the tri-menu
  // (externalExpressionForm) and, when its value is itself an
  // expression, expands that expression's param form inline below —
  // so a nested And-in-And-in-… renders as a tree in the card.
  inline?: boolean;
}) {
  const updateArg = (name: string, next: ExpressionArg) => {
    onChangeArgs({ ...args, [name]: next });
  };

  const params = def.params.length === 0
    ? (hideHeader ? null : (
        <div className={styles.expressionFormZeroArgs}>
          This expression takes no parameters — nothing to configure.
        </div>
      ))
    : (
        <div className={styles.expressionFormParams}>
          {def.params.map((p) => (
            <ParamField
              key={p.name}
              param={p}
              value={args[p.name]}
              columns={columns}
              portal={portal}
              inline={inline}
              onChange={(v) => updateArg(p.name, v)}
            />
          ))}
        </div>
      );

  // Card mode (hideHeader): render just the param fields — the
  // `expressionFormPane` wrapper carries popover-only sizing (fixed
  // height + negative bleed margins) that would break the card.
  if (hideHeader) return params;

  return (
    <div className={styles.expressionFormPane}>
      <div className={styles.expressionFormHead}>
        <span className={styles.expressionFormName}>
          <span className={styles.expressionFormFx}>fx</span> {def.name}
        </span>
        <span className={styles.expressionsDetailVersion}>{def.version}</span>
        <button type="button" className={styles.expressionFormChange} onClick={onSwap}>
          Change
        </button>
      </div>
      <p className={styles.expressionFormDesc}>{def.description}</p>
      {params}
    </div>
  );
}

function ParamField({
  param, value, columns, onChange, portal = false, inline = false,
}: {
  param: ExpressionDef['params'][number];
  value: ExpressionArg | undefined;
  columns: SchemaColumn[];
  onChange: (next: ExpressionArg) => void;
  portal?: boolean;
  inline?: boolean;
}) {
  if (param.kind === 'value') {
    if (param.variadic) {
      return (
        <VariadicValueParam
          param={param}
          value={(value as ConditionValue[] | undefined) ?? []}
          columns={columns}
          portal={portal}
          inline={inline}
          onChange={onChange}
        />
      );
    }
    return (
      <SingleValueParam
        param={param}
        value={(value as ConditionValue | undefined) ?? null}
        columns={columns}
        portal={portal}
        inline={inline}
        onChange={onChange}
      />
    );
  }
  if (param.kind === 'enum') {
    return (
      <EnumParamField
        param={param}
        value={(value as string | undefined) ?? param.defaultValue ?? param.options[0]?.value ?? ''}
        onChange={onChange}
      />
    );
  }
  if (param.kind === 'boolean') {
    return (
      <BooleanParamField
        param={param}
        value={(value as boolean | undefined) ?? param.defaultValue ?? false}
        onChange={onChange}
      />
    );
  }
  // 'branches' — case-when editor. Scoped to the next iteration; the
  // form still renders so `case` doesn't appear broken.
  return <BranchesPlaceholder />;
}

function ParamLabel({
  text, required,
}: {
  text: string;
  required?: boolean;
}) {
  return (
    <label className={styles.paramFieldLabel}>
      {text}
      {required && <span className={styles.paramFieldRequired}>*</span>}
    </label>
  );
}

// Renders a committed expression's param form inline, indented under
// its slot. Recurses: ExpressionForm(inline) → ParamField(inline) →
// here again for any nested expression. Returns null for non-expression
// values, so a slot only expands when it holds an expression.
function NestedExpressionForm({
  value, columns, onChange,
}: {
  value: ConditionValue;
  columns: SchemaColumn[];
  onChange: (next: ConditionValue) => void;
}) {
  if (value?.kind !== 'expression') return null;
  const def = getExpression(value.expressionId);
  if (!def) return null;
  return (
    <div className={styles.inlineNested}>
      <ExpressionForm
        def={def}
        args={value.args}
        columns={columns}
        hideHeader
        portal
        inline
        onChangeArgs={(args) => onChange({ kind: 'expression', expressionId: value.expressionId, args })}
        onSwap={() => onChange(null)}
      />
    </div>
  );
}

function SingleValueParam({
  param, value, columns, onChange, portal = false, inline = false,
}: {
  param: Extract<ExpressionDef['params'][number], { kind: 'value' }>;
  value: ConditionValue;
  columns: SchemaColumn[];
  onChange: (next: ConditionValue) => void;
  portal?: boolean;
  inline?: boolean;
}) {
  return (
    <div className={styles.paramFieldRow}>
      <ParamLabel text={param.label} required={param.required} />
      <PipelineConditionInput
        value={value}
        onChange={onChange}
        columns={columns}
        placeholder="Column, expression, or value"
        defaultTab={param.defaultTab}
        targetBaseType={param.baseType}
        typeLocked={param.typeLocked}
        acceptableCompatGroups={param.acceptableCompatGroups}
        expressionReturnTypes={param.expressionReturnTypes}
        portal={portal}
        externalExpressionForm={inline}
      />
      {inline && <NestedExpressionForm value={value} columns={columns} onChange={onChange} />}
    </div>
  );
}

function VariadicValueParam({
  param, value, columns, onChange, portal = false, inline = false,
}: {
  param: Extract<ExpressionDef['params'][number], { kind: 'value' }>;
  value: ConditionValue[];
  columns: SchemaColumn[];
  onChange: (next: ConditionValue[]) => void;
  portal?: boolean;
  inline?: boolean;
}) {
  const addSlot = () => onChange([...value, null]);
  const removeSlot = (i: number) => onChange(value.filter((_, idx) => idx !== i));
  const updateSlot = (i: number, next: ConditionValue) =>
    onChange(value.map((item, idx) => (idx === i ? next : item)));

  return (
    <div className={styles.paramFieldRow}>
      <ParamLabel text={param.label} required={param.required} />
      <div className={styles.variadicList}>
        {value.length === 0 && (
          <div className={styles.variadicEmpty}>No values yet — add one to start.</div>
        )}
        {value.map((slot, i) => (
          <div key={i} className={styles.variadicRow}>
            <div className={styles.variadicRowHead}>
              <PipelineConditionInput
                value={slot}
                onChange={(v) => updateSlot(i, v)}
                columns={columns}
                placeholder="Column, expression, or value"
                defaultTab={param.defaultTab}
                targetBaseType={param.baseType}
                typeLocked={param.typeLocked}
                acceptableCompatGroups={param.acceptableCompatGroups}
                expressionReturnTypes={param.expressionReturnTypes}
                portal={portal}
                externalExpressionForm={inline}
              />
              <button
                type="button"
                className={styles.variadicRemove}
                onClick={() => removeSlot(i)}
                aria-label="Remove value"
                title="Remove"
              >
                <Trash2 size={12} />
              </button>
            </div>
            {inline && <NestedExpressionForm value={slot} columns={columns} onChange={(v) => updateSlot(i, v)} />}
          </div>
        ))}
        <button type="button" className={styles.variadicAdd} onClick={addSlot}>
          <Plus size={12} />
          <span>Add item</span>
        </button>
      </div>
    </div>
  );
}

function EnumParamField({
  param, value, onChange,
}: {
  param: Extract<ExpressionDef['params'][number], { kind: 'enum' }>;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className={styles.paramFieldRow}>
      <ParamLabel text={param.label} required={param.required} />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={styles.enumSelect}
      >
        {param.options.map((opt) => (
          <option key={opt.value} value={opt.value}>{opt.label}</option>
        ))}
      </select>
    </div>
  );
}

// Boolean toggle param (e.g. "Ignore case") — a switch + inline label.
function BooleanParamField({
  param, value, onChange,
}: {
  param: Extract<ExpressionDef['params'][number], { kind: 'boolean' }>;
  value: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className={styles.boolParamRow}>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        className={`${styles.boolToggle} ${value ? styles.boolToggleOn : ''}`}
        onClick={() => onChange(!value)}
      >
        <span className={styles.boolToggleKnob} />
      </button>
      <span className={styles.boolParamLabel}>{param.label}</span>
    </div>
  );
}

function BranchesPlaceholder() {
  return (
    <div className={styles.branchesPlaceholder}>
      Case-when editor coming next — pick a different expression for now.
    </div>
  );
}
