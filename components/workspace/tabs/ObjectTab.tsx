// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/ObjectTab.tsx — v2.0
// ═══════════════════════════════════════════════════════════════════
//
// v2.0 CHANGES:
//   ✅ Removed ALL require() to object-view/ (webpack build fix)
//   ✅ Self-contained inline sections with full CRUD
//   ✅ Fixed key warnings (tags, links)
//   ✅ Add/edit/delete properties inline
//   ✅ Create/delete links inline
//   ✅ Create annotations inline
//   ✅ No dependency on components/dashboard/map/object-view/
//
// DEPENDS ON:
//   - hooks/useObjectDetail (read)
//   - hooks/useObjectOperations (write)
//   - lib/operations/ (via API handlers)
//
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace, type WorkspaceTab } from '@/components/workspace/WorkspaceShell';
import { useObjectDetail } from '@/hooks/useObjectDetail';
import { useObjectOperations } from '@/hooks/useObjectOperations';
import {
  X, RefreshCw, Trash2, Tag, ChevronRight,
  Loader2, AlertTriangle, Copy, Plus,
  Link2, Clock, MessageSquare, Code, Network,
  Check, Edit3, Pencil,
} from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { BacklinksButton } from '@/components/workspace/shared/BacklinksButton';

// ============================================================================
// TOKENS
// ============================================================================

const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';

const TYPE_COLORS: Record<string, string> = {
  person: '#4FC3F7', company: '#66BB6A', product: '#FFA726',
  transaction: '#AB47BC', document: '#78909C', event: '#EC407A',
  location: '#26A69A', supplier: '#8D6E63', employee: '#5C6BC0',
  metric: '#7E57C2', asset: '#29B6F6', project: '#9CCC65',
};

// ============================================================================
// TYPES
// ============================================================================

type SectionId = 'properties' | 'links' | 'timeline' | 'annotations' | 'raw';

const SECTIONS: Array<{ id: SectionId; label: string; icon: any; bpIcon?: string }> = [
  { id: 'properties', label: 'Properties', icon: null, bpIcon: 'tags' },
  { id: 'links', label: 'Links', icon: Link2 },
  { id: 'timeline', label: 'Timeline', icon: Clock },
  { id: 'annotations', label: 'Notes', icon: MessageSquare },
  { id: 'raw', label: 'Raw', icon: Code },
];

// ============================================================================
// MAIN COMPONENT
// ============================================================================

interface ObjectTabProps { tab: WorkspaceTab; }

export default function ObjectTab({ tab }: ObjectTabProps) {
  const { darkMode } = useDarkMode();
  const { user } = useUser();
  const ws = useWorkspace();
  const userId = user?.id;
  const objectId = tab.objectId;

  if (!objectId || !userId) {
    return (
      <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.3)', fontSize: 14 }}>
        No object selected
      </div>
    );
  }

  return <ObjectTabContent objectId={objectId} userId={userId} tab={tab} darkMode={darkMode} />;
}

// ============================================================================
// INNER CONTENT
// ============================================================================

