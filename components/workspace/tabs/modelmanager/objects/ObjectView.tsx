// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objects/ObjectView.tsx — v2
// Palantir Foundry-style Object Detail View
//
// v2 changes:
//   - Pending links: removed mock Resolve/Dismiss → single "View in Node" button
//     that creates a temporary graph with the object + pending link ghost node
//   - Three-dots menu: Export to Graph (functional), Export to Excel (disabled),
//     Edit object (disabled), Delete object (functional → soft delete from DB)
//   - true callback → navigates to Node tab with pre-built graph data
//   - onDeleteObject callback → removes from DB, calls onBack
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import styles from './objects.module.css';
import ObjectMapView from './ObjectMapView';
import { toast } from 'sonner';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';

// ═══════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════

export interface ObjectViewProps {
  objectId: string;
  objectName: string;
  objectTypeName: string;
  objectTypeColor: string;
  objectTypeId: string;
  userId: string;
  onBack: () => void;
}

interface PropertyDef {
  id: string;
  column_name: string;
  display_name: string;
  data_type: string;
  role: string | null;
}

interface LinkItem {
  id: string;
  direction: 'out' | 'in';
  linkTypeName: string;
  linkTypeId: string;
  relatedName: string;
  relatedId: string;
  relatedTypeName: string;
  relatedTypeId: string;
  relatedTypeColor: string;
  relatedProperties: Record<string, any>;
  confidence: number;
}

interface PendingLink {
  id: string;
  direction: 'outgoing' | 'incoming';
  targetTypeName: string;
  targetObjectName: string;
  targetTypeId: string | null;
  targetObjectId: string | null;
  relationship: string;
  confidence: number;
  sourceContext: string | null;
  status: string;
  typeExists: boolean;
  objectExists: boolean;
}

interface LinkGroup {
  typeId: string;
  typeName: string;
  typeColor: string;
  links: LinkItem[];
  propertyColumns: string[];
}

type TabId = 'overview' | 'properties' | string;

// ═══════════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════════

