// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objects/ObjectView.tsx — v4.1
//
// v4.1: Create a Link button matches "+ New source" / "+ New project" style
//       (solid green bg, white text+icon, 13px font, 8px 16px padding)
//       All other functionality identical to v4.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import styles from './objects.module.css';
import ObjectMapView from './ObjectMapView';
import { toast } from 'sonner';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { useDarkMode } from '@/context/DarkModeContext';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

export interface ObjectViewProps { objectId: string; objectName: string; objectTypeName: string; objectTypeIcon?: string; objectTypeColor: string; objectTypeId: string; userId: string; onBack: () => void; }
interface PropertyDef { id: string; column_name: string; display_name: string; data_type: string; role: string | null; }
interface LinkItem { id: string; direction: 'out' | 'in'; linkTypeName: string; linkTypeId: string; relatedName: string; relatedId: string; relatedTypeName: string; relatedTypeId: string; relatedTypeColor: string; relatedProperties: Record<string, any>; confidence: number; }
interface PendingLink { id: string; direction: 'outgoing' | 'incoming'; targetTypeName: string; targetObjectName: string; targetTypeId: string | null; targetObjectId: string | null; relationship: string; confidence: number; sourceContext: string | null; status: string; typeExists: boolean; objectExists: boolean; }
interface LinkGroup { typeId: string; typeName: string; typeColor: string; links: LinkItem[]; propertyColumns: string[]; }
interface DisplayProperty { key: string; label: string; value: any; source: 'type' | 'data'; dataType?: string; }
type TabId = 'overview' | 'properties' | string;
const HIDDEN_KEYS = new Set(['id', 'primary_key', 'object_type_id', 'user_id', 'status', 'created_at', 'updated_at', 'extraction_id', 'created_by', 'aiDetected', 'sourceContext', 'ai_confidence']);