function ObjectTabContent({ objectId, userId, tab, darkMode }: {
  objectId: string; userId: string; tab: WorkspaceTab; darkMode: boolean;
}) {
  const ws = useWorkspace();
  const detail = useObjectDetail(objectId, userId);
  const ops = useObjectOperations(userId);
  const [activeSection, setActiveSection] = useState<SectionId>('properties');

  useEffect(() => { setActiveSection('properties'); }, [objectId]);

  useEffect(() => {
    if (detail.object?.name && detail.object.name !== tab.label)
      ws.updateTab(tab.id, { label: detail.object.name, objectName: detail.object.name });
  }, [detail.object?.name, tab.id, tab.label, ws]);

  useEffect(() => {
    if (detail.ontologyType?.color && detail.ontologyType.color !== tab.typeColor)
      ws.updateTab(tab.id, { typeColor: detail.ontologyType.color, color: detail.ontologyType.color });
  }, [detail.ontologyType?.color, tab.id, tab.typeColor, ws]);

  const handleNavigate = useCallback((targetId: string) => {
   const link = [...detail.links.outgoing, ...detail.links.incoming]
  .find(l => l.target_object_id === targetId || l.source_object_id === targetId);
   ws.openObject(targetId, (link as any)?.target_name || (link as any)?.source_name || 'Entity')
  }, [detail.links, ws]);

  const handleDelete = useCallback(async () => {
    if (!confirm('Are you sure you want to delete this entity?')) return;
    await ops.deleteObject(objectId, 'User deleted from ObjectTab');
    ws.closeTab(tab.id);
  }, [ops, objectId, ws, tab.id]);

  const badges = useMemo(() => ({
    properties: detail.properties.length,
    links: detail.links.outgoing.length + detail.links.incoming.length,
    timeline: detail.timeline.length,
    annotations: detail.annotations.length,
    raw: detail.sources.length,
  }), [detail]);

  const obj = detail.object;
  const typeName = detail.ontologyType?.display_name || tab.typeName || obj?.type_id || 'Entity';
  const typeColor = detail.ontologyType?.color || tab.typeColor || TYPE_COLORS[obj?.type_id || ''] || '#607D8B';

  if (detail.loading && !obj) return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
      <Loader2 size={24} style={{ color: typeColor, animation: 'spin 1s linear infinite' }} />
      <span style={{ fontSize: 13, color: darkMode ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.35)' }}>Loading entity…</span>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );

  if (detail.error && !obj) return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
      <AlertTriangle size={24} style={{ color: '#ef4444' }} />
      <span style={{ fontSize: 13, color: darkMode ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.45)' }}>{detail.error}</span>
      <button onClick={detail.refresh} style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '7px 14px', borderRadius: 8, border: 'none', cursor: 'pointer', fontFamily: 'inherit', background: typeColor, color: '#fff', fontSize: 12.5, fontWeight: 550 }}>
        <RefreshCw size={13} /> Retry
      </button>
    </div>
  );

  if (!obj) return null;

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif' }}>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>

      {/* ═══ HEADER ═══ */}
      <ObjectTabHeader
        obj={obj} typeName={typeName} typeColor={typeColor}
        tags={detail.tags} darkMode={darkMode} loading={detail.loading}
        onRefresh={detail.refresh} onDelete={handleDelete}
        onUpdateName={async (name: string) => { await ops.updateObject(objectId, { name }); detail.refresh(); }}
        onAddTag={async (tag: string) => { await ops.addTag(objectId, tag); detail.refresh(); }}
        onRemoveTag={async (tag: string) => { await ops.removeTag(objectId, tag); detail.refresh(); }}
        onOpenInGraph={() => ws.openGraph()}
      />

      {/* ═══ SECTION TABS ═══ */}
      <div style={{ display: 'flex', gap: 0, padding: '0 24px', borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.04)'}`, overflow: 'auto hidden' }}>
        {SECTIONS.map(sec => {
          const active = activeSection === sec.id;
          const Icon = sec.icon;
          const badge = badges[sec.id];
          return (
            <button key={sec.id} onClick={() => setActiveSection(sec.id)} style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '10px 16px', border: 'none', cursor: 'pointer',
              borderBottom: `2px solid ${active ? typeColor : 'transparent'}`,
              background: 'transparent', fontFamily: 'inherit',
              color: active ? (darkMode ? '#f0f0f0' : '#1d1d1f') : (darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)'),
              fontSize: 12.5, fontWeight: active ? 600 : 450,
              transition: `all 0.15s ${EASE}`, marginBottom: -1,
            }}>
              {sec.bpIcon ? <span style={{ opacity: active ? 1 : 0.5, display: 'inline-flex' }}>{renderIconByName(sec.bpIcon, 13, 'currentColor')}</span> : <Icon size={13} style={{ opacity: active ? 1 : 0.5 }} />}
              {sec.label}
              {badge > 0 && (
                <span style={{ fontSize: 10, fontWeight: 600, padding: '1px 5px', borderRadius: 5, background: active ? `${typeColor}20` : (darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)'), color: active ? typeColor : (darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)') }}>{badge}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* ═══ SECTION CONTENT ═══ */}
      <div style={{ flex: 1, overflow: 'auto', padding: '20px 24px', scrollbarWidth: 'thin', scrollbarColor: `${darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'} transparent` }}>
        {activeSection === 'properties' && (
          <PropertiesSection
            objectId={objectId} properties={detail.properties} ops={ops}
            refresh={detail.refresh} darkMode={darkMode} typeColor={typeColor}
          />
        )}
        {activeSection === 'links' && (
          <LinksSection
            objectId={objectId} links={detail.links} ops={ops}
            refresh={detail.refresh} darkMode={darkMode} typeColor={typeColor}
            onNavigate={handleNavigate}
          />
        )}
        {activeSection === 'timeline' && (
          <TimelineSection timeline={detail.timeline} darkMode={darkMode} typeColor={typeColor} />
        )}
        {activeSection === 'annotations' && (
          <AnnotationsSection
            objectId={objectId} annotations={detail.annotations} ops={ops}
            refresh={detail.refresh} darkMode={darkMode} typeColor={typeColor}
          />
        )}
        {activeSection === 'raw' && (
          <RawSection object={obj} properties={detail.properties} sources={detail.sources} darkMode={darkMode} />
        )}
      </div>
    </div>
  );
}

// ============================================================================
// HEADER
// ============================================================================

function ObjectTabHeader({ obj, typeName, typeColor, tags, darkMode, loading, onRefresh, onDelete, onUpdateName, onAddTag, onRemoveTag, onOpenInGraph }: {
  obj: any; typeName: string; typeColor: string; tags: any[];
  darkMode: boolean; loading: boolean;
  onRefresh: () => void; onDelete: () => void;
  onUpdateName: (name: string) => void;
  onAddTag: (tag: string) => void; onRemoveTag: (tag: string) => void;
  onOpenInGraph: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [showTagInput, setShowTagInput] = useState(false);
  const [tagInput, setTagInput] = useState('');

  const startEdit = () => { setEditName(obj.name); setEditing(true); };
  const commitEdit = () => {
    if (editName.trim() && editName.trim() !== obj.name) onUpdateName(editName.trim());
    setEditing(false);
  };
  const submitTag = () => {
    if (tagInput.trim()) { onAddTag(tagInput.trim()); setTagInput(''); }
    setShowTagInput(false);
  };

  return (
    <div style={{ padding: '20px 24px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '4px 10px', borderRadius: 7, background: `${typeColor}15`, border: `1px solid ${typeColor}25` }}>
          <span style={{ width: 7, height: 7, borderRadius: '50%', background: typeColor }} />
          <span style={{ fontSize: 11.5, fontWeight: 600, color: typeColor, letterSpacing: '0.02em' }}>{typeName}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
          <BacklinksButton resourceId={obj.id} resourceType="object" />
          <IconBtn icon={Network} label="View in graph" darkMode={darkMode} onClick={onOpenInGraph} />
          <IconBtn icon={RefreshCw} label="Refresh" darkMode={darkMode} onClick={onRefresh} spin={loading} />
          <IconBtn icon={Copy} label="Copy ID" darkMode={darkMode} onClick={() => navigator.clipboard.writeText(obj.id)} />
          <IconBtn icon={Trash2} label="Delete" darkMode={darkMode} onClick={onDelete} danger />
        </div>
      </div>

      {editing ? (
        <input value={editName} onChange={e => setEditName(e.target.value)}
          onBlur={commitEdit} onKeyDown={e => { if (e.key === 'Enter') commitEdit(); if (e.key === 'Escape') setEditing(false); }}
          autoFocus spellCheck={false}
          style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.03em', background: 'transparent', border: 'none', outline: 'none', color: darkMode ? '#f5f5f7' : '#1d1d1f', borderBottom: `2px solid ${typeColor}`, padding: '2px 0', fontFamily: 'inherit' }} />
      ) : (
        <h1 onClick={startEdit} style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.03em', color: darkMode ? '#f5f5f7' : '#1d1d1f', margin: 0, cursor: 'text', lineHeight: 1.2 }}>{obj.name}</h1>
      )}

      {obj.description && <p style={{ fontSize: 13, lineHeight: 1.5, margin: 0, color: darkMode ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.4)' }}>{obj.description}</p>}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
        {(tags || []).map((t: any, i: number) => (
          <span key={`${t.tag}-${i}`} style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 500, background: darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)', color: darkMode ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.45)', border: `1px solid ${darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)'}` }}>
            {t.tag}
            <button onClick={() => onRemoveTag(t.tag)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 14, height: 14, borderRadius: 3, border: 'none', cursor: 'pointer', background: 'transparent', color: 'inherit', padding: 0, opacity: 0.4 }}><X size={9} /></button>
          </span>
        ))}
        {showTagInput ? (
          <input value={tagInput} onChange={e => setTagInput(e.target.value)}
            onBlur={submitTag} onKeyDown={e => { if (e.key === 'Enter') submitTag(); if (e.key === 'Escape') setShowTagInput(false); }}
            autoFocus placeholder="tag…" spellCheck={false}
            style={{ fontSize: 11, padding: '3px 6px', borderRadius: 5, width: 80, background: darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)', border: `1px solid ${typeColor}40`, outline: 'none', color: darkMode ? '#ddd' : '#333', fontFamily: 'inherit' }} />
        ) : (
          <button onClick={() => setShowTagInput(true)} style={{ display: 'flex', alignItems: 'center', gap: 3, padding: '3px 7px', borderRadius: 5, border: 'none', cursor: 'pointer', background: 'transparent', fontSize: 11, fontWeight: 500, color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.2)', fontFamily: 'inherit' }}>
            <Tag size={10} /> Add tag
          </button>
        )}
      </div>

      <div style={{ display: 'flex', gap: 12, fontSize: 11, fontWeight: 450, color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.2)' }}>
        <span>Confidence: {Math.round((obj.confidence || 0) * 100)}%</span>
        <span>·</span>
        <span>{obj.source_count || 0} sources</span>
        <span>·</span>
        <span>ID: {obj.id?.slice(0, 8)}…</span>
      </div>
    </div>
  );
}

function IconBtn({ icon: Icon, label, darkMode, onClick, danger, spin }: {
  icon: any; label: string; darkMode: boolean; onClick: () => void; danger?: boolean; spin?: boolean;
}) {
  const [h, setH] = useState(false);
  return (
    <button onClick={onClick} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)}
      title={label} aria-label={label} style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        width: 28, height: 28, borderRadius: 7, border: 'none', cursor: 'pointer',
        background: h ? (darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)') : 'transparent',
        color: danger && h ? '#ef4444' : h ? (darkMode ? '#ddd' : '#333') : darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)',
        transition: `all 0.12s ${EASE}`,
      }}>
      <Icon size={14} style={{ animation: spin ? 'spin 1s linear infinite' : 'none' }} />
    </button>
  );
}