export default function ObjectView({
  objectId,
  objectName,
  objectTypeName,
  objectTypeColor,
  objectTypeId,
  userId,
  onBack,
}: ObjectViewProps) {
  const ws = useWorkspace();
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [objectData, setObjectData] = useState<Record<string, any> | null>(null);
  const [properties, setProperties] = useState<PropertyDef[]>([]);
  const [links, setLinks] = useState<LinkItem[]>([]);
  const [pendingLinks, setPendingLinks] = useState<PendingLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [linksLoading, setLinksLoading] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [expandedProps, setExpandedProps] = useState<Set<string>>(new Set());
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  const togglePropExpand = (col: string) => {
    setExpandedProps(prev => {
      const next = new Set(prev);
      if (next.has(col)) next.delete(col);
      else next.add(col);
      return next;
    });
  };

  // Close more menu on outside click
  useEffect(() => {
    if (!showMoreMenu) return;
    const h = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) setShowMoreMenu(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [showMoreMenu]);

  // ── Load object data + properties ──
  const loadObject = useCallback(async () => {
    setLoading(true);
    try {
      const objRes = await fetch(
        `/api/model/objects?objectTypeId=${objectTypeId}&userId=${userId}&objectId=${objectId}`
      );
      if (objRes.ok) {
        const data = await objRes.json();
        if (data.object) {
          const props = data.object.properties || {};
          const nameKey = Object.keys(props).find(k =>
            k.toLowerCase() === 'name' || k.toLowerCase() === 'title'
          );
          if (nameKey && (!props[nameKey] || props[nameKey] === '')) {
            props[nameKey] = data.object.name;
          }
          setObjectData(props);
        }
      }
      const propsRes = await fetch(
        `/api/model?objectTypeId=${objectTypeId}&userId=${userId}&include=properties`
      );
      if (propsRes.ok) {
        const data = await propsRes.json();
        setProperties(data.properties || []);
      }
    } catch (err) {
      console.error('[ObjectView] Load error:', err);
    } finally {
      setLoading(false);
    }
  }, [objectId, objectTypeId, userId]);

  // ── Load links + pending links ──
  const loadLinks = useCallback(async () => {
    setLinksLoading(true);
    try {
      const res = await fetch(
        `/api/model/objects/links?objectId=${objectId}&userId=${userId}`
      );
      if (!res.ok) return;
      const data = await res.json();

      const mapped: LinkItem[] = (data.links || []).map((l: any) => ({
        id: l.id,
        direction: l.direction === 'outgoing' ? 'out' as const : 'in' as const,
        linkTypeName: l.linkTypeName || '—',
        linkTypeId: l.linkTypeId || '',
        relatedName: l.otherObjectName || '—',
        relatedId: l.otherObjectId || '',
        relatedTypeName: l.otherTypeName || '—',
        relatedTypeId: l.otherTypeId || '',
        relatedTypeColor: l.otherTypeColor || '#2d72d2',
        relatedProperties: l.otherProperties || {},
        confidence: l.confidence || 0,
      }));
      setLinks(mapped);

      const pendingMapped: PendingLink[] = (data.pendingLinks || []).map((pl: any) => ({
        id: pl.id,
        direction: pl.direction || 'outgoing',
        targetTypeName: pl.target_type_name || pl.targetTypeName || '—',
        targetObjectName: pl.target_object_name || pl.targetObjectName || '—',
        targetTypeId: pl.target_type_id || pl.targetTypeId || null,
        targetObjectId: pl.target_object_id || pl.targetObjectId || null,
        relationship: pl.relationship || '—',
        confidence: pl.confidence || 0,
        sourceContext: pl.source_context || pl.sourceContext || null,
        status: pl.status || 'pending',
        typeExists: pl.type_exists ?? pl.typeExists ?? false,
        objectExists: pl.object_exists ?? pl.objectExists ?? false,
      }));
      setPendingLinks(pendingMapped.filter(pl => pl.status === 'pending'));
    } catch (err) {
      console.error('[ObjectView] Links error:', err);
    } finally {
      setLinksLoading(false);
    }
  }, [objectId, userId]);

  useEffect(() => { loadObject(); }, [loadObject]);
  useEffect(() => { loadLinks(); }, [loadLinks]);

  // ── Group links by related object type ──
  const linkGroups: LinkGroup[] = useMemo(() => {
    const groupMap = new Map<string, LinkGroup>();
    for (const link of links) {
      const key = link.relatedTypeId || link.relatedTypeName;
      if (!groupMap.has(key)) {
        const propKeys = Object.keys(link.relatedProperties || {}).filter(
          k => !['id', 'name', 'primary_key', 'object_type_id', 'user_id', 'status', 'created_at', 'updated_at'].includes(k)
        );
        groupMap.set(key, { typeId: link.relatedTypeId, typeName: link.relatedTypeName, typeColor: link.relatedTypeColor, links: [], propertyColumns: propKeys.slice(0, 6) });
      }
      groupMap.get(key)!.links.push(link);
    }
    return Array.from(groupMap.values()).sort((a, b) => b.links.length - a.links.length);
  }, [links]);

  const dynamicTabs = useMemo(() => linkGroups.map(g => ({ id: g.typeId, label: g.typeName, count: g.links.length })), [linkGroups]);

  const heroProperties = useMemo(() => {
    if (!objectData || properties.length === 0) return [];
    return properties.filter(p => p.role !== 'primary').map(p => ({ label: p.display_name, value: objectData[p.column_name], columnName: p.column_name }));
  }, [objectData, properties]);

  const getValue = (val: any): string | null => {
    if (val == null || val === '') return null;
    if (Array.isArray(val)) return val.join(', ');
    if (typeof val === 'object') return JSON.stringify(val);
    return String(val);
  };

  const toggleGroup = (typeId: string) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev);
      if (next.has(typeId)) next.delete(typeId);
      else next.add(typeId);
      return next;
    });
  };

  // ── Export to Graph — builds graph data for Node tab ──
  const handleExportToGraph = useCallback(() => {
    const ts = Date.now();
    // Main object node
    const mainNode: Record<string, any> = {
      id: `node-${objectId}-${ts}`,
      objectId,
      objectTypeId,
      objectTypeName,
      color: objectTypeColor,
      label: objectName,
      properties: objectData || {},
      x: 400,
      y: 300,
    };
    const allNodes: Record<string, any>[] = [mainNode];
    const allEdges: Record<string, any>[] = [];

    // Add linked objects as nodes + edges
    for (const link of links) {
      const nodeId = `node-${link.relatedId}-${ts}`;
      allNodes.push({
        id: nodeId,
        objectId: link.relatedId,
        objectTypeId: link.relatedTypeId,
        objectTypeName: link.relatedTypeName,
        color: link.relatedTypeColor,
        label: link.relatedName,
        properties: link.relatedProperties || {},
        x: 0, y: 0,
        isDiscovered: true,
      });
      allEdges.push({
        id: `edge-${link.id}-${ts}`,
        sourceNodeId: link.direction === 'out' ? mainNode.id : nodeId,
        targetNodeId: link.direction === 'out' ? nodeId : mainNode.id,
        linkTypeName: link.linkTypeName,
        direction: link.direction === 'out' ? 'outgoing' : 'incoming',
        confidence: link.confidence,
      });
    }

    // Add pending links as ghost nodes + pending edges
    for (const pl of pendingLinks) {
      const ghostId = `ghost-${pl.id}`;
      allNodes.push({
        id: ghostId,
        objectId: pl.targetObjectId || `pending-${pl.id}`,
        objectTypeId: pl.targetTypeId || '',
        objectTypeName: pl.targetTypeName || pl.relationship,
        color: '#d97706',
        label: pl.targetObjectName,
        properties: { relationship: pl.relationship, confidence: pl.confidence },
        x: 0, y: 0,
        isPending: true,
        isDiscovered: true,
      });
      allEdges.push({
        id: `pedge-${pl.id}`,
        sourceNodeId: pl.direction === 'outgoing' ? mainNode.id : ghostId,
        targetNodeId: pl.direction === 'outgoing' ? ghostId : mainNode.id,
        linkTypeName: pl.relationship,
        direction: pl.direction || 'outgoing',
        confidence: pl.confidence,
        isPending: true,
        pendingLinkId: pl.id,
      });
    }

    ws.navigateTo({
      type: 'graph',
      label: `${objectName} — Graph`,
      deepState: {
        graphData: { name: `${objectName} — Graph`, nodes: allNodes, edges: allEdges },
      },
    });
    setShowMoreMenu(false);
  }, [objectId, objectName, objectTypeId, objectTypeName, objectTypeColor, objectData, links, pendingLinks, ws]);

  // ── View pending link in Node — creates temp graph with just this object + ghost ──
  const handleViewPendingInNode = useCallback((pl: PendingLink) => {
    const ts = Date.now();
    const mainNode: Record<string, any> = {
      id: `node-${objectId}-${ts}`,
      objectId,
      objectTypeId,
      objectTypeName,
      color: objectTypeColor,
      label: objectName,
      properties: objectData || {},
      x: 300, y: 300,
    };
    const ghostId = `ghost-${pl.id}`;
    const ghostNode: Record<string, any> = {
      id: ghostId,
      objectId: pl.targetObjectId || `pending-${pl.id}`,
      objectTypeId: pl.targetTypeId || '',
      objectTypeName: pl.targetTypeName || pl.relationship,
      color: '#d97706',
      label: pl.targetObjectName,
      properties: { relationship: pl.relationship, confidence: pl.confidence, sourceContext: pl.sourceContext },
      x: 550, y: 300,
      isPending: true,
      isDiscovered: true,
    };
    const edge = {
      id: `pedge-${pl.id}`,
      sourceNodeId: pl.direction === 'outgoing' ? mainNode.id : ghostId,
      targetNodeId: pl.direction === 'outgoing' ? ghostId : mainNode.id,
      linkTypeName: pl.relationship,
      direction: pl.direction || 'outgoing',
      confidence: pl.confidence,
      isPending: true,
      pendingLinkId: pl.id,
    };

    ws.navigateTo({
      type: 'graph',
      label: `${objectName} ↔ ${pl.targetObjectName}`,
      deepState: {
        graphData: { name: `${objectName} ↔ ${pl.targetObjectName}`, nodes: [mainNode, ghostNode], edges: [edge] },
      },
    });
  }, [objectId, objectName, objectTypeId, objectTypeName, objectTypeColor, objectData, ws]);

  // ── Delete object ──
  const handleDeleteObject = useCallback(async () => {
    setDeleting(true);
    try {
      const res = await fetch(`/api/model/objects`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: objectId, userId }),
      });
      if (res.ok) {
        toast.success(`"${objectName}" deleted`);
        onBack();
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error || 'Failed to delete object');
      }
    } catch {
      toast.error('Failed to delete object');
    } finally {
      setDeleting(false);
      setShowDeleteConfirm(false);
    }
  }, [objectId, objectName, userId, onBack]);

  const allTabs = [
    { id: 'overview' as TabId, label: 'Overview' },
    { id: 'properties' as TabId, label: 'Properties' },
    ...dynamicTabs,
  ];

  if (loading) {
    return (
      <div className={styles.container}>
        <div className={styles.loading}>
          <div className={styles.spinner} /> Loading…
        </div>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      {/* ── Header ── */}
      <div className={styles.header}>
        <div className={styles.headerIcon} style={{ background: objectTypeColor }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
          </svg>
        </div>
        <div className={styles.headerInfo}>
          <div className={styles.headerName}>{objectName}</div>
          <div className={styles.headerMeta}>
            <span className={styles.headerMetaType}>{objectTypeName}</span>
            <span>·</span>
            <span>{objectId.substring(0, 8)}…</span>
          </div>
        </div>
        <div className={styles.headerActions}>
          <button className={styles.headerBtn} title="Refresh" onClick={() => { loadObject(); loadLinks(); }}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <polyline points="23 4 23 10 17 10" /><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
            </svg>
          </button>
          <button className={styles.headerBtn} title="Search">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>
          {/* ── Three-dots menu ── */}
          <div ref={moreMenuRef} style={{ position: 'relative' }}>
            <button className={styles.headerBtn} title="More" onClick={() => setShowMoreMenu(v => !v)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="12" cy="5" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="12" cy="19" r="1" />
              </svg>
            </button>
            {showMoreMenu && (
              <div style={{
                position: 'absolute', right: 0, top: '100%', marginTop: 4,
                width: 200, background: '#fff', borderRadius: 10,
                border: '1px solid #e5e7eb', boxShadow: '0 8px 30px rgba(0,0,0,0.12)',
                padding: '4px 0', zIndex: 100,
              }}>
                {/* Export to Graph */}
                <button
                  onClick={handleExportToGraph}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                    padding: '9px 14px', border: 'none', background: 'transparent',
                    cursor: 'pointer', fontFamily: 'inherit', fontSize: 13,
                    color: '#1d1d1f', textAlign: 'left',
                  }}
                  onMouseEnter={e => { e.currentTarget.style.background = '#f3f4f6'; }}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                  
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <circle cx="6" cy="12" r="3" /><circle cx="18" cy="6" r="3" /><circle cx="18" cy="18" r="3" />
                    <path d="M8.5 10.5L15.5 7.5M8.5 13.5L15.5 16.5" />
                  </svg>
                  Export to Graph
                </button>
                {/* Export to Excel */}
                <button
                  disabled
                  style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 14px', border: 'none', background: 'transparent', cursor: 'not-allowed', fontFamily: 'inherit', fontSize: 13, color: '#c9d1d9', textAlign: 'left', opacity: 0.5 }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 3v18M3 9h18M3 15h18" />
                  </svg>
                  Export to Excel
                </button>
                <div style={{ height: 1, background: '#e5e7eb', margin: '4px 0' }} />
                {/* Edit object */}
                <button
                  disabled
                  style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 14px', border: 'none', background: 'transparent', cursor: 'not-allowed', fontFamily: 'inherit', fontSize: 13, color: '#c9d1d9', textAlign: 'left', opacity: 0.5 }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M17 3a2.83 2.83 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
                  </svg>
                  Edit object
                </button>
                {/* Delete object */}
                <button
                  onClick={() => { setShowMoreMenu(false); setShowDeleteConfirm(true); }}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 14px', border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, color: '#ef4444', textAlign: 'left' }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#fef2f2')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="1.8">
                    <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
                  </svg>
                  Delete object
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Delete confirmation modal ── */}
      {showDeleteConfirm && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.3)', backdropFilter: 'blur(4px)' }}
          onClick={() => setShowDeleteConfirm(false)}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 12, padding: 24, width: 380, boxShadow: '0 20px 60px rgba(0,0,0,0.15)' }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: '#1d1d1f', marginBottom: 8 }}>Delete &quot;{objectName}&quot;?</div>
            <div style={{ fontSize: 13, color: '#57606a', lineHeight: 1.5, marginBottom: 20 }}>
              This will permanently remove this object, its properties, and any links it has with other objects. This action cannot be undone.
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setShowDeleteConfirm(false)}
                style={{ padding: '8px 16px', borderRadius: 6, border: '1px solid #e5e7eb', background: '#fff', color: '#1d1d1f', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>
                Cancel
              </button>
              <button onClick={handleDeleteObject} disabled={deleting}
                style={{ padding: '8px 16px', borderRadius: 6, border: 'none', background: '#ef4444', color: '#fff', fontSize: 13, fontWeight: 500, cursor: deleting ? 'wait' : 'pointer', fontFamily: 'inherit', opacity: deleting ? 0.7 : 1 }}>
                {deleting ? 'Deleting…' : 'Delete permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Tabs ── */}
      <div className={styles.tabs}>
        {allTabs.map(t => (
          <button key={t.id} className={`${styles.tab} ${activeTab === t.id ? styles.tabActive : ''}`} onClick={() => setActiveTab(t.id)}>
            {t.label}
            {'count' in t && (t as any).count !== undefined && (
              <span className={styles.tabBadge}>{(t as any).count}</span>
            )}
          </button>
        ))}
        {allTabs.length > 4 && (
          <button className={styles.tab} style={{ color: 'var(--ws-text-quaternary)' }}>More ▾</button>
        )}
      </div>

      {/* ── Body ── */}
      <div className={styles.body}>

        {/* ═══ TAB: OVERVIEW ═══ */}
        {activeTab === 'overview' && (
          <div className={styles.overviewContent}>
            {/* Hero properties */}
            {heroProperties.length > 0 ? (
              <div className={styles.propsHero}>
                {heroProperties.map(p => {
                  const val = getValue(p.value);
                  const isLong = val !== null && val.length > 100;
                  const isExpanded = expandedProps.has(p.columnName);
                  return (
                    <div key={p.columnName} className={styles.propsHeroItem}>
                      <div className={styles.propsHeroLabel}>{p.label}</div>
                      {val ? (
                        <>
                          <div className={`${styles.propsHeroValue} ${isLong && !isExpanded ? styles.propsHeroValueCollapsed : ''}`}>{val}</div>
                          {isLong && <button className={styles.propsHeroShowMore} onClick={() => togglePropExpand(p.columnName)}>{isExpanded ? 'Show less' : 'Show more'}</button>}
                        </>
                      ) : (
                        <div className={styles.propsHeroValue}><span className={styles.propsHeroEmpty}>No value</span></div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className={styles.emptyState}>
                <svg className={styles.emptyStateIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><rect x="3" y="3" width="18" height="18" rx="2" /><line x1="9" y1="9" x2="15" y2="9" /><line x1="9" y1="13" x2="15" y2="13" /><line x1="9" y1="17" x2="12" y2="17" /></svg>
                <div className={styles.emptyStateTitle}>No properties defined</div>
                <div className={styles.emptyStateText}>This object type doesn&apos;t have any property definitions yet.</div>
              </div>
            )}

            {/* Map */}
            {(() => {
              const allLinked = linkGroups.flatMap(group =>
                group.links.map(l => ({ id: l.relatedId, name: l.relatedName, properties: l.relatedProperties, typeColor: group.typeColor, typeName: group.typeName }))
              );
              return <ObjectMapView linkedObjects={allLinked} selfObject={objectData ? { id: objectId, name: objectName, properties: objectData } : null} typeColor={objectTypeColor} typeName={objectTypeName} />;
            })()}

            {/* Links section */}
            {linksLoading ? (
              <div className={styles.loading}><div className={styles.spinner} /> Loading links…</div>
            ) : linkGroups.length === 0 && pendingLinks.length === 0 ? (
              <div className={styles.emptyState}>
                <svg className={styles.emptyStateIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" /></svg>
                <div className={styles.emptyStateTitle}>No linked objects</div>
                <div className={styles.emptyStateText}>This object doesn&apos;t have any relationships with other objects yet.</div>
              </div>
            ) : (
              <div className={styles.linksSection}>
                <div className={styles.linksSectionHeader}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" /></svg>
                  Links
                </div>

                {linkGroups.map(group => {
                  const isCollapsed = collapsedGroups.has(group.typeId);
                  const visibleLinks = isCollapsed ? [] : group.links.slice(0, 5);
                  const hasMore = group.links.length > 5;
                  return (
                    <div key={group.typeId} className={styles.linkGroup}>
                      <div className={styles.linkGroupHeader} onClick={() => toggleGroup(group.typeId)}>
                        <div className={styles.linkGroupIcon} style={{ background: group.typeColor }}>
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /></svg>
                        </div>
                        <span className={styles.linkGroupName}>{group.typeName}</span>
                        <span className={styles.linkGroupCount}>{group.links.length}</span>
                        <svg className={`${styles.linkGroupChevron} ${!isCollapsed ? styles.linkGroupChevronOpen : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="6 9 12 15 18 9" /></svg>
                      </div>
                      {!isCollapsed && (
                        <>
                          {visibleLinks.map(link => (
                            <div key={link.id} className={styles.linkItem}>
                              <svg className={styles.linkItemChevron} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="9 18 15 12 9 6" /></svg>
                              <span className={styles.linkItemName}>{link.relatedName}</span>
                            </div>
                          ))}
                          {hasMore && <button className={styles.linkShowMore} onClick={() => setActiveTab(group.typeId)}>Viewing {visibleLinks.length} of {group.links.length} · Show more</button>}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* ═══ PENDING LINKS — View in Node ═══ */}
            {pendingLinks.length > 0 && (
              <div className={styles.pendingSection}>
                <div className={styles.pendingSectionHeader}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>
                  Pending Links
                  <span className={styles.tabBadge} style={{ background: 'rgba(227,146,39,0.12)', color: '#e39227' }}>{pendingLinks.length}</span>
                </div>
                <div style={{ fontSize: 12, color: '#8b949e', padding: '0 16px 8px', lineHeight: 1.5 }}>
                  AI-detected relationships awaiting materialization. Open in Node to review and resolve.
                </div>
                {pendingLinks.map(pl => (
                  <div key={pl.id} className={styles.pendingItem}>
                    <div className={styles.pendingItemInfo}>
                      <div>
                        <span className={styles.pendingItemName}>{pl.targetObjectName}</span>
                        <span className={styles.pendingItemType}>{pl.targetTypeName}</span>
                      </div>
                      <div className={styles.pendingItemMeta}>
                        via <em>{pl.relationship}</em>
                        {pl.confidence > 0 && ` · ${Math.round(pl.confidence * 100)}%`}
                      </div>
                      {pl.sourceContext && <div className={styles.pendingItemContext}>{pl.sourceContext}</div>}
                    </div>
                    <div className={styles.pendingItemActions}>
                      <button
                        onClick={() => handleViewPendingInNode(pl)}
                        
                        style={{
                          display: 'flex', alignItems: 'center', gap: 6,
                          padding: '6px 12px', borderRadius: 6,
                          border: '1px solid #e5e7eb', background: '#fff',
                          color: '#1d1d1f',
                          fontSize: 12, fontWeight: 500,
                          cursor: 'pointer',
                          fontFamily: 'inherit',
                        }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <circle cx="6" cy="12" r="3" /><circle cx="18" cy="6" r="3" /><circle cx="18" cy="18" r="3" />
                          <path d="M8.5 10.5L15.5 7.5M8.5 13.5L15.5 16.5" />
                        </svg>
                        View in Node
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ═══ TAB: PROPERTIES ═══ */}
        {activeTab === 'properties' && (
          properties.filter(p => p.role !== 'primary').length > 0 ? (
            <div className={styles.propsTable}>
              {properties.filter(p => p.role !== 'primary').map(p => {
                const val = objectData ? getValue(objectData[p.column_name]) : null;
                const isLong = val !== null && val.length > 120;
                const isExpanded = expandedProps.has(`prop-${p.id}`);
                return (
                  <div key={p.id} className={styles.propsTableRow}>
                    <div className={styles.propsTableLabel}>{p.display_name}</div>
                    <div className={styles.propsTableValue}>
                      {val ? (
                        <>
                          <span style={isLong && !isExpanded ? { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' as const, overflow: 'hidden' } : undefined}>{val}</span>
                          {isLong && <button className={styles.propsHeroShowMore} onClick={() => togglePropExpand(`prop-${p.id}`)}>{isExpanded ? 'Show less' : 'Show more'}</button>}
                        </>
                      ) : (
                        <span className={styles.propsTableEmpty}>No value</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ padding: 24, maxWidth: 960, margin: '0 auto' }}>
              <div className={styles.emptyState}>
                <svg className={styles.emptyStateIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><rect x="3" y="3" width="18" height="18" rx="2" /><line x1="9" y1="9" x2="15" y2="9" /><line x1="9" y1="13" x2="15" y2="13" /></svg>
                <div className={styles.emptyStateTitle}>No properties</div>
                <div className={styles.emptyStateText}>No property definitions have been set up for this object type.</div>
              </div>
            </div>
          )
        )}

        {/* ═══ DYNAMIC TABS ═══ */}
        {activeTab !== 'overview' && activeTab !== 'properties' && (() => {
          const group = linkGroups.find(g => g.typeId === activeTab);
          if (!group) return null;
          const allPropKeys = new Set<string>();
          for (const link of group.links) {
            for (const key of Object.keys(link.relatedProperties || {})) allPropKeys.add(key);
          }
          const displayCols = Array.from(allPropKeys).filter(
            k => !['id', 'name', 'primary_key', 'object_type_id', 'user_id', 'status', 'created_at', 'updated_at', 'extraction_id'].includes(k)
          ).slice(0, 7);

          return (
            <div style={{ overflow: 'auto', padding: '24px', maxWidth: 960, margin: '0 auto', width: '100%' }}>
              <table className={styles.linkedTable}>
                <thead><tr><th>Title</th>{displayCols.map(col => <th key={col}>{col.replace(/_/g, ' ')}</th>)}</tr></thead>
                <tbody>
                  {group.links.map(link => (
                    <tr key={link.id}>
                      <td>
                        <span className={styles.linkedTableIcon} style={{ background: group.typeColor }}>
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /></svg>
                        </span>
                        {link.relatedName}
                      </td>
                      {displayCols.map(col => <td key={col}>{getValue(link.relatedProperties?.[col]) || '—'}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()}
      </div>
    </div>
  );
}