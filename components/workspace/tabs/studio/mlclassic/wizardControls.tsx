'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { PopoverMenu } from './wizardPopover';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// Shared form controls used across wizard steps. Generic shapes
// (string options, primitive values) — keep TrainingDatasetCard's
// column-aware ColumnSelect / ColumnMultiSelect separate.
// ─────────────────────────────────────────────────────────────────────

function ChevronDown({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function TickIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--ws-accent-primary)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

type OptionShape = { value: string; label: string; description?: string };
type Opt = string | OptionShape;

function normalize(options: Opt[]): OptionShape[] {
  return options.map(o => (typeof o === 'string' ? { value: o, label: o } : o));
}

// ─────────────────────────────────────────────────────────────────────
// NumberInput — text input with vertical spinner buttons, optional suffix
// ─────────────────────────────────────────────────────────────────────

export function NumberInput({
  value, onChange, suffix, min, max, step = 1, placeholder, disabled,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  suffix?: string;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState(value === null ? '' : String(value));

  // Keep local text in sync if value changes externally
  useEffect(() => { setText(value === null ? '' : String(value)); }, [value]);

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '') { onChange(null); return; }
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return;
    let clamped = n;
    if (typeof min === 'number') clamped = Math.max(min, clamped);
    if (typeof max === 'number') clamped = Math.min(max, clamped);
    onChange(clamped);
  };

  const bump = (delta: number) => {
    const current = value ?? (typeof min === 'number' ? min : 0);
    const next = current + delta;
    let clamped = next;
    if (typeof min === 'number') clamped = Math.max(min, clamped);
    if (typeof max === 'number') clamped = Math.min(max, clamped);
    onChange(clamped);
  };

  return (
    <div className={s.numberInputContainer}>
      <div className={`${s.numberInputWrap} ${disabled ? s.controlDisabled : ''}`}>
        <input
          type="text"
          inputMode="numeric"
          className={s.numberInputField}
          value={text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => commit(text)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(text); }
            if (e.key === 'ArrowUp')   { e.preventDefault(); bump(step); }
            if (e.key === 'ArrowDown') { e.preventDefault(); bump(-step); }
          }}
          placeholder={placeholder}
        />
        <div className={s.numberInputSpinner}>
          <button type="button" tabIndex={-1} disabled={disabled} onClick={() => bump(step)} aria-label="Increase">
            <svg width="8" height="6" viewBox="0 0 8 6" fill="currentColor"><path d="M4 0L0 5h8z" /></svg>
          </button>
          <button type="button" tabIndex={-1} disabled={disabled} onClick={() => bump(-step)} aria-label="Decrease">
            <svg width="8" height="6" viewBox="0 0 8 6" fill="currentColor"><path d="M4 6L0 1h8z" /></svg>
          </button>
        </div>
      </div>
      {suffix && <span className={s.numberInputSuffix}>{suffix}</span>}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// SingleSelect — generic single-select dropdown
// ─────────────────────────────────────────────────────────────────────