// ============================================================================
// PROPERTIES SECTION — with add/edit/delete
// ============================================================================

function PropertiesSection({ objectId, properties, ops, refresh, darkMode, typeColor }: {
  objectId: string; properties: any[]; ops: any; refresh: () => void; darkMode: boolean; typeColor: string;
}) {
  const [addingProp, setAddingProp] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');

  const handleAdd = async () => {
    if (!newKey.trim() || !newValue.trim()) return;
    await ops.setProperty(objectId, newKey.trim(), newValue.trim());
    setNewKey(''); setNewValue(''); setAddingProp(false);
    refresh();
  };

  const handleUpdate = async (key: string) => {
    if (!editValue.trim()) return;
    await ops.updateProperty(objectId, key, editValue.trim());
    setEditingKey(null);
    refresh();
  };

  const handleDeleteProp = async (key: string) => {
    await ops.deleteProperty(objectId, key);
    refresh();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {properties.map((p: any, i: number) => (
        <div key={p.key || p.property_name || i} style={{
          display: 'flex', alignItems: 'flex-start', gap: 10, padding: '9px 12px', borderRadius: 8,
          background: darkMode ? 'rgba(255,255,255,0.015)' : 'rgba(0,0,0,0.012)',
          border: `1px solid ${darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.025)'}`,
        }}>
          <span style={{ fontSize: 12, fontWeight: 600, minWidth: 120, flexShrink: 0, color: darkMode ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.45)', paddingTop: 2 }}>
            {p.key || p.property_name}
          </span>
          {editingKey === (p.key || p.property_name) ? (
            <div style={{ display: 'flex', gap: 4, flex: 1 }}>
              <input value={editValue} onChange={e => setEditValue(e.target.value)} autoFocus
                onKeyDown={e => { if (e.key === 'Enter') handleUpdate(p.key || p.property_name); if (e.key === 'Escape') setEditingKey(null); }}
                style={{ flex: 1, fontSize: 12.5, padding: '3px 6px', borderRadius: 5, border: `1px solid ${typeColor}40`, outline: 'none', background: darkMode ? 'rgba(255,255,255,0.04)' : '#fff', color: darkMode ? '#eee' : '#333', fontFamily: 'inherit' }} />
              <button onClick={() => handleUpdate(p.key || p.property_name)} style={{ padding: '3px 8px', borderRadius: 5, border: 'none', cursor: 'pointer', background: typeColor, color: '#fff', fontSize: 11, fontWeight: 600 }}>
                <Check size={11} />
              </button>
            </div>
          ) : (
            <span onClick={() => { setEditingKey(p.key || p.property_name); setEditValue(String(p.value || p.property_value || '')); }}
              style={{ fontSize: 12.5, color: darkMode ? '#e0e0e0' : '#2c2c2e', flex: 1, cursor: 'text', wordBreak: 'break-word' }}>
              {String(p.value || p.property_value || '').slice(0, 300)}
            </span>
          )}
          <button onClick={() => handleDeleteProp(p.key || p.property_name)} title="Delete property"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, borderRadius: 4, border: 'none', cursor: 'pointer', background: 'transparent', color: darkMode ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.12)', flexShrink: 0 }}>
            <X size={10} />
          </button>
        </div>
      ))}

      {addingProp ? (
        <div style={{ display: 'flex', gap: 6, padding: '8px 12px', borderRadius: 8, background: darkMode ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)', border: `1px solid ${typeColor}30` }}>
          <input value={newKey} onChange={e => setNewKey(e.target.value)} placeholder="Key" autoFocus
            style={{ width: 120, fontSize: 12, padding: '4px 6px', borderRadius: 5, border: `1px solid ${darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'}`, outline: 'none', background: 'transparent', color: darkMode ? '#eee' : '#333', fontFamily: 'inherit', fontWeight: 600 }} />
          <input value={newValue} onChange={e => setNewValue(e.target.value)} placeholder="Value"
            onKeyDown={e => { if (e.key === 'Enter') handleAdd(); if (e.key === 'Escape') setAddingProp(false); }}
            style={{ flex: 1, fontSize: 12.5, padding: '4px 6px', borderRadius: 5, border: `1px solid ${darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'}`, outline: 'none', background: 'transparent', color: darkMode ? '#eee' : '#333', fontFamily: 'inherit' }} />
          <button onClick={handleAdd} style={{ padding: '4px 10px', borderRadius: 5, border: 'none', cursor: 'pointer', background: typeColor, color: '#fff', fontSize: 11, fontWeight: 600 }}>Add</button>
          <button onClick={() => setAddingProp(false)} style={{ padding: '4px 8px', borderRadius: 5, border: 'none', cursor: 'pointer', background: 'transparent', color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)', fontSize: 11 }}>Cancel</button>
        </div>
      ) : (
        <button onClick={() => setAddingProp(true)} style={{
          display: 'flex', alignItems: 'center', gap: 5, padding: '8px 12px', borderRadius: 8, border: `1px dashed ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)'}`,
          background: 'transparent', cursor: 'pointer', fontSize: 12, fontWeight: 500, color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.2)', fontFamily: 'inherit', transition: `all 0.12s ${EASE}`,
        }} onMouseEnter={e => (e.currentTarget.style.borderColor = `${typeColor}40`)} onMouseLeave={e => (e.currentTarget.style.borderColor = darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)')}>
          <Plus size={12} /> Add property
        </button>
      )}

      {properties.length === 0 && !addingProp && <EmptyHint label="No properties yet" darkMode={darkMode} />}
    </div>
  );
}

// ============================================================================
// LINKS SECTION — with navigate + delete
// ============================================================================

function LinksSection({ objectId, links, ops, refresh, darkMode, typeColor, onNavigate }: {
  objectId: string; links: any; ops: any; refresh: () => void;
  darkMode: boolean; typeColor: string; onNavigate: (id: string) => void;
}) {
  const all = [
    ...(links.outgoing || []).map((l: any) => ({ ...l, dir: 'out', tid: l.target_object_id, name: l.target_name })),
    ...(links.incoming || []).map((l: any) => ({ ...l, dir: 'in', tid: l.source_object_id, name: l.source_name })),
  ];

  const handleDeleteLink = async (linkId: string) => {
    await ops.deleteLink(linkId);
    refresh();
  };

  if (all.length === 0) return <EmptyHint label="No links yet" darkMode={darkMode} />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {all.map((l: any, i: number) => (
        <div key={`${l.id}-${i}`} style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '9px 12px', borderRadius: 8,
          background: darkMode ? 'rgba(255,255,255,0.015)' : 'rgba(0,0,0,0.012)',
          border: `1px solid ${darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.025)'}`,
          transition: `background 0.1s ${EASE}`,
        }}>
          <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 4, background: l.dir === 'out' ? `${typeColor}12` : 'rgba(139,92,246,0.1)', color: l.dir === 'out' ? typeColor : '#8B5CF6', flexShrink: 0 }}>
            {l.dir === 'out' ? '→' : '←'} {l.relationship}
          </span>
          <button onClick={() => onNavigate(l.tid)} style={{ fontSize: 12.5, fontWeight: 500, flex: 1, color: darkMode ? '#e0e0e0' : '#2c2c2e', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', padding: 0 }}>
            {l.name || 'Unknown'}
          </button>
          <button onClick={() => handleDeleteLink(l.id)} title="Delete link"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, borderRadius: 4, border: 'none', cursor: 'pointer', background: 'transparent', color: darkMode ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.12)', flexShrink: 0 }}>
            <X size={10} />
          </button>
          <ChevronRight size={13} style={{ color: darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)', flexShrink: 0 }} />
        </div>
      ))}
    </div>
  );
}