function InlineEdit({ value, onSave, onCancel }: { value: string; onSave: (v: string) => void; onCancel: () => void }) {
  const [val, setVal] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
      <input ref={ref} value={val} onChange={e => setVal(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') onSave(val); if (e.key === 'Escape') onCancel(); }}
        style={{ flex: 1, padding: '4px 8px', borderRadius: 5, border: '1px solid #2d72d2', background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #1d1d1f)', fontSize: 13, fontFamily: 'inherit', outline: 'none', boxShadow: '0 0 0 2px rgba(45,114,210,0.15)' }} />
      <button onClick={() => onSave(val)} style={{ padding: '3px 8px', borderRadius: 5, border: 'none', background: '#2d72d2', color: '#fff', fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>Save</button>
      <button onClick={onCancel} style={{ padding: '3px 8px', borderRadius: 5, border: '1px solid var(--ws-border, #d0d7de)', background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text-secondary, #57606a)', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit' }}>✕</button>
    </div>
  );
}

function PencilBtn({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} title="Edit" style={{ width: 24, height: 24, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', color: 'var(--ws-text-quaternary, #c9d1d9)', cursor: 'pointer', borderRadius: 4, flexShrink: 0, transition: 'color 0.15s' }}
      onMouseEnter={e => (e.currentTarget.style.color = 'var(--ws-text-secondary, #57606a)')} onMouseLeave={e => (e.currentTarget.style.color = 'var(--ws-text-quaternary, #c9d1d9)')}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M17 3a2.83 2.83 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z" /></svg>
    </button>
  );
}

// ── Green button style matching "+ New source" / "+ New project" ──
const GREEN_BTN_STYLE: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 6,
  padding: '8px 16px', borderRadius: 6,
  border: '1px solid #15803d',
  background: '#16a34a', color: '#fff',
  fontSize: 13, fontWeight: 600,
  cursor: 'pointer', fontFamily: 'inherit',
  lineHeight: '1',
};

export default function ObjectView({ objectId, objectName, objectTypeName, objectTypeIcon, objectTypeColor, objectTypeId, userId, onBack }: ObjectViewProps) {
  const ws = useWorkspace();
  const { darkMode } = useDarkMode();
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [rawProperties, setRawProperties] = useState<Record<string, any>>({});
  const [typeProperties, setTypeProperties] = useState<PropertyDef[]>([]);
  const [links, setLinks] = useState<LinkItem[]>([]);
  const [pendingLinks, setPendingLinks] = useState<PendingLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [linksLoading, setLinksLoading] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [expandedProps, setExpandedProps] = useState<Set<string>>(new Set());
  const [editingProp, setEditingProp] = useState<string | null>(null);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  const togglePropExpand = (col: string) => { setExpandedProps(prev => { const n = new Set(prev); n.has(col) ? n.delete(col) : n.add(col); return n; }); };
  useEffect(() => { if (!showMoreMenu) return; const h = (e: MouseEvent) => { if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) setShowMoreMenu(false); }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, [showMoreMenu]);

  const loadObject = useCallback(async () => {
    setLoading(true);
    try {
      const objRes = await fetch(`/api/model/objects?objectTypeId=${objectTypeId}&userId=${userId}&objectId=${objectId}`);
      if (objRes.ok) { const data = await objRes.json(); if (data.object) { const props = data.object.properties || {}; const nk = Object.keys(props).find(k => k.toLowerCase() === 'name' || k.toLowerCase() === 'title'); if (nk && (!props[nk] || props[nk] === '')) props[nk] = data.object.name; setRawProperties(props); } }
      const propsRes = await fetch(`/api/model?objectTypeId=${objectTypeId}&userId=${userId}&include=properties`);
      if (propsRes.ok) { const data = await propsRes.json(); setTypeProperties(data.properties || []); }
    } catch (err) { console.error('[ObjectView] Load error:', err); }
    finally { setLoading(false); }
  }, [objectId, objectTypeId, userId]);

  const loadLinks = useCallback(async () => {
    setLinksLoading(true);
    try {
      const res = await fetch(`/api/model/objects/links?objectId=${objectId}&userId=${userId}`);
      if (!res.ok) return; const data = await res.json();
      setLinks((data.links || []).map((l: any) => ({ id: l.id, direction: l.direction === 'outgoing' ? 'out' as const : 'in' as const, linkTypeName: l.linkTypeName || '—', linkTypeId: l.linkTypeId || '', relatedName: l.otherObjectName || '—', relatedId: l.otherObjectId || '', relatedTypeName: l.otherTypeName || '—', relatedTypeId: l.otherTypeId || '', relatedTypeColor: l.otherTypeColor || '#2d72d2', relatedProperties: l.otherProperties || {}, confidence: l.confidence || 0 })));
      setPendingLinks((data.pendingLinks || []).map((pl: any) => ({ id: pl.id, direction: pl.direction || 'outgoing', targetTypeName: pl.target_type_name || pl.targetTypeName || '—', targetObjectName: pl.target_object_name || pl.targetObjectName || '—', targetTypeId: pl.target_type_id || pl.targetTypeId || null, targetObjectId: pl.target_object_id || pl.targetObjectId || null, relationship: pl.relationship || '—', confidence: pl.confidence || 0, sourceContext: pl.source_context || pl.sourceContext || null, status: pl.status || 'pending', typeExists: pl.type_exists ?? pl.typeExists ?? false, objectExists: pl.object_exists ?? pl.objectExists ?? false })).filter((pl: PendingLink) => pl.status === 'pending'));
    } catch (err) { console.error('[ObjectView] Links error:', err); }
    finally { setLinksLoading(false); }
  }, [objectId, userId]);

  useEffect(() => { loadObject(); }, [loadObject]);
  useEffect(() => { loadLinks(); }, [loadLinks]);

  const savePropertyEdit = useCallback(async (key: string, newValue: string) => {
    const updated = { ...rawProperties, [key]: newValue || null };
    setRawProperties(updated); setEditingProp(null);
    try { await fetch('/api/model/objects', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: objectId, userId, properties: updated }) }); toast.success('Property updated'); }
    catch { toast.error('Failed to save'); }
  }, [rawProperties, objectId, userId]);

  const displayProperties: DisplayProperty[] = useMemo(() => {
    const result: DisplayProperty[] = []; const used = new Set<string>();
    for (const tp of typeProperties) { if (tp.role === 'primary') continue; used.add(tp.column_name); result.push({ key: tp.column_name, label: tp.display_name, value: rawProperties[tp.column_name] ?? null, source: 'type', dataType: tp.data_type }); }
    for (const [key, value] of Object.entries(rawProperties)) { if (used.has(key) || HIDDEN_KEYS.has(key)) continue; used.add(key); result.push({ key, label: key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()), value, source: 'data' }); }
    return result;
  }, [typeProperties, rawProperties]);

  const linkGroups: LinkGroup[] = useMemo(() => {
    const m = new Map<string, LinkGroup>();
    for (const l of links) { const k = l.relatedTypeId || l.relatedTypeName; if (!m.has(k)) { const pk = Object.keys(l.relatedProperties || {}).filter(x => !['id', 'name', 'primary_key', 'object_type_id', 'user_id', 'status', 'created_at', 'updated_at'].includes(x)); m.set(k, { typeId: l.relatedTypeId, typeName: l.relatedTypeName, typeColor: l.relatedTypeColor, links: [], propertyColumns: pk.slice(0, 6) }); } m.get(k)!.links.push(l); }
    return Array.from(m.values()).sort((a, b) => b.links.length - a.links.length);
  }, [links]);

  const dynamicTabs = useMemo(() => linkGroups.map(g => ({ id: g.typeId, label: g.typeName, count: g.links.length })), [linkGroups]);
  const getValue = (val: any): string | null => { if (val == null || val === '') return null; if (Array.isArray(val)) return val.join(', '); if (typeof val === 'object') return JSON.stringify(val); return String(val); };
  const toggleGroup = (id: string) => { setCollapsedGroups(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; }); };

  const handleExportToGraph = useCallback(() => {
    const ts = Date.now(); const mn = { id: `node-${objectId}-${ts}`, objectId, objectTypeId, objectTypeName, color: objectTypeColor, label: objectName, properties: rawProperties, x: 400, y: 300 };
    const nodes: any[] = [mn]; const edges: any[] = [];
    for (const l of links) { const nid = `node-${l.relatedId}-${ts}`; nodes.push({ id: nid, objectId: l.relatedId, objectTypeId: l.relatedTypeId, objectTypeName: l.relatedTypeName, color: l.relatedTypeColor, label: l.relatedName, properties: l.relatedProperties || {}, x: 0, y: 0, isDiscovered: true }); edges.push({ id: `edge-${l.id}-${ts}`, sourceNodeId: l.direction === 'out' ? mn.id : nid, targetNodeId: l.direction === 'out' ? nid : mn.id, linkTypeName: l.linkTypeName, direction: l.direction === 'out' ? 'outgoing' : 'incoming', confidence: l.confidence }); }
    for (const pl of pendingLinks) { const gid = `ghost-${pl.id}`; nodes.push({ id: gid, objectId: pl.targetObjectId || `pending-${pl.id}`, objectTypeId: pl.targetTypeId || '', objectTypeName: pl.targetTypeName || pl.relationship, color: '#d97706', label: pl.targetObjectName, properties: { relationship: pl.relationship, confidence: pl.confidence }, x: 0, y: 0, isPending: true, isDiscovered: true }); edges.push({ id: `pedge-${pl.id}`, sourceNodeId: pl.direction === 'outgoing' ? mn.id : gid, targetNodeId: pl.direction === 'outgoing' ? gid : mn.id, linkTypeName: pl.relationship, direction: pl.direction || 'outgoing', confidence: pl.confidence, isPending: true, pendingLinkId: pl.id }); }
    ws.navigateTo({ type: 'graph', label: `${objectName} — Graph`, deepState: { graphData: { name: `${objectName} — Graph`, nodes, edges } } }); setShowMoreMenu(false);
  }, [objectId, objectName, objectTypeId, objectTypeName, objectTypeColor, rawProperties, links, pendingLinks, ws]);

  const handleViewPendingInNode = useCallback((pl: PendingLink) => {
    const ts = Date.now(); const mn = { id: `node-${objectId}-${ts}`, objectId, objectTypeId, objectTypeName, color: objectTypeColor, label: objectName, properties: rawProperties, x: 300, y: 300 };
    const gid = `ghost-${pl.id}`; const gn = { id: gid, objectId: pl.targetObjectId || `pending-${pl.id}`, objectTypeId: pl.targetTypeId || '', objectTypeName: pl.targetTypeName || pl.relationship, color: '#d97706', label: pl.targetObjectName, properties: { relationship: pl.relationship, confidence: pl.confidence, sourceContext: pl.sourceContext }, x: 550, y: 300, isPending: true, isDiscovered: true };
    ws.navigateTo({ type: 'graph', label: `${objectName} ↔ ${pl.targetObjectName}`, deepState: { graphData: { name: `${objectName} ↔ ${pl.targetObjectName}`, nodes: [mn, gn], edges: [{ id: `pedge-${pl.id}`, sourceNodeId: pl.direction === 'outgoing' ? mn.id : gid, targetNodeId: pl.direction === 'outgoing' ? gid : mn.id, linkTypeName: pl.relationship, direction: pl.direction || 'outgoing', confidence: pl.confidence, isPending: true, pendingLinkId: pl.id }] } } });
  }, [objectId, objectName, objectTypeId, objectTypeName, objectTypeColor, rawProperties, ws]);

  const handleCreateLink = useCallback(() => {
  // Navigate to a temporary graph editor with this object as the only node
  const ts = Date.now();
  const mainNode = {
    id: `node-${objectId}-${ts}`,
    objectId,
    objectTypeId,
    objectTypeName,
    color: objectTypeColor,
    label: objectName,
    properties: rawProperties,
    x: 400,
    y: 300,
  };

  ws.navigateTo({
    type: 'graph',
    label: `Link — ${objectName}`,
    deepState: {
      graphData: {
        name: `Link builder — ${objectName}`,
        nodes: [mainNode],
        edges: [],
      },
      linkBuilderMode: true,
      linkBuilderSourceNode: {
        objectId,
        objectName,
        objectTypeId,
        objectTypeName,
        objectTypeColor,
      },
    },
  });
}, [objectId, objectName, objectTypeId, objectTypeName, objectTypeColor, rawProperties, ws]);
  const handleDeleteObject = useCallback(async () => { setDeleting(true); try { const res = await fetch('/api/model/objects', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: objectId, userId }) }); if (res.ok) { toast.success(`"${objectName}" deleted`); onBack(); } else { const err = await res.json().catch(() => ({})); toast.error(err.error || 'Failed to delete'); } } catch { toast.error('Failed to delete'); } finally { setDeleting(false); setShowDeleteConfirm(false); } }, [objectId, objectName, userId, onBack]);

  const allTabs = [{ id: 'overview' as TabId, label: 'Overview' }, { id: 'properties' as TabId, label: 'Properties' }, ...dynamicTabs];
  if (loading) return <div className={styles.container}><div className={styles.loading}><div className={styles.spinner} /> Loading…</div></div>;

  const renderPropRow = (dp: DisplayProperty, ctx: 'overview' | 'properties') => {
    const val = getValue(dp.value); const ek = `${ctx}-${dp.key}`; const isEd = editingProp === ek;
    if (ctx === 'overview') {
      return (<div key={dp.key} className={styles.propsHeroItem}><div className={styles.propsHeroLabel}>{dp.label}</div>{isEd ? <InlineEdit value={val || ''} onSave={v => savePropertyEdit(dp.key, v)} onCancel={() => setEditingProp(null)} /> : <div className={styles.propsHeroValue} style={{ display: 'flex', alignItems: 'flex-start', gap: 4 }}><span style={{ flex: 1 }}>{val || <span className={styles.propsHeroEmpty}>No value</span>}</span><PencilBtn onClick={() => setEditingProp(ek)} /></div>}</div>);
    }
    const isLong = val !== null && val.length > 120; const isExp = expandedProps.has(`p-${dp.key}`);
    return (<div key={dp.key} className={styles.propsTableRow}><div className={styles.propsTableLabel}>{dp.label}{dp.source === 'data' && <span style={{ fontSize: 9, fontWeight: 500, color: '#2d72d2', background: 'rgba(45,114,210,0.1)', borderRadius: 4, padding: '1px 5px', marginLeft: 6, verticalAlign: 'middle' }}>dataset</span>}</div><div className={styles.propsTableValue} style={{ display: 'flex', alignItems: 'flex-start', gap: 4 }}>{isEd ? <InlineEdit value={val || ''} onSave={v => savePropertyEdit(dp.key, v)} onCancel={() => setEditingProp(null)} /> : <><span style={{ flex: 1, ...(isLong && !isExp ? { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' as any, overflow: 'hidden' } : {}) }}>{val || <span className={styles.propsTableEmpty}>No value</span>}</span>{isLong && <button className={styles.propsHeroShowMore} onClick={() => togglePropExpand(`p-${dp.key}`)}>{isExp ? 'Show less' : 'Show more'}</button>}<PencilBtn onClick={() => setEditingProp(ek)} /></>}</div></div>);
  };

  return (
    <div className={styles.container}>
      {/* Header */}
      <div className={styles.header}>
        <div className={styles.headerIcon} style={{ background: objectTypeColor + '14' }}>{renderIconByName(objectTypeIcon || 'cube', 20, objectTypeColor)}</div>
        <div className={styles.headerInfo}><div className={styles.headerName}>{objectName}</div><div className={styles.headerMeta}><span className={styles.headerMetaType}>{objectTypeName}</span><span>·</span><span>{objectId.substring(0, 8)}…</span></div></div>
        <div className={styles.headerActions}>
          <button className={styles.headerBtn} title="Refresh" onClick={() => { loadObject(); loadLinks(); }}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="23 4 23 10 17 10" /><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" /></svg></button>
          <button className={styles.headerBtn} title="Search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg></button>
          <div ref={moreMenuRef} style={{ position: 'relative' }}>
            <button className={styles.headerBtn} title="More" onClick={() => setShowMoreMenu(v => !v)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="5" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="12" cy="19" r="1" /></svg></button>
            {showMoreMenu && (
              <div style={{ position: 'absolute', right: 0, top: '100%', marginTop: 4, width: 200, background: 'var(--ws-bg-elevated, #fff)', borderRadius: 10, border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', boxShadow: darkMode ? '0 8px 30px rgba(0,0,0,0.4)' : '0 8px 30px rgba(0,0,0,0.12)', padding: '4px 0', zIndex: 100 }}>
                <button onClick={handleExportToGraph} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 14px', border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, color: 'var(--ws-text, #1d1d1f)', textAlign: 'left' }} onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, #f3f4f6)')} onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="6" cy="12" r="3" /><circle cx="18" cy="6" r="3" /><circle cx="18" cy="18" r="3" /><path d="M8.5 10.5L15.5 7.5M8.5 13.5L15.5 16.5" /></svg>Export to Graph</button>
                <button disabled style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 14px', border: 'none', background: 'transparent', cursor: 'not-allowed', fontFamily: 'inherit', fontSize: 13, color: 'var(--ws-text-quaternary, #c9d1d9)', textAlign: 'left', opacity: 0.5 }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 3v18M3 9h18M3 15h18" /></svg>Export to Excel</button>
                <div style={{ height: 1, background: 'var(--ws-border, rgba(0,0,0,0.06))', margin: '4px 0' }} />
                <button disabled style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 14px', border: 'none', background: 'transparent', cursor: 'not-allowed', fontFamily: 'inherit', fontSize: 13, color: 'var(--ws-text-quaternary, #c9d1d9)', textAlign: 'left', opacity: 0.5 }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M17 3a2.83 2.83 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z" /></svg>Edit object</button>
                <button onClick={() => { setShowMoreMenu(false); setShowDeleteConfirm(true); }} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 14px', border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, color: '#ef4444', textAlign: 'left' }} onMouseEnter={e => (e.currentTarget.style.background = darkMode ? 'rgba(239,68,68,0.1)' : '#fef2f2')} onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="1.8"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" /></svg>Delete object</button>
              </div>
            )}
          </div>
        </div>
      </div>

      {showDeleteConfirm && (<div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--ws-overlay, rgba(0,0,0,0.3))', backdropFilter: 'blur(4px)' }} onClick={() => setShowDeleteConfirm(false)}><div onClick={e => e.stopPropagation()} style={{ background: 'var(--ws-bg-elevated, #fff)', borderRadius: 12, padding: 24, width: 380, boxShadow: darkMode ? '0 20px 60px rgba(0,0,0,0.45)' : '0 20px 60px rgba(0,0,0,0.15)' }}><div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)', marginBottom: 8 }}>Delete &quot;{objectName}&quot;?</div><div style={{ fontSize: 13, color: 'var(--ws-text-secondary, #57606a)', lineHeight: 1.5, marginBottom: 20 }}>This will permanently remove this object, its properties, and any links. This cannot be undone.</div><div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><button onClick={() => setShowDeleteConfirm(false)} style={{ padding: '8px 16px', borderRadius: 6, border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #1d1d1f)', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button><button onClick={handleDeleteObject} disabled={deleting} style={{ padding: '8px 16px', borderRadius: 6, border: 'none', background: '#ef4444', color: '#fff', fontSize: 13, fontWeight: 500, cursor: deleting ? 'wait' : 'pointer', fontFamily: 'inherit', opacity: deleting ? 0.7 : 1 }}>{deleting ? 'Deleting…' : 'Delete permanently'}</button></div></div></div>)}

      <div className={styles.tabs}>{allTabs.map(t => (<button key={t.id} className={`${styles.tab} ${activeTab === t.id ? styles.tabActive : ''}`} onClick={() => setActiveTab(t.id)}>{t.label}{'count' in t && (t as any).count !== undefined && <span className={styles.tabBadge}>{(t as any).count}</span>}</button>))}</div>

      <div className={styles.body}>
        {activeTab === 'overview' && (
          <div className={styles.overviewContent}>
            {displayProperties.length > 0 ? (<div className={styles.propsHero}>{displayProperties.map(dp => renderPropRow(dp, 'overview'))}</div>) : (<div className={styles.emptyState}><svg className={styles.emptyStateIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><rect x="3" y="3" width="18" height="18" rx="2" /><line x1="9" y1="9" x2="15" y2="9" /><line x1="9" y1="13" x2="15" y2="13" /><line x1="9" y1="17" x2="12" y2="17" /></svg><div className={styles.emptyStateTitle}>No properties</div><div className={styles.emptyStateText}>This object doesn&apos;t have any properties yet.</div></div>)}

            {(() => { const all = linkGroups.flatMap(g => g.links.map(l => ({ id: l.relatedId, name: l.relatedName, properties: l.relatedProperties, typeColor: g.typeColor, typeName: g.typeName }))); return <ObjectMapView linkedObjects={all} selfObject={{ id: objectId, name: objectName, properties: rawProperties }} typeColor={objectTypeColor} typeName={objectTypeName} />; })()}

            {linksLoading ? (<div className={styles.loading}><div className={styles.spinner} /> Loading links…</div>) : (<>
              {linkGroups.length > 0 && (<div className={styles.linksSection}><div className={styles.linksSectionHeader}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" /></svg>Links</div>
                {linkGroups.map(g => { const col = collapsedGroups.has(g.typeId); const vis = col ? [] : g.links.slice(0, 5); return (<div key={g.typeId} className={styles.linkGroup}><div className={styles.linkGroupHeader} onClick={() => toggleGroup(g.typeId)}><div className={styles.linkGroupIcon} style={{ background: g.typeColor }}>{renderIconByName('cube', 12, 'white')}</div><span className={styles.linkGroupName}>{g.typeName}</span><span className={styles.linkGroupCount}>{g.links.length}</span><svg className={`${styles.linkGroupChevron} ${!col ? styles.linkGroupChevronOpen : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="6 9 12 15 18 9" /></svg></div>{!col && <>{vis.map(l => (<div key={l.id} className={styles.linkItem}><svg className={styles.linkItemChevron} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="9 18 15 12 9 6" /></svg><span className={styles.linkItemName}>{l.relatedName}</span></div>))}{g.links.length > 5 && <button className={styles.linkShowMore} onClick={() => setActiveTab(g.typeId)}>Viewing {vis.length} of {g.links.length} · Show more</button>}</>}</div>); })}
              </div>)}
              {linkGroups.length === 0 && pendingLinks.length === 0 && (<div className={styles.emptyState}><svg className={styles.emptyStateIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" /></svg><div className={styles.emptyStateTitle}>No linked objects</div><div className={styles.emptyStateText}>This object doesn&apos;t have any relationships yet.</div></div>)}
              {/* ── "+ Create a Link" button — centered, matching + New source ── */}
              <div style={{ display: 'flex', justifyContent: 'center', padding: '16px 0 8px' }}>
                <button onClick={handleCreateLink} style={GREEN_BTN_STYLE}
                  onMouseEnter={e => (e.currentTarget.style.background = '#15803d')}
                  onMouseLeave={e => (e.currentTarget.style.background = '#16a34a')}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                  Create a Link
                </button>
              </div>
            </>)}

            {pendingLinks.length > 0 && (<div className={styles.pendingSection}><div className={styles.pendingSectionHeader}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>Pending Links<span className={styles.tabBadge} style={{ background: 'rgba(227,146,39,0.12)', color: '#e39227' }}>{pendingLinks.length}</span></div><div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', padding: '0 16px 8px', lineHeight: 1.5 }}>AI-detected relationships awaiting materialization.</div>
              {pendingLinks.map(pl => (<div key={pl.id} className={styles.pendingItem}><div className={styles.pendingItemInfo}><div><span className={styles.pendingItemName}>{pl.targetObjectName}</span><span className={styles.pendingItemType}>{pl.targetTypeName}</span></div><div className={styles.pendingItemMeta}>via <em>{pl.relationship}</em>{pl.confidence > 0 && ` · ${Math.round(pl.confidence * 100)}%`}</div>{pl.sourceContext && <div className={styles.pendingItemContext}>{pl.sourceContext}</div>}</div><div className={styles.pendingItemActions}><button onClick={() => handleViewPendingInNode(pl)} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 6, border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #1d1d1f)', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="6" cy="12" r="3" /><circle cx="18" cy="6" r="3" /><circle cx="18" cy="18" r="3" /><path d="M8.5 10.5L15.5 7.5M8.5 13.5L15.5 16.5" /></svg>View in Node</button></div></div>))}
            </div>)}
          </div>
        )}

        {activeTab === 'properties' && (displayProperties.length > 0 ? (<div className={styles.propsTable}>{displayProperties.map(dp => renderPropRow(dp, 'properties'))}</div>) : (<div style={{ padding: 24, maxWidth: 960, margin: '0 auto' }}><div className={styles.emptyState}><svg className={styles.emptyStateIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><rect x="3" y="3" width="18" height="18" rx="2" /><line x1="9" y1="9" x2="15" y2="9" /><line x1="9" y1="13" x2="15" y2="13" /></svg><div className={styles.emptyStateTitle}>No properties</div><div className={styles.emptyStateText}>No properties found.</div></div></div>))}

        {activeTab !== 'overview' && activeTab !== 'properties' && (() => {
          const g = linkGroups.find(x => x.typeId === activeTab); if (!g) return null;
          const pk = new Set<string>(); g.links.forEach(l => Object.keys(l.relatedProperties || {}).forEach(k => pk.add(k)));
          const cols = Array.from(pk).filter(k => !['id', 'name', 'primary_key', 'object_type_id', 'user_id', 'status', 'created_at', 'updated_at', 'extraction_id'].includes(k)).slice(0, 7);
          return (<div style={{ overflow: 'auto', padding: 24, maxWidth: 960, margin: '0 auto', width: '100%' }}><table className={styles.linkedTable}><thead><tr><th>Title</th>{cols.map(c => <th key={c}>{c.replace(/_/g, ' ')}</th>)}</tr></thead><tbody>{g.links.map(l => (<tr key={l.id}><td><span className={styles.linkedTableIcon} style={{ background: g.typeColor }}>{renderIconByName('cube', 10, 'white')}</span>{l.relatedName}</td>{cols.map(c => <td key={c}>{getValue(l.relatedProperties?.[c]) || '—'}</td>)}</tr>))}</tbody></table></div>);
        })()}
      </div>
    </div>
  );
}