export function SingleSelect({
  value, options, onChange, placeholder, disabled, searchable, menuMinWidth,
}: {
  value: string | null;
  options: Opt[];
  onChange: (v: string | null) => void;
  placeholder?: string;
  disabled?: boolean;
  /** Show a filter input at the top of the menu. */
  searchable?: boolean;
  /** Allow the menu to be wider than the trigger (useful when options
   *  include descriptions that need more space). */
  menuMinWidth?: number;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const opts = normalize(options);
  const selected = opts.find(o => o.value === value);

  const q = query.trim().toLowerCase();
  const filteredOpts = q
    ? opts.filter(o =>
        o.value.toLowerCase().includes(q) ||
        o.label.toLowerCase().includes(q) ||
        (o.description?.toLowerCase().includes(q) ?? false)
      )
    : opts;

  // Reset filter when menu closes
  useEffect(() => { if (!open) setQuery(''); }, [open]);

  return (
    <div className={s.selectWrap}>
      <button
        ref={triggerRef}
        type="button"
        className={`${s.selectTrigger} ${disabled ? s.controlDisabled : ''}`}
        onClick={() => !disabled && setOpen(o => !o)}
        disabled={disabled}
      >
        <span className={`${s.selectValue} ${!value ? s.selectPlaceholder : ''}`}>
          {selected?.label || placeholder || 'Select…'}
        </span>
        <ChevronDown />
      </button>
      <PopoverMenu
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={triggerRef}
        className={s.selectMenu}
        minWidth={menuMinWidth}
      >
        {searchable && (
          <div className={s.selectMenuFilter}>
            <div className={s.selectMenuFilterWrap}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                className={s.selectMenuFilterInput}
                placeholder="Filter..."
                value={query}
                onChange={e => setQuery(e.target.value)}
                autoFocus
                onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}
              />
            </div>
          </div>
        )}
        {filteredOpts.length === 0 ? (
          <div className={s.selectOptionEmpty}>{q ? `No matches for "${query}"` : 'No options available'}</div>
        ) : filteredOpts.map(opt => {
          const isActive = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              className={`${s.selectOption} ${isActive ? s.selectOptionActive : ''}`}
              onClick={() => { onChange(opt.value); setOpen(false); }}
            >
              <span className={s.selectOptionTickSlot}>{isActive && <TickIcon />}</span>
              {opt.description ? (
                <div className={s.selectOptionTextStack}>
                  <span className={s.selectOptionStackedName}>{opt.label}</span>
                  <span className={s.selectOptionDesc}>{opt.description}</span>
                </div>
              ) : (
                <span className={s.selectOptionName}>{opt.label}</span>
              )}
            </button>
          );
        })}
      </PopoverMenu>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// MultiSelectChips — generic multi-select with chips trigger + checkbox menu
// ─────────────────────────────────────────────────────────────────────

export function MultiSelectChips({
  values, options, onChange, placeholder, disabled, maxPills = 4,
}: {
  values: string[];
  options: Opt[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
  maxPills?: number;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const opts = normalize(options);
  const safeValues = values ?? [];
  const valueSet = new Set(safeValues);

  const toggle = (v: string) => {
    if (valueSet.has(v)) onChange(safeValues.filter(x => x !== v));
    else onChange([...safeValues, v]);
  };

  const pillsToShow = safeValues.slice(0, maxPills);
  const overflow = safeValues.length - pillsToShow.length;

  return (
    <div className={s.selectWrap}>
      <button
        ref={triggerRef}
        type="button"
        className={`${s.selectTrigger} ${disabled ? s.controlDisabled : ''}`}
        onClick={() => !disabled && setOpen(o => !o)}
        disabled={disabled}
      >
        {safeValues.length === 0 ? (
          <span className={`${s.selectValue} ${s.selectPlaceholder}`}>{placeholder || 'Select values…'}</span>
        ) : (
          <span className={s.multiSelectPills}>
            {pillsToShow.map(v => <span key={v} className={s.multiSelectPill}>{v}</span>)}
            {overflow > 0 && <span className={s.multiSelectMoreCount}>+{overflow}</span>}
          </span>
        )}
        <ChevronDown />
      </button>
      <PopoverMenu open={open} onClose={() => setOpen(false)} triggerRef={triggerRef} className={s.selectMenu}>
        {opts.map(opt => {
          const isActive = valueSet.has(opt.value);
          return (
            <button
              key={opt.value}
              type="button"
              className={s.selectOption}
              onClick={() => toggle(opt.value)}
            >
              <span className={`${s.selectOptionCheckbox} ${isActive ? s.selectOptionCheckboxActive : ''}`}>
                {isActive && (
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-on-accent)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </span>
              <span className={s.selectOptionName}>{opt.label}</span>
            </button>
          );
        })}
      </PopoverMenu>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// MultiTagInput — free-form values entered as chips. Used for things like
// quantile levels where the user types arbitrary numbers.
// ─────────────────────────────────────────────────────────────────────

export function MultiTagInput<T>({
  values, onChange, parse, format, validate, placeholder, disabled,
}: {
  values: T[];
  onChange: (next: T[]) => void;
  parse: (raw: string) => T | null;
  format?: (v: T) => string;
  validate?: (v: T) => boolean;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState('');
  const fmt = format ?? ((v: T) => String(v));

  const commit = () => {
    if (!draft.trim()) return;
    const parsed = parse(draft.trim());
    if (parsed === null) { setDraft(''); return; }
    if (validate && !validate(parsed)) { setDraft(''); return; }
    onChange([...values, parsed]);
    setDraft('');
  };

  const remove = (idx: number) => {
    const next = [...values];
    next.splice(idx, 1);
    onChange(next);
  };

  return (
    <div className={`${s.tagInputWrap} ${disabled ? s.controlDisabled : ''}`}>
      {values.map((v, i) => (
        <span key={`${fmt(v)}-${i}`} className={s.tagInputChip}>
          {fmt(v)}
          <button type="button" disabled={disabled} onClick={() => remove(i)} aria-label="Remove">×</button>
        </span>
      ))}
      <input
        type="text"
        className={s.tagInputField}
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); }
          if (e.key === 'Backspace' && draft === '' && values.length > 0) {
            remove(values.length - 1);
          }
        }}
        onBlur={() => commit()}
        placeholder={values.length === 0 ? placeholder : ''}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Checkbox — square checkbox + inline label
// ─────────────────────────────────────────────────────────────────────

export function Checkbox({
  checked, onChange, label, disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={s.checkboxRow}
      onClick={() => !disabled && onChange(!checked)}
      disabled={disabled}
    >
      <span className={`${s.checkboxBox} ${checked ? s.checkboxBoxActive : ''}`}>
        {checked && (
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-on-accent)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        )}
      </span>
      {label && <span className={s.checkboxLabel}>{label}</span>}
    </button>
  );
}

// ─────────────────────────────────────────────────────────────────────
// TextInput — plain single-line text input (e.g. custom column names)
// ─────────────────────────────────────────────────────────────────────

export function TextInput({
  value, onChange, placeholder, disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <input
      type="text"
      className={`${s.textInput} ${disabled ? s.controlDisabled : ''}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      disabled={disabled}
    />
  );
}

// ─────────────────────────────────────────────────────────────────────
// JsonEditor — textarea with line-number gutter + on-blur JSON parse
// validation. Lightweight: no syntax highlighting library, no Monaco
// dependency. The placeholder shows `{}` so an empty editor still
// communicates "JSON object expected". Validation error surfaces below.
// ─────────────────────────────────────────────────────────────────────

export function JsonEditor({
  value, onChange, placeholder, minHeight = 240, disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  minHeight?: number;
  disabled?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  const validate = useCallback((text: string) => {
    if (!text.trim()) { setError(null); return; }
    try { JSON.parse(text); setError(null); }
    catch (e) {
      const raw = (e as Error).message;
      // Strip "JSON.parse:" / "Unexpected token" prefixes for a cleaner UX
      const cleaned = raw.replace(/^JSON\.parse: /, '').replace(/in JSON at position \d+$/, '').trim();
      setError(cleaned || 'Invalid JSON');
    }
  }, []);

  // Validate whenever the value changes externally (e.g. reset)
  useEffect(() => { validate(value); }, [value, validate]);

  // Sync the gutter's scroll position with the textarea so line numbers
  // track the visible content when it overflows the visible area.
  const syncScroll = () => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const lineCount = Math.max(1, value.split('\n').length);
  const lines = Array.from({ length: lineCount }, (_, i) => i + 1);

  return (
    <div className={s.jsonEditorOuter}>
      <div
        className={`${s.jsonEditorWrap} ${error ? s.jsonEditorWrapError : ''} ${disabled ? s.controlDisabled : ''}`}
        style={{ minHeight }}
      >
        <div ref={gutterRef} className={s.jsonEditorGutter}>
          {lines.map(n => <div key={n} className={s.jsonEditorLineNum}>{n}</div>)}
        </div>
        <textarea
          ref={textareaRef}
          className={s.jsonEditorField}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onScroll={syncScroll}
          onBlur={() => validate(value)}
          placeholder={placeholder || '{}'}
          spellCheck={false}
        />
      </div>
      {error && (
        <div className={s.jsonEditorError}>Invalid JSON: {error}</div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Toggle (switch) — for enabling optional sub-cards
// ─────────────────────────────────────────────────────────────────────

export function Toggle({
  value, onChange, label, disabled,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <div className={s.toggleRow}>
      <button
        type="button"
        className={`${s.toggle} ${value ? s.toggleOn : ''} ${disabled ? s.controlDisabled : ''}`}
        onClick={() => !disabled && onChange(!value)}
        disabled={disabled}
        aria-pressed={value}
      >
        <span className={s.toggleKnob} />
      </button>
      {label && <span className={s.toggleLabel}>{label}</span>}
    </div>
  );
}
