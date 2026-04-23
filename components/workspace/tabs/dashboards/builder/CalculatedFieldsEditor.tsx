// components/workspace/tabs/dashboards/builder/CalculatedFieldsEditor.tsx
/**
 * CalculatedFieldsEditor — derived columns editor (3.F)
 *
 * Inline list + add form. Each row:
 *   - name (identifier)
 *   - expression (arithmetic over real columns)
 *   - delete
 *
 * Validates name and expression before save:
 *   - Name must be a valid identifier (alphanumeric + underscore, no leading digit)
 *   - Name must not collide with an existing real column
 *   - Expression must parse cleanly via the calc-eval parser
 *
 * Calculated fields are evaluated per-row in WidgetChart (post-fetch). The
 * editor lives next to the dataset's results because it's a property of the
 * dataset, not the widget.
 */

'use client';

import React, { useMemo, useState } from 'react';
import type { CalculatedField, DatasetColumn } from './types';
import { validateExpression, validateFieldName } from '@/lib/dashboards/calc-eval';

interface Props {
  /** Existing calculated fields on the dataset. */
  fields: CalculatedField[];
  /** Real columns in the dataset (used for collision detection + reference list). */
  columns: DatasetColumn[];
  /** Persist the next list. Undefined ⇒ remove the array entirely from the dataset. */
  onChange: (next: CalculatedField[]) => void;
}

interface Draft {
  name: string;
  expression: string;
  /** Set when editing an existing field; otherwise undefined for new entries. */
  editingName?: string;
}

const EMPTY_DRAFT: Draft = { name: '', expression: '' };

