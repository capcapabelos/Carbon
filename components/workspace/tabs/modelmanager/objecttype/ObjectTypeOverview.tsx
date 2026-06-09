// components/workspace/tabs/modelmanager/objecttype/ObjectTypeOverview.tsx
'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import styles from './objecttype.module.css';
import type { ObjectTypeData, PropertyData, LinkTypeData } from './ObjectTypeView';
import LinkTypeModal from '../LinkTypeModal';
import IconColorPicker, { renderIconByName } from './IconColorPicker';
import { STATUS_DEFS, findStatusDef, StatusBadge, ObjectTypeStatusIcon } from './objectTypeStatus';
import DarkTooltip from '../../../shared/DarkTooltip';
import { useDarkMode } from '@/context/DarkModeContext';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import OrphanIndicator from '@/components/sources/OrphanIndicator';

// ═══════════════════════════════════════════════════
// PROPS
// ═══════════════════════════════════════════════════

interface Props {
  objectType: ObjectTypeData;
  properties: PropertyData[];
  linkTypes: LinkTypeData[];
  objectCount: number;
  userId: string;
  onDeleted?: () => void;
  onFieldChanged?: (updates: Record<string, any>) => void;
}

// ═══════════════════════════════════════════════════
// INLINE EDITABLE TEXT FIELD
// ═══════════════════════════════════════════════════

function InlineField({
  value,
  placeholder,
  field,
  onSave,
  multiline,
}: {
  value: string;
  placeholder: string;
  field: string;
  onSave: (field: string, value: string) => void;
  multiline?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null);

  useEffect(() => { setDraft(value); }, [value]);
  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      const len = inputRef.current.value.length;
      inputRef.current.setSelectionRange(len, len);
    }
  }, [editing]);

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed !== value) onSave(field, trimmed);
  };

  const cancel = () => { setEditing(false); setDraft(value); };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !multiline) { e.preventDefault(); commit(); }
    if (e.key === 'Enter' && multiline && e.metaKey) { e.preventDefault(); commit(); }
    if (e.key === 'Escape') cancel();
  };

  if (editing) {
    const baseStyle: React.CSSProperties = {
      width: '100%', padding: '5px 8px', borderRadius: 4,
      border: '1px solid #2d72d2',
      boxShadow: '0 0 0 2px rgba(45,114,210,0.15)',
      fontSize: 13, color: 'var(--ws-text, #1c2127)', fontFamily: 'inherit',
      outline: 'none', background: 'var(--ws-bg-elevated, #fff)',
      resize: multiline ? 'vertical' as const : 'none' as const,
    };
    if (multiline) {
      return (
        <textarea
          ref={inputRef as React.RefObject<HTMLTextAreaElement>}
          style={{ ...baseStyle, minHeight: 48 }}
          value={draft} onChange={e => setDraft(e.target.value)}
          onBlur={commit} onKeyDown={handleKeyDown} placeholder={placeholder}
        />
      );
    }
    return (
      <input
        ref={inputRef as React.RefObject<HTMLInputElement>}
        style={baseStyle} value={draft}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit} onKeyDown={handleKeyDown} placeholder={placeholder}
      />
    );
  }

  const isEmpty = !value || value.trim() === '';
  return (
    <span
      onClick={() => setEditing(true)}
      style={{
        cursor: 'text', padding: '4px 8px', margin: '-4px -8px',
        borderRadius: 4, transition: 'background 0.12s',
        display: 'inline-block', minWidth: 60,
        color: isEmpty ? 'var(--ws-text-tertiary, #8a9ba8)' : undefined,
      }}
      onMouseEnter={e => { e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.04))'; }}
      onMouseLeave={e => { e.currentTarget.style.background = ''; }}
      title="Click to edit"
    >
      {isEmpty ? placeholder : value}
    </span>
  );
}

// ═══════════════════════════════════════════════════
// INLINE SELECT (Primary key, Title column)
// ═══════════════════════════════════════════════════

function InlineSelect({ value, options, field, onSave }: {
  value: string; options: string[]; field: string;
  onSave: (field: string, value: string) => void;
}) {
  return (
    <select value={value} onChange={e => onSave(field, e.target.value)}
      style={{
        padding: '3px 6px', borderRadius: 4, border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
        fontSize: 12, color: 'var(--ws-text, #1c2127)',
        fontFamily: "'SF Mono', 'Menlo', 'Consolas', monospace",
        background: 'var(--ws-bg, #fafbfc)', cursor: 'pointer', outline: 'none',
      }}>
      <option value="">— none —</option>
      {options.map(o => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}

// ═══════════════════════════════════════════════════
// STATUS CONTROL (sidebar)
// ═══════════════════════════════════════════════════

interface OtOption { id: string; name: string; color: string; icon?: string; status?: string }

const NOTICE_TEXT = 'The new status of this object type will also be applied to all properties of this object type and all link types that refer to this object type.';

function StatusControl({ value, onSave, objectTypeId }: { value: string; onSave: (s: string) => void; objectTypeId: string }) {
  const { darkMode } = useDarkMode();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = findStatusDef(value);
  const [sel, setSel] = useState(current.value);

  // Deprecation form (UI-only for now — only `status` is persisted)
  const [reason, setReason] = useState('');
  const [deadline, setDeadline] = useState('');
  const [replacedBy, setReplacedBy] = useState<OtOption | null>(null);
  const [replacedOpen, setReplacedOpen] = useState(false);
  const [otList, setOtList] = useState<OtOption[]>([]);

  useEffect(() => {
    if (!open) return;
    setSel(current.value);
    setReason('');
    setReplacedBy(null);
    setReplacedOpen(false);
    setDeadline(new Date().toISOString().slice(0, 10));
  }, [open, current.value]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  // Lazily load sibling object types for the "Replaced by" selector
  useEffect(() => {
    if (sel !== 'deprecated' || otList.length) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/model?');
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        setOtList(((data.objectTypes || []) as OtOption[]).filter(o => o.id !== objectTypeId && o.status !== 'archived'));
      } catch { /* selector stays empty */ }
    })();
    return () => { cancelled = true; };
  }, [sel, objectTypeId, otList.length]);

  const isDeprecated = sel === 'deprecated';
  const canSubmit = sel !== current.value && (!isDeprecated || (reason.trim().length > 0 && deadline.trim().length > 0));

  const labelStyle: React.CSSProperties = { fontSize: 12.5, fontWeight: 600, color: 'var(--ws-text, #1c2127)' };
  const helpStyle: React.CSSProperties = { fontSize: 11.5, color: 'var(--ws-text-tertiary, #8a9ba8)' };
  const reqStyle: React.CSSProperties = { color: 'var(--ws-text-tertiary, #8a9ba8)', fontWeight: 500 };

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button onClick={() => setOpen(v => !v)} style={{
        display: 'flex', alignItems: 'center', gap: 5,
        padding: '3px 8px', borderRadius: 3, border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
        background: 'var(--ws-bg-elevated, #fff)', cursor: 'pointer', fontSize: 12, fontWeight: 600,
        color: current.color, fontFamily: 'inherit',
      }}>
        {current.label}
        <svg width="8" height="8" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M4 6l4 4 4-4" /></svg>
      </button>

      {open && (
        <div style={{ position: 'absolute', top: '100%', right: 0, marginTop: 9, zIndex: 100, width: 560, maxWidth: 'calc(100vw - 32px)' }}>
          <div style={{
            position: 'relative', display: 'flex', flexDirection: 'column', maxHeight: 'min(72vh, 640px)',
            borderRadius: 4, background: 'var(--ws-bg-elevated, #fff)',
            border: `1px solid ${darkMode ? 'rgba(255,255,255,0.14)' : 'rgba(17,20,24,0.18)'}`,
            boxShadow: darkMode ? '0 10px 34px rgba(0,0,0,0.55)' : '0 10px 30px rgba(17,20,24,0.18)', overflow: 'hidden',
          }}>
            <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto', minHeight: 0 }}>
              {STATUS_DEFS.map(d => {
                const selected = sel === d.value;
                const isCurrent = d.value === current.value;
                return (
                  <div key={d.value} onClick={() => setSel(d.value)} style={{
                    display: 'flex', flexDirection: 'column', gap: 7, textAlign: 'left',
                    padding: '11px 12px', borderRadius: 3, cursor: 'pointer',
                    border: `1px solid ${selected ? '#2d72d2' : 'var(--ws-border, rgba(0,0,0,0.08))'}`,
                    background: selected ? 'rgba(45,114,210,0.06)' : 'transparent',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{
                        width: 15, height: 15, borderRadius: '50%', flexShrink: 0,
                        border: `2px solid ${selected ? '#2d72d2' : 'var(--ws-border-strong, #c0c7cf)'}`,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}>
                        {selected && <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#2d72d2' }} />}
                      </span>
                      <StatusBadge def={d} />
                      {isCurrent && <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8a9ba8)' }}>(current)</span>}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ws-text-secondary, #5c7080)', lineHeight: 1.5 }}>{d.desc}</div>

                    {selected && d.value !== 'active' && d.value !== 'promoted' && (
                      <div onClick={e => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', gap: 13, marginTop: 4, cursor: 'default' }}>
                        {/* Info notice */}
                        <div style={{
                          display: 'flex', gap: 9, padding: '10px 12px', borderRadius: 3,
                          background: 'rgba(45,114,210,0.08)', border: '1px solid rgba(45,114,210,0.20)',
                        }}>
                          <span style={{ flexShrink: 0, marginTop: 1, color: '#2d72d2', display: 'inline-flex' }}>{renderIconByName('info-sign', 14, '#2d72d2')}</span>
                          <span style={{ fontSize: 12, color: darkMode ? '#9cc2f5' : '#2862b0', lineHeight: 1.5 }}>{NOTICE_TEXT}</span>
                        </div>

                        {d.value === 'deprecated' && (
                          <>
                            {/* Description (required) */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                              <label style={labelStyle}>Description <span style={reqStyle}>(required)</span></label>
                              <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} style={{
                                width: '100%', resize: 'vertical', padding: '8px 10px', borderRadius: 3, fontFamily: 'inherit', fontSize: 13,
                                border: `1px solid ${reason.trim() ? 'var(--ws-border, rgba(0,0,0,0.15))' : '#d1545a'}`,
                                background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #1c2127)', outline: 'none', boxSizing: 'border-box',
                              }} />
                              <span style={helpStyle}>Why is this being deprecated?</span>
                            </div>

                            {/* Deadline (required) */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                              <label style={labelStyle}>Deadline <span style={reqStyle}>(required)</span></label>
                              <input type="date" value={deadline} onChange={e => setDeadline(e.target.value)} style={{
                                width: '100%', padding: '7px 10px', borderRadius: 3, fontFamily: 'inherit', fontSize: 13,
                                border: `1px solid ${deadline.trim() ? 'var(--ws-border, rgba(0,0,0,0.15))' : '#d1545a'}`,
                                background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #1c2127)', outline: 'none', boxSizing: 'border-box',
                              }} />
                              <span style={helpStyle}>When should people stop using this by?</span>
                            </div>

                            {/* Replaced by (optional) */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                              <label style={labelStyle}>Replaced by <span style={reqStyle}>(optional)</span></label>
                              <div>
                                <button type="button" onClick={() => setReplacedOpen(o => !o)} style={{
                                  width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                                  padding: '7px 10px', borderRadius: 3, border: '1px solid var(--ws-border, rgba(0,0,0,0.15))',
                                  background: 'var(--ws-bg-elevated, #fff)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13,
                                  color: replacedBy ? 'var(--ws-text, #1c2127)' : 'var(--ws-text-tertiary, #8a9ba8)',
                                }}>
                                  {replacedBy ? (
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                                      {renderIconByName(replacedBy.icon || 'cube', 16, replacedBy.color)}
                                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{replacedBy.name}</span>
                                      <ObjectTypeStatusIcon status={replacedBy.status} size={12} />
                                    </span>
                                  ) : <span>Select an object type…</span>}
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                                    {replacedBy && (
                                      <span role="button" onClick={(e) => { e.stopPropagation(); setReplacedBy(null); }} style={{ display: 'inline-flex', color: 'var(--ws-text-tertiary, #8a9ba8)' }}>
                                        {renderIconByName('small-cross', 14, 'currentColor')}
                                      </span>
                                    )}
                                    <span style={{ display: 'inline-flex', color: 'var(--ws-text-tertiary, #8a9ba8)' }}>{renderIconByName('chevron-down', 14, 'currentColor')}</span>
                                  </span>
                                </button>
                                {replacedOpen && (
                                  <div style={{
                                    marginTop: 4, border: '1px solid var(--ws-border, rgba(0,0,0,0.12))', borderRadius: 3,
                                    background: 'var(--ws-bg-elevated, #fff)', maxHeight: 180, overflowY: 'auto',
                                  }}>
                                    {otList.length === 0 && (
                                      <div style={{ padding: '10px 12px', fontSize: 12.5, color: 'var(--ws-text-tertiary, #8a9ba8)' }}>No other object types</div>
                                    )}
                                    {otList.map(ot => (
                                      <button key={ot.id} type="button" onClick={() => { setReplacedBy(ot); setReplacedOpen(false); }} style={{
                                        width: '100%', display: 'flex', alignItems: 'center', gap: 8, textAlign: 'left',
                                        padding: '8px 10px', border: 'none', background: 'transparent', cursor: 'pointer',
                                        fontFamily: 'inherit', fontSize: 13, color: 'var(--ws-text, #1c2127)',
                                      }}
                                        onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg, rgba(0,0,0,0.04))')}
                                        onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
                                        {renderIconByName(ot.icon || 'cube', 16, ot.color)}
                                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ot.name}</span>
                                        <ObjectTypeStatusIcon status={ot.status} size={13} style={{ marginLeft: 'auto' }} />
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                              <span style={helpStyle}>Is there another object type people should use instead of this one?</span>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div style={{ flexShrink: 0, padding: '10px 12px', borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button onClick={() => setOpen(false)} style={{ padding: '7px 14px', borderRadius: 3, border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #1c2127)', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
              <button disabled={!canSubmit} onClick={() => { onSave(sel); setOpen(false); }}
                style={{ padding: '7px 14px', borderRadius: 3, border: 'none', background: '#2d72d2', color: '#fff', fontSize: 13, fontWeight: 600, cursor: canSubmit ? 'pointer' : 'not-allowed', fontFamily: 'inherit', opacity: canSubmit ? 1 : 0.5 }}>
                Change status
              </button>
            </div>
          </div>
          {/* Caret pointing up toward the trigger */}
          <span style={{
            position: 'absolute', top: -6, right: 28, width: 11, height: 11, pointerEvents: 'none',
            background: 'var(--ws-bg-elevated, #fff)',
            borderTop: `1px solid ${darkMode ? 'rgba(255,255,255,0.14)' : 'rgba(17,20,24,0.18)'}`,
            borderLeft: `1px solid ${darkMode ? 'rgba(255,255,255,0.14)' : 'rgba(17,20,24,0.18)'}`,
            transform: 'rotate(45deg)', borderTopLeftRadius: 2,
          }} />
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════
// SERVICE ICON
// ═══════════════════════════════════════════════════

function ServiceIcon({ service }: { service: string }) {
  const s = (service || '').toLowerCase();
  if (s === 'drive' || s === 'google_drive')
    return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#4285F4" strokeWidth="1.8"><path d="M12 2L2 19.5h7.5L12 14l2.5 5.5H22L12 2z" /></svg>;
  if (s === 'gmail')
    return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#EA4335" strokeWidth="1.8" strokeLinecap="round"><rect x="2" y="4" width="20" height="16" rx="2" /><path d="M22 4L12 13 2 4" /></svg>;
  if (s === 'notion')
    return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 7h8M8 11h6M8 15h4" /></svg>;
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#57606a" strokeWidth="1.8" strokeLinecap="round"><ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" /><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" /></svg>;
}

// ═══════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════

export default function ObjectTypeOverview({
  objectType, properties, linkTypes, objectCount, userId, onDeleted, onFieldChanged,
}: Props) {
  const { darkMode } = useDarkMode();
  const [selectedLinkType, setSelectedLinkType] = useState<LinkTypeData | null>(null);
  const [showActions, setShowActions] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showActions) return;
    const handler = (e: MouseEvent) => {
      if (actionsRef.current && !actionsRef.current.contains(e.target as Node)) setShowActions(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showActions]);

  const handleDelete = useCallback(async () => {
    setDeleting(true);
    try {
      try { await fetch(`/api/model/objects/links?objectTypeId=${objectType.id}&scope=pending`, { method: 'DELETE' }); } catch {}
      const res = await fetch(`/api/model?id=${objectType.id}`, { method: 'DELETE' });
      if (res.ok) {
        toast.success(`"${objectType.name}" deleted successfully`, {
          description: `${objectCount} object${objectCount !== 1 ? 's' : ''}, ${properties.length} properties, and ${linkTypes.length} link type${linkTypes.length !== 1 ? 's' : ''} removed.`,
        });
        onDeleted?.();
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error('Failed to delete', { description: err.error || 'Unknown error' });
      }
    } catch { toast.error('Failed to delete object type'); }
    finally { setDeleting(false); setShowDeleteConfirm(false); setShowActions(false); }
  }, [userId, objectType.id, objectType.name, objectCount, properties.length, linkTypes.length, onDeleted]);

  const handleInlineSave = useCallback((field: string, value: string) => {
    onFieldChanged?.({ [field]: value });
  }, [onFieldChanged]);

  const handleIconColorChange = useCallback((icon: string, color: string) => {
    onFieldChanged?.({ icon, color });
  }, [onFieldChanged]);

  const handleStatusChange = useCallback((status: string) => {
    onFieldChanged?.({ status });
  }, [onFieldChanged]);

  const columnOptions = properties.map(p => p.column_name);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* ── Header (full width, above the 2-column grid) ── */}
      <div className={styles.ovHeader}>
          <IconColorPicker
            icon={objectType.icon || 'cube'}
            color={objectType.color || '#2d72d2'}
            onChangeIcon={(ic) => handleIconColorChange(ic, objectType.color || '#2d72d2')}
            onChangeColor={(c) => handleIconColorChange(objectType.icon || 'cube', c)}
          />
          <div className={styles.ovHeaderText}>
            <h1 className={styles.ovName} style={{ margin: 0 }}>
              <InlineField value={objectType.name} placeholder="Object type name" field="name" onSave={handleInlineSave} />
            </h1>
            <div className={styles.ovSubtitle}>
              Object type · {objectCount} object{objectCount !== 1 ? 's' : ''}
            </div>
          </div>

          <div ref={actionsRef} style={{ position: 'relative', marginLeft: 'auto' }}>
            <button onClick={() => setShowActions(v => !v)} style={{
              display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', borderRadius: 4,
              border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
              background: showActions ? 'var(--ws-bg-hover, rgba(0,0,0,0.04))' : 'var(--ws-bg-elevated, #fff)',
              color: 'var(--ws-text, #1c2127)', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit',
            }}>
              Actions
              <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6l4 4 4-4" /></svg>
            </button>
            {showActions && (
              <div style={{
                position: 'absolute', top: '100%', right: 0, marginTop: 4, width: 220, borderRadius: 6,
                background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
                boxShadow: darkMode ? '0 4px 16px rgba(0,0,0,0.4)' : '0 4px 16px rgba(0,0,0,0.12)',
                zIndex: 100, overflow: 'hidden',
              }}>
                {/* Delete — Promoted object types must be deprecated first */}
                {objectType.status === 'promoted' ? (
                  <DarkTooltip
                    label="Deprecate this object type before it can be permanently deleted."
                    maxWidth={240}
                    style={{ width: '100%', display: 'block', cursor: 'not-allowed' }}
                  >
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '10px 14px',
                      color: 'var(--ws-text-tertiary, #8a9ba8)', fontSize: 13, textAlign: 'left',
                      pointerEvents: 'none', boxSizing: 'border-box',
                    }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                        <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                      Delete object type
                    </div>
                  </DarkTooltip>
                ) : (
                  <button
                    onClick={() => { setShowActions(false); setShowDeleteConfirm(true); }}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '10px 14px',
                      border: 'none', background: 'transparent', color: '#c23030',
                      fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                    }}
                    onMouseEnter={e => (e.currentTarget.style.background = darkMode ? 'rgba(194,48,48,0.1)' : '#fff5f5')}
                    onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#c23030" strokeWidth="1.8" strokeLinecap="round">
                      <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    </svg>
                    Delete object type
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* ── 2-column grid (main metadata + sidebar) ── */}
        <div className={styles.overviewGrid}>
        {/* ── Main column ── */}
        <div className={styles.overviewMain}>
        {/* Metadata — inline editable */}
        <div className={styles.ovMeta}>
          <div className={styles.ovMetaRow}>
            <span className={styles.ovMetaLabel}>Plural name</span>
            <span className={styles.ovMetaValue}>
              <InlineField value={objectType.plural_name || `${objectType.name}s`} placeholder={`${objectType.name}s`} field="plural_name" onSave={handleInlineSave} />
            </span>
          </div>
          <div className={styles.ovMetaRow}>
            <span className={styles.ovMetaLabel}>Description</span>
            <span className={styles.ovMetaValue}>
              <InlineField value={objectType.description || ''} placeholder="Type here..." field="description" onSave={handleInlineSave} multiline />
            </span>
          </div>
          {objectType.dataset_name && (
            <div className={styles.ovMetaRow}>
              <span className={styles.ovMetaLabel}>Source dataset</span>
              <span className={styles.ovMetaValue} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {renderDatasetIcon(14)}
                {objectType.dataset_name}
                <OrphanIndicator orphaned={objectType.source_dataset_status === 'orphaned'} size={12} />
              </span>
            </div>
          )}
          <div className={styles.ovMetaRow}>
            <span className={styles.ovMetaLabel}>Primary key</span>
            <span className={styles.ovMetaValue}>
              <InlineSelect value={objectType.primary_key_column || ''} options={columnOptions} field="primary_key_column" onSave={handleInlineSave} />
            </span>
          </div>
          <div className={styles.ovMetaRow}>
            <span className={styles.ovMetaLabel}>Title column</span>
            <span className={styles.ovMetaValue}>
              <InlineSelect value={objectType.title_column || ''} options={columnOptions} field="title_column" onSave={handleInlineSave} />
            </span>
          </div>
        </div>
        </div>

      {/* ── Sidebar ── */}
      <div className={styles.overviewSidebar}>
        <div className={styles.sideCard}>
          <div className={styles.sideCardHeader}>Status</div>
          <div className={styles.sideCardBody}>
            <div className={styles.sideRow}>
              <span className={styles.sideRowLabel}>Status</span>
              <StatusControl value={objectType.status || 'active'} onSave={handleStatusChange} objectTypeId={objectType.id} />
            </div>
            <div className={styles.sideRow}><span className={styles.sideRowLabel}>Properties</span><span className={styles.sideRowValue}>{properties.length}</span></div>
            <div className={styles.sideRow}><span className={styles.sideRowLabel}>Objects</span><span className={styles.sideRowValue}>{objectCount}</span></div>
            <div className={styles.sideRow}><span className={styles.sideRowLabel}>Link types</span><span className={styles.sideRowValue}>{linkTypes.length}</span></div>
          </div>
        </div>
        <div className={styles.sideCard}>
          <div className={styles.sideCardHeader}>Identity</div>
          <div className={styles.sideCardBody}>
            <div className={styles.idRow}><span className={styles.idLabel}>ID</span><span className={styles.idValue} title={objectType.id}>{objectType.id}</span></div>
            <div className={styles.idRow}><span className={styles.idLabel}>Created</span><span className={styles.idValue}>{new Date(objectType.created_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}</span></div>
            <div className={styles.idRow}><span className={styles.idLabel}>Updated</span><span className={styles.idValue}>{new Date(objectType.updated_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}</span></div>
          </div>
        </div>
      </div>
      </div>

      {/* ── Delete confirmation ── */}
      {showDeleteConfirm && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--ws-overlay, rgba(0,0,0,0.4))' }}
          onClick={e => { if (e.target === e.currentTarget) setShowDeleteConfirm(false); }}>
          <div style={{ width: 420, borderRadius: 10, background: 'var(--ws-bg-elevated, #fff)', boxShadow: darkMode ? '0 8px 32px rgba(0,0,0,0.5)' : '0 8px 32px rgba(0,0,0,0.2)', overflow: 'hidden' }}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))', display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ width: 32, height: 32, borderRadius: 8, background: 'rgba(194,48,48,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#c23030" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>
              </div>
              <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text, #1c2127)' }}>Delete {objectType.name}?</span>
            </div>
            <div style={{ padding: '16px 20px' }}>
              <p style={{ fontSize: 13, color: 'var(--ws-text-secondary, #5c7080)', lineHeight: 1.6, margin: 0 }}>
                This will permanently delete <strong>{objectType.name}</strong> and everything associated:
              </p>
              <ul style={{ fontSize: 13, color: 'var(--ws-text-secondary, #5c7080)', lineHeight: 1.8, margin: '12px 0', paddingLeft: 20 }}>
                <li><strong>{objectCount}</strong> object{objectCount !== 1 ? 's' : ''}</li>
                <li><strong>{properties.length}</strong> propert{properties.length !== 1 ? 'ies' : 'y'}</li>
                <li><strong>{linkTypes.length}</strong> link type{linkTypes.length !== 1 ? 's' : ''}</li>
              </ul>
              <div style={{ padding: '10px 12px', borderRadius: 6, background: 'rgba(194,48,48,0.06)', border: '1px solid rgba(194,48,48,0.15)', fontSize: 12, color: '#c23030', fontWeight: 500 }}>
                This action cannot be undone.
              </div>
            </div>
            <div style={{ padding: '12px 20px', borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button onClick={() => setShowDeleteConfirm(false)} style={{ padding: '8px 16px', borderRadius: 6, border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #1c2127)', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
              <button onClick={handleDelete} disabled={deleting} style={{ padding: '8px 16px', borderRadius: 6, border: 'none', background: '#c23030', color: '#fff', fontSize: 13, fontWeight: 600, cursor: deleting ? 'not-allowed' : 'pointer', fontFamily: 'inherit', opacity: deleting ? 0.7 : 1 }}>
                {deleting ? 'Deleting...' : `Delete ${objectType.name}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedLinkType && (
        <LinkTypeModal linkType={{ ...selectedLinkType, source_type_color: objectType.color, target_type_color: objectType.color }} userId={userId} onClose={() => setSelectedLinkType(null)} />
      )}
    </div>
  );
}
