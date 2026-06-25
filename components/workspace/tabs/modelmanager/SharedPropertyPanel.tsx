// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/SharedPropertyPanel.tsx
// Right-side detail/edit drawer for a single shared property artifact.
// Tabs: General · Display · Interaction · Permissions. Edits persist to
// the project_files row (name + metadata) via PUT /api/projects.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useRef, useCallback } from 'react';
import p from './sharedpropertypanel.module.css';
import sp from './sharedproperty.module.css';
import { renderIconByName, renderDataTypeIcon, getOntologyTypes, isArrayAllowed } from './objecttype/IconColorPicker';
import { getTypeLabel } from '@/lib/types/base-types';

export interface SharedPropertyRow {
  id: string;
  name: string;
  metadata: Record<string, any> | null;
}

interface Props {
  property: SharedPropertyRow;
  userId: string;
  onClose: () => void;
  onSaved?: () => void;
  onDeleted?: () => void;
}

type TabId = 'general' | 'display' | 'interaction';

const VISIBILITY = [
  { id: 'normal', label: 'Normal', icon: 'eye-on', def: true, desc: 'Shown wherever the property appears' },
  { id: 'prominent', label: 'Prominent', icon: 'star', def: false, desc: 'Higher importance given in user applications' },
  { id: 'hidden', label: 'Hidden', icon: 'eye-off', def: false, desc: 'Hidden in user applications' },
] as const;

const HINT_FIELDS: { key: string; label: string; indent?: boolean; reindex?: boolean; disabled?: boolean }[] = [
  { key: 'keywords', label: 'Keywords' },
  { key: 'long_text', label: 'Long text', disabled: true },
  { key: 'searchable', label: 'Searchable', reindex: true },
  { key: 'selectable', label: 'Selectable', indent: true, reindex: true },
  { key: 'sortable', label: 'Sortable', indent: true, reindex: true },
  { key: 'low_cardinality', label: 'Low cardinality', indent: true, reindex: true },
  { key: 'leading_wildcards', label: 'Enable leading wildcards', indent: true, reindex: true },
  { key: 'regex', label: 'Enable regex queries', indent: true, reindex: true },
];

function Help({ text }: { text: string }) {
  return <span className={sp.help} title={text} aria-label={text}>{renderIconByName('help', 13, 'currentColor')}</span>;
}