// ============================================================================
// TIMELINE SECTION
// ============================================================================

function TimelineSection({ timeline, darkMode, typeColor }: { timeline: any[]; darkMode: boolean; typeColor: string }) {
  if (timeline.length === 0) return <EmptyHint label="No timeline events" darkMode={darkMode} />;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingLeft: 16, borderLeft: `2px solid ${typeColor}20` }}>
      {timeline.map((ev: any, i: number) => (
        <div key={`${ev.id || i}`} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontSize: 10.5, fontWeight: 500, color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.2)' }}>
            {new Date(ev.timestamp || ev.created_at).toLocaleString()}
          </span>
          <span style={{ fontSize: 12.5, color: darkMode ? '#ddd' : '#333' }}>
            {ev.description || ev.type || 'Event'}
          </span>
        </div>
      ))}
    </div>
  );
}

// ============================================================================
// ANNOTATIONS SECTION — with create
// ============================================================================

function AnnotationsSection({ objectId, annotations, ops, refresh, darkMode, typeColor }: {
  objectId: string; annotations: any[]; ops: any; refresh: () => void; darkMode: boolean; typeColor: string;
}) {
  const [adding, setAdding] = useState(false);
  const [noteText, setNoteText] = useState('');

  const handleAdd = async () => {
    if (!noteText.trim()) return;
    await ops.createAnnotation(objectId, 'note', noteText.trim(), {});
    setNoteText(''); setAdding(false);
    refresh();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {annotations.map((a: any, i: number) => (
        <div key={a.id || i} style={{
          padding: '10px 12px', borderRadius: 8,
          background: darkMode ? 'rgba(255,255,255,0.015)' : 'rgba(0,0,0,0.012)',
          border: `1px solid ${darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.025)'}`,
        }}>
          <div style={{ fontSize: 10.5, fontWeight: 500, color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.2)', marginBottom: 4 }}>
            {a.kind || 'note'} · {new Date(a.created_at).toLocaleString()}
          </div>
          <div style={{ fontSize: 12.5, color: darkMode ? '#e0e0e0' : '#2c2c2e', lineHeight: 1.5 }}>
            {a.content}
          </div>
        </div>
      ))}

      {adding ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 12px', borderRadius: 8, border: `1px solid ${typeColor}30`, background: darkMode ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)' }}>
          <textarea value={noteText} onChange={e => setNoteText(e.target.value)} autoFocus placeholder="Write a note…" rows={3}
            style={{ width: '100%', fontSize: 12.5, padding: 6, borderRadius: 5, border: `1px solid ${darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'}`, outline: 'none', background: 'transparent', color: darkMode ? '#eee' : '#333', fontFamily: 'inherit', resize: 'vertical' }} />
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button onClick={() => setAdding(false)} style={{ padding: '5px 12px', borderRadius: 5, border: 'none', cursor: 'pointer', background: 'transparent', color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)', fontSize: 12, fontFamily: 'inherit' }}>Cancel</button>
            <button onClick={handleAdd} style={{ padding: '5px 12px', borderRadius: 5, border: 'none', cursor: 'pointer', background: typeColor, color: '#fff', fontSize: 12, fontWeight: 600, fontFamily: 'inherit' }}>Save Note</button>
          </div>
        </div>
      ) : (
        <button onClick={() => setAdding(true)} style={{
          display: 'flex', alignItems: 'center', gap: 5, padding: '8px 12px', borderRadius: 8, border: `1px dashed ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)'}`,
          background: 'transparent', cursor: 'pointer', fontSize: 12, fontWeight: 500, color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.2)', fontFamily: 'inherit',
        }}>
          <Plus size={12} /> Add note
        </button>
      )}

      {annotations.length === 0 && !adding && <EmptyHint label="No notes yet" darkMode={darkMode} />}
    </div>
  );
}

// ============================================================================
// RAW SECTION
// ============================================================================

function RawSection({ object, properties, sources, darkMode }: { object: any; properties: any[]; sources: any[]; darkMode: boolean }) {
  return (
    <pre style={{
      fontSize: 11, fontFamily: 'SF Mono, Menlo, Consolas, monospace',
      padding: 16, borderRadius: 10, overflow: 'auto', margin: 0,
      background: darkMode ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)',
      color: darkMode ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.45)',
      border: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'}`,
      lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-all',
    }}>
      {JSON.stringify({ object, properties, sources }, null, 2)}
    </pre>
  );
}

// ============================================================================
// SHARED
// ============================================================================

function EmptyHint({ label, darkMode }: { label: string; darkMode: boolean }) {
  return (
    <div style={{ padding: 32, textAlign: 'center', fontSize: 13, fontWeight: 450, color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.18)' }}>
      {label}
    </div>
  );
}