export default function CalculatedFieldsEditor({ fields, columns, onChange }: Props) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  const realNames = useMemo(() => new Set(columns.map(c => c.name)), [columns]);

  // Validate the draft on every keystroke so the Save button reflects state.
  const draftValidation = useMemo<{ ok: boolean; nameError?: string; exprError?: string }>(() => {
    if (!draft) return { ok: true };
    const nameCheck = validateFieldName(draft.name.trim());
    if (!nameCheck.ok) return { ok: false, nameError: nameCheck.error };

    const trimmedName = draft.name.trim();
    if (trimmedName !== draft.editingName && realNames.has(trimmedName)) {
      return { ok: false, nameError: `"${trimmedName}" already exists as a real column` };
    }
    if (trimmedName !== draft.editingName && fields.some(f => f.name === trimmedName)) {
      return { ok: false, nameError: `"${trimmedName}" already exists as a calculated field` };
    }

    const exprCheck = validateExpression(draft.expression);
    if (!exprCheck.ok) return { ok: false, exprError: exprCheck.error };

    return { ok: true };
  }, [draft, fields, realNames]);

  const startNew = () => setDraft({ ...EMPTY_DRAFT });
  const startEdit = (field: CalculatedField) => setDraft({
    name: field.name, expression: field.expression, editingName: field.name,
  });
  const cancel = () => setDraft(null);

  const save = () => {
    if (!draft || !draftValidation.ok) return;
    const trimmedName = draft.name.trim();
    const next: CalculatedField = { name: trimmedName, expression: draft.expression.trim() };
    if (draft.editingName) {
      onChange(fields.map(f => f.name === draft.editingName ? next : f));
    } else {
      onChange([...fields, next]);
    }
    setDraft(null);
  };

  const remove = (name: string) => {
    onChange(fields.filter(f => f.name !== name));
  };

  return (
    <div style={{
      borderTop: '1px solid var(--ws-border-subtle)',
      background: 'var(--ws-bg-subtle)',
      padding: '8px 14px 10px', flexShrink: 0,
    }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 6, marginBottom: collapsed ? 0 : 6,
      }}>
        <button
          type="button"
          onClick={() => setCollapsed(c => !c)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand calculated fields' : 'Collapse calculated fields'}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 4,
            border: 'none', background: 'transparent',
            color: 'var(--ws-text-secondary)', fontSize: 11, fontWeight: 700,
            textTransform: 'uppercase', letterSpacing: '.4px',
            cursor: 'pointer', padding: 0, fontFamily: 'inherit',
          }}
        >
          <svg width="9" height="9" viewBox="0 0 9 9" fill="none" stroke="currentColor" strokeWidth="1.6"
            style={{ transform: collapsed ? 'rotate(-90deg)' : 'rotate(0)', transition: 'transform .15s' }}>
            <path d="M2 3l2.5 3L7 3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span style={{ fontSize: 11, fontFamily: 'serif' }}>ƒ</span>
          Calculated fields
          {fields.length > 0 && (
            <span style={{
              padding: '1px 6px', background: 'var(--ws-accent-amber-softer)',
              border: '1px solid var(--ws-accent-amber-border)', borderRadius: 8,
              color: 'var(--ws-accent-amber)', fontSize: 9, fontWeight: 700,
              marginLeft: 2,
            }}>
              {fields.length}
            </span>
          )}
        </button>
        {!collapsed && !draft && (
          <button
            type="button"
            onClick={startNew}
            style={{
              marginLeft: 'auto',
              padding: '3px 8px', borderRadius: 4,
              border: '1px dashed var(--ws-border)',
              background: 'transparent', color: 'var(--ws-text-tertiary)',
              fontSize: 11, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit',
            }}
          >
            + Add field
          </button>
        )}
      </div>

      {!collapsed && (
        <>
          {fields.length === 0 && !draft && (
            <div style={{ fontSize: 11, color: 'var(--ws-text-quaternary)', lineHeight: 1.5, padding: '4px 0' }}>
              Derived columns evaluated per row in the browser. Example:{' '}
              <code style={{ fontFamily: "'SF Mono', monospace", fontSize: 11, color: 'var(--ws-text-secondary)' }}>
                margin = (revenue - cost) / revenue * 100
              </code>
              . Works in tables and any widget consuming raw rows.
            </div>
          )}

          {fields.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: draft ? 8 : 0 }}>
              {fields.map(f => (
                <div key={f.name} style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '4px 8px', borderRadius: 4,
                  background: 'var(--ws-bg-elevated)',
                  border: '1px solid var(--ws-border-subtle)',
                  fontSize: 11.5,
                }}>
                  <span style={{ fontSize: 10, color: 'var(--ws-accent-amber)', fontFamily: 'serif', flexShrink: 0 }}>ƒ</span>
                  <span style={{
                    fontWeight: 600, color: 'var(--ws-text)',
                    minWidth: 80, maxWidth: 140,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>
                    {f.name}
                  </span>
                  <span style={{
                    flex: 1, fontFamily: "'SF Mono', monospace", fontSize: 11,
                    color: 'var(--ws-text-secondary)',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>
                    {f.expression}
                  </span>
                  <button
                    type="button" onClick={() => startEdit(f)} title="Edit"
                    style={{
                      border: 'none', background: 'transparent',
                      color: 'var(--ws-text-tertiary)', cursor: 'pointer', padding: 2,
                    }}>
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4">
                      <path d="M8 2l2 2-6 6H2v-2z" />
                    </svg>
                  </button>
                  <button
                    type="button" onClick={() => remove(f.name)} title="Remove"
                    style={{
                      border: 'none', background: 'transparent',
                      color: 'var(--ws-text-tertiary)', cursor: 'pointer', padding: 2,
                    }}>
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M2 3h8M5 3V2h2v1M3 3l.5 7h5L9 3" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </div>
              ))}
            </div>
          )}

          {draft && (
            <div style={{
              padding: '8px 10px', borderRadius: 4,
              background: 'var(--ws-bg-elevated)',
              border: '1px solid var(--ws-border)',
              display: 'flex', flexDirection: 'column', gap: 6,
            }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <label style={{ fontSize: 9, color: 'var(--ws-text-quaternary)', fontWeight: 700, letterSpacing: '.3px', textTransform: 'uppercase' }}>
                  Name
                </label>
                <input
                  value={draft.name}
                  onChange={e => setDraft(d => d && { ...d, name: e.target.value })}
                  placeholder="margin_pct"
                  autoFocus
                  style={{
                    padding: '4px 8px', border: `1px solid ${draftValidation.nameError ? 'var(--ws-accent-error)' : 'var(--ws-border)'}`,
                    borderRadius: 4, background: 'var(--ws-input-bg)', color: 'var(--ws-text)',
                    fontSize: 12, fontFamily: 'inherit',
                  }}
                />
                {draftValidation.nameError && (
                  <span style={{ fontSize: 10, color: 'var(--ws-accent-error)' }}>{draftValidation.nameError}</span>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <label style={{ fontSize: 9, color: 'var(--ws-text-quaternary)', fontWeight: 700, letterSpacing: '.3px', textTransform: 'uppercase' }}>
                  Expression
                </label>
                <textarea
                  value={draft.expression}
                  onChange={e => setDraft(d => d && { ...d, expression: e.target.value })}
                  placeholder="(revenue - cost) / revenue * 100"
                  rows={2}
                  style={{
                    padding: '5px 8px', border: `1px solid ${draftValidation.exprError ? 'var(--ws-accent-error)' : 'var(--ws-border)'}`,
                    borderRadius: 4, background: 'var(--ws-input-bg)', color: 'var(--ws-text)',
                    fontSize: 12, fontFamily: "'SF Mono', monospace", lineHeight: 1.4,
                    resize: 'vertical',
                  }}
                />
                {draftValidation.exprError && (
                  <span style={{ fontSize: 10, color: 'var(--ws-accent-error)' }}>{draftValidation.exprError}</span>
                )}
                {!draftValidation.exprError && columns.length > 0 && (
                  <span style={{ fontSize: 10, color: 'var(--ws-text-quaternary)', lineHeight: 1.4 }}>
                    Use column names: {columns.slice(0, 8).map(c => c.name).join(', ')}{columns.length > 8 ? `, …` : ''}.
                    Operators: + − × ÷ % ( ).
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button
                  type="button" onClick={cancel}
                  style={{
                    padding: '4px 10px', border: '1px solid var(--ws-border)',
                    background: 'transparent', color: 'var(--ws-text-tertiary)',
                    borderRadius: 4, cursor: 'pointer',
                    fontSize: 11.5, fontWeight: 600, fontFamily: 'inherit',
                  }}>
                  Cancel
                </button>
                <button
                  type="button" onClick={save} disabled={!draftValidation.ok}
                  style={{
                    padding: '4px 12px', borderRadius: 4,
                    border: '1px solid var(--ws-accent-primary)',
                    background: draftValidation.ok ? 'var(--ws-accent-primary)' : 'var(--ws-bg-subtle)',
                    color: draftValidation.ok ? 'var(--ws-text-on-accent)' : 'var(--ws-text-quaternary)',
                    fontSize: 11.5, fontWeight: 600,
                    cursor: draftValidation.ok ? 'pointer' : 'not-allowed',
                    fontFamily: 'inherit',
                  }}>
                  {draft.editingName ? 'Save' : 'Add'}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