export default function SharedPropertyPanel({ property, userId, onClose, onSaved, onDeleted }: Props) {
  const m = property.metadata || {};
  const rh = m.render_hints || {};

  const [tab, setTab] = useState<TabId>('general');

  // General
  const [name, setName] = useState(property.name || '');
  const [description, setDescription] = useState(m.description || '');
  const [aliases, setAliases] = useState<string>(Array.isArray(m.aliases) ? m.aliases.join(', ') : (m.aliases || ''));
  const [apiName, setApiName] = useState(m.api_name || '');
  const [baseType, setBaseType] = useState(m.base_type || 'String');
  const [allowMultiple, setAllowMultiple] = useState(!!m.allow_multiple);
  const [valueType, setValueType] = useState<string | null>(m.value_type || null);
  const [requireValues, setRequireValues] = useState(!!m.require_values);

  // Display
  const [visibility, setVisibility] = useState<string>(m.visibility || 'normal');
  const [valueFormatting, setValueFormatting] = useState(!!m.value_formatting);

  // Interaction
  const [hints, setHints] = useState<Record<string, boolean>>({
    keywords: !!rh.keywords,
    long_text: !!rh.long_text,
    searchable: rh.searchable !== undefined ? !!rh.searchable : true,
    selectable: rh.selectable !== undefined ? !!rh.selectable : true,
    sortable: rh.sortable !== undefined ? !!rh.sortable : true,
    low_cardinality: !!rh.low_cardinality,
    leading_wildcards: !!rh.leading_wildcards,
    regex: !!rh.regex,
  });
  const [typeClasses, setTypeClasses] = useState<string[]>(Array.isArray(m.type_classes) ? m.type_classes : []);

  const [baseOpen, setBaseOpen] = useState(false);
  const [valueOpen, setValueOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const buildMetadata = useCallback(() => ({
    description: description.trim(),
    aliases: aliases.split(',').map(a => a.trim()).filter(Boolean),
    api_name: apiName.trim(),
    base_type: baseType,
    allow_multiple: allowMultiple && isArrayAllowed(baseType),
    value_type: valueType,
    require_values: requireValues,
    visibility,
    value_formatting: valueFormatting,
    render_hints: hints,
    type_classes: typeClasses,
  }), [description, aliases, apiName, baseType, allowMultiple, valueType, requireValues, visibility, valueFormatting, hints, typeClasses]);

  const currentStr = JSON.stringify({ name: name.trim(), m: buildMetadata() });
  const initialRef = useRef<string | null>(null);
  if (initialRef.current === null) initialRef.current = currentStr; // captured on first render (= unedited)
  const dirty = currentStr !== initialRef.current;

  const save = useCallback(async () => {
    setSaving(true);
    try {
      await fetch('/api/projects', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id: property.id, type: 'file', updates: { name: name.trim() || property.name, metadata: buildMetadata() } }),
      });
      initialRef.current = JSON.stringify({ name: name.trim(), m: buildMetadata() });
      onSaved?.();
    } catch (err) {
      console.error('[SharedPropertyPanel] Save error:', err);
    } finally {
      setSaving(false);
    }
  }, [userId, property.id, property.name, name, buildMetadata, onSaved]);

  const del = useCallback(async () => {
    setDeleting(true);
    try {
      await fetch(`/api/projects?id=${property.id}&type=file`, { method: 'DELETE' });
      onDeleted?.();
    } catch (err) {
      console.error('[SharedPropertyPanel] Delete error:', err);
    } finally {
      setDeleting(false);
    }
  }, [property.id, onDeleted]);

  const toggleHint = (key: string) => setHints(prev => ({ ...prev, [key]: !prev[key] }));

  const addTypeClass = () => {
    const tc = typeof window !== 'undefined' ? window.prompt('Type class name:') : '';
    if (tc && tc.trim()) setTypeClasses(prev => [...prev, tc.trim()]);
  };

  return (
    <div className={p.drawer}>
      {/* Header */}
      <div className={p.header}>
        <div className={p.headerIcons}>
          <span className={p.iconChip}>{renderDataTypeIcon(baseType, 14)}</span>
          <span className={p.iconChip}>{renderIconByName('globe-network', 14, '#9179f2')}</span>
        </div>
        <div className={p.headerActions}>
          {!confirmDelete ? (
            <>
              <button className={p.iconBtn} onClick={onClose} title="Close">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
              <button className={`${p.iconBtn} ${p.deleteBtn}`} onClick={() => setConfirmDelete(true)} title="Delete shared property">
                {renderIconByName('trash', 15, 'currentColor')}
              </button>
            </>
          ) : (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <button onClick={del} disabled={deleting} style={{ fontSize: 12, fontWeight: 600, padding: '4px 10px', background: '#cf222e', color: '#fff', border: 'none', borderRadius: 5, cursor: 'pointer', fontFamily: 'inherit' }}>{deleting ? '…' : 'Delete'}</button>
              <button onClick={() => setConfirmDelete(false)} style={{ fontSize: 12, padding: '4px 10px', background: 'var(--ws-bg-hover)', border: '1px solid var(--ws-border)', borderRadius: 5, cursor: 'pointer', fontFamily: 'inherit', color: 'var(--ws-text)' }}>Cancel</button>
            </div>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className={p.tabs}>
        {(['general', 'display', 'interaction'] as TabId[]).map(t => (
          <button key={t} className={`${p.tab} ${tab === t ? p.tabActive : ''}`} onClick={() => setTab(t)}>
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className={p.body}>
        {tab === 'general' && (
          <>
            <div className={`${p.sectionLabel} ${p.sectionLabelTop}`}>Overview</div>

            <div className={p.field}>
              <div className={sp.labelRow}><span className={sp.label}>Name</span></div>
              <input className={p.input} value={name} onChange={e => setName(e.target.value)} placeholder="Give your shared property a name" spellCheck={false} />
            </div>

            <div className={p.field}>
              <div className={sp.labelRow}><span className={sp.label}>Aliases</span><Help text="Alternative names used when searching. Separate with commas." /></div>
              <input className={p.input} value={aliases} onChange={e => setAliases(e.target.value)} placeholder="Give your shared property alternative names" spellCheck={false} />
            </div>

            <div className={p.field}>
              <div className={sp.labelRow}><span className={sp.label}>Description</span></div>
              <textarea className={`${p.input} ${p.textarea}`} value={description} onChange={e => setDescription(e.target.value)} placeholder="Give your shared property a description" rows={2} spellCheck={false} />
            </div>

            <div className={p.field}>
              <div className={sp.labelRow}><span className={sp.label}>Base type</span></div>
              <div className={sp.selectWrap}>
                {baseOpen && <div className={sp.backdrop} onClick={() => setBaseOpen(false)} />}
                <button type="button" className={`${sp.select} ${baseOpen ? sp.selectOpen : ''}`} onClick={() => { setBaseOpen(v => !v); setValueOpen(false); }}>
                  <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{renderDataTypeIcon(baseType, 15)}</span>
                  <span className={sp.selectText}>{getTypeLabel(baseType)}</span>
                  <svg className={`${sp.chevron} ${baseOpen ? sp.chevronOpen : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="6 9 12 15 18 9" /></svg>
                </button>
                {baseOpen && (
                  <div className={sp.dropdown}>
                    {(() => { let lg = ''; return getOntologyTypes().map(bt => {
                      const show = bt.group !== lg; lg = bt.group;
                      return (
                        <React.Fragment key={bt.value}>
                          {show && <div className={sp.group}>{bt.group}</div>}
                          <button type="button" className={`${sp.option} ${bt.value === baseType ? sp.optionActive : ''}`} onClick={() => { setBaseType(bt.value); setBaseOpen(false); }}>
                            <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{renderDataTypeIcon(bt.value, 14)}</span>
                            <span className={sp.optionLabel}>{bt.label ?? bt.value}</span>
                            {bt.value === baseType && <svg className={sp.optionCheck} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2.5" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>}
                          </button>
                        </React.Fragment>
                      );
                    }); })()}
                  </div>
                )}
              </div>
            </div>

            <div className={p.field}>
              <div className={p.rowBetween}>
                <div className={p.rowMain}><span className={sp.label}>Allow multiple</span><Help text="Let this property hold a list of values rather than a single one." /></div>
                <button type="button" className={`${sp.toggle} ${allowMultiple && isArrayAllowed(baseType) ? sp.toggleOn : ''}`} onClick={() => { if (isArrayAllowed(baseType)) setAllowMultiple(v => !v); }} disabled={!isArrayAllowed(baseType)} title={isArrayAllowed(baseType) ? undefined : 'Vector and Time series cannot be lists'} aria-pressed={allowMultiple && isArrayAllowed(baseType)} aria-label="Allow multiple"><span className={sp.toggleThumb} /></button>
              </div>
            </div>

            <div className={p.field}>
              <div className={sp.labelRow}><span className={sp.label}>Value type</span><Help text="Constrain the base type with a reusable value type." /><span className={sp.optional}>(optional)</span></div>
              <div className={sp.selectWrap}>
                {valueOpen && <div className={sp.backdrop} onClick={() => setValueOpen(false)} />}
                <button type="button" className={`${sp.select} ${valueOpen ? sp.selectOpen : ''}`} onClick={() => { setValueOpen(v => !v); setBaseOpen(false); }}>
                  {valueType ? <span className={sp.selectText}>{valueType}</span> : <span className={sp.selectPlaceholder}>Select a value type</span>}
                  <svg className={`${sp.chevron} ${valueOpen ? sp.chevronOpen : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="6 9 12 15 18 9" /></svg>
                </button>
                {valueOpen && (
                  <div className={sp.dropdown}>
                    {valueType && <button type="button" className={sp.option} onClick={() => { setValueType(null); setValueOpen(false); }}><span className={sp.optionLabel} style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>None</span></button>}
                    <div className={sp.empty}>No value types defined yet</div>
                  </div>
                )}
              </div>
            </div>

            <div className={p.field}>
              <div className={sp.labelRow}><span className={sp.label}>API Name</span><Help text="How to refer to this shared property in code and APIs." /></div>
              <input className={p.input} value={apiName} onChange={e => setApiName(e.target.value)} placeholder="Specify how to refer to this shared property in code" spellCheck={false} />
            </div>

            <div className={p.field} style={{ marginBottom: 0 }}>
              <div className={p.rowBetween}>
                <div className={p.rowMain}><span className={sp.label}>Require values</span><Help text="If enabled, this property cannot receive null values." /></div>
                <span className={p.gearBtn} title="Configure">{renderIconByName('cog', 14, 'currentColor')}</span>
                <button type="button" className={`${sp.toggle} ${requireValues ? sp.toggleOn : ''}`} onClick={() => setRequireValues(v => !v)} aria-pressed={requireValues} aria-label="Require values"><span className={sp.toggleThumb} /></button>
              </div>
            </div>
          </>
        )}

        {tab === 'display' && (
          <>
            <div className={`${p.sectionLabel} ${p.sectionLabelTop}`}>Value Formatting</div>
            <div className={p.rowBetween}>
              <div className={p.rowMain}><span className={p.rowLabel}>Value formatting</span></div>
              <button type="button" className={`${sp.toggle} ${valueFormatting ? sp.toggleOn : ''}`} onClick={() => setValueFormatting(v => !v)} aria-pressed={valueFormatting} aria-label="Value formatting"><span className={sp.toggleThumb} /></button>
            </div>

            <div className={p.divider} />

            <div className={p.sectionLabel}>Visibility</div>
            {VISIBILITY.map(v => {
              const active = visibility === v.id;
              return (
                <button key={v.id} type="button" className={`${p.visCard} ${active ? p.visCardActive : ''}`} onClick={() => setVisibility(v.id)}>
                  <span className={p.visCardIcon}>{renderIconByName(v.icon, 16, active ? '#2d72d2' : 'var(--ws-text-secondary, #57606a)')}</span>
                  <span className={p.visCardMain}>
                    <span className={p.visCardTitleRow}>
                      <span className={p.visCardTitle}>{v.label}</span>
                      {v.def && <span className={p.visCardDefault}>Default</span>}
                    </span>
                    <span className={p.visCardDesc}>{v.desc}</span>
                  </span>
                  {active && <span className={p.visCardCheck}>{renderIconByName('tick', 16, '#2d72d2')}</span>}
                </button>
              );
            })}
          </>
        )}

        {tab === 'interaction' && (
          <>
            <div className={`${p.sectionLabel} ${p.sectionLabelTop}`}>Render hints</div>
            {HINT_FIELDS.map(h => (
              <label key={h.key} className={`${p.checkRow} ${h.indent ? p.checkRowIndent : ''}`} style={h.disabled ? { cursor: 'not-allowed' } : { cursor: 'pointer' }}>
                <input type="checkbox" className={p.checkbox} checked={!!hints[h.key]} disabled={h.disabled} onChange={() => !h.disabled && toggleHint(h.key)} />
                <span className={`${p.checkLabel} ${h.disabled ? p.checkLabelDisabled : ''}`}>{h.label}</span>
                {h.reindex && <span className={p.reindexBadge}>Requires reindex</span>}
              </label>
            ))}

            <div className={p.divider} />

            <div className={p.sectionLabel} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              Type classes <Help text="Tag this property with reusable type classes to drive app behaviour." />
            </div>
            {typeClasses.length > 0 && (
              <div style={{ marginBottom: 10 }}>
                {typeClasses.map((tc, i) => (
                  <span key={`${tc}-${i}`} className={p.typeClassChip}>
                    {tc}
                    <button type="button" className={p.typeClassRemove} onClick={() => setTypeClasses(prev => prev.filter((_, j) => j !== i))} aria-label={`Remove ${tc}`}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                    </button>
                  </span>
                ))}
              </div>
            )}
            <button type="button" className={p.addTypeClassBtn} onClick={addTypeClass}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
              Add new type class
            </button>
          </>
        )}

      </div>

      {/* Footer */}
      <div className={p.footer}>
        <span className={p.rid}><span className={p.ridLabel}>RID</span> Set on save</span>
        {dirty && <button className={p.saveBtn} onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>}
      </div>
    </div>
  );
}
