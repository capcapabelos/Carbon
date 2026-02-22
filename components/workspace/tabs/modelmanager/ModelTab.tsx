// ═══════════════════════════════════════════════════════════════════
// ModelTab.tsx — v6.1 (Materialize deepState support)
//
// v6.1 CHANGES (over v6.0):
//   - Added materializeData state + deepState.materialize consumption
//   - ObjectTypeView receives materializeData + onMaterializeHandled
//   - Supports GraphEditor → "Materialize as object" → navigate here
//
// Simplified sidebar focused on what the user actually needs:
//   - Object Types (main)
//   - Relationships (global view of real links — coming soon)
//   - Activity (timeline — coming soon)
//   - Settings (config — coming soon)
//
// Removed: Properties, Link Types, Action Types, Shared Properties,
//          Groups, Interfaces, Value Types, Functions, Health Issues,
//          Cleanup, Configuration — all as dedicated sections.
//
// All infrastructure (link_types, properties, actions) still exists
// in the backend — just not surfaced as standalone sidebar sections.
// They're accessible inside each ObjectTypeView.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useUser } from '@clerk/nextjs';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import styles from './modelmanager.module.css';
import { CreateObjectWizard, type ObjectTypeConfig } from './newobject';
import AutoDetectWizard from './objectnode/AutoDetectWizard';
import NewObjectModal from './NewObjectModal';
import ObjectExplorer from './ObjectExplorer';
import { ObjectTypeView } from './objecttype';
import TrackingSection from './TrackingSection';

// ============================================================================
// LOCAL TYPES
// ============================================================================

interface ObjectTypeRecord {
  id: string;
  name: string;
  pluralName: string;
  description: string;
  color: string;
  sourceService: string;
  sourceName: string;
  datasetName: string;
  datasetId: string;
  propertyCount: number;
  linkCount: number;
  objectCount: number;
  status: 'active' | 'draft' | 'archived';
  createdAt: string;
}

// ============================================================================
// SIMPLIFIED SIDEBAR NAV
// ============================================================================

type SidebarSection = 'object_types' | 'relationships' | 'tracking' | 'activity' | 'settings';

interface NavItem {
  id: SidebarSection;
  label: string;
  icon: React.ReactNode;
  showCount?: boolean;
  comingSoon?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'object_types',
    label: 'Object types',
    showCount: true,
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
        <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
      </svg>
    ),
  },
  {
    id: 'relationships',
    label: 'Relationships',
    showCount: true,
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </svg>
    ),
    comingSoon: true,
  },
  {
    id: 'tracking',
    label: 'Tracking',
    showCount: true,
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <circle cx="12" cy="12" r="10" />
        <circle cx="12" cy="12" r="6" />
        <circle cx="12" cy="12" r="2" />
        <line x1="12" y1="2" x2="12" y2="4" />
        <line x1="12" y1="20" x2="12" y2="22" />
        <line x1="2" y1="12" x2="4" y2="12" />
        <line x1="20" y1="12" x2="22" y2="12" />
      </svg>
    ),
  },
  {
  id: 'activity' as SidebarSection,
  label: 'Activity',
  icon: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" />
    </svg>
  ),
  comingSoon: true,
},
  {
    id: 'settings',
    label: 'Settings',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    ),
    comingSoon: true,
  },
];

function mapObjectType(ot: any): ObjectTypeRecord {
  return {
    id: ot.id,
    name: ot.name,
    pluralName: ot.plural_name || ot.pluralName || ot.name + 's',
    description: ot.description || '',
    color: ot.color || '#2d72d2',
    sourceService: ot.source_service || ot.sourceService || '',
    sourceName: ot.dataset_name || ot.datasetName || '',
    datasetName: ot.dataset_name || ot.datasetName || '',
    datasetId: ot.dataset_id || ot.datasetId || '',
    propertyCount: ot.property_count ?? ot.propertyCount ?? 0,
    linkCount: ot.link_count ?? ot.linkCount ?? 0,
    objectCount: ot.object_count ?? ot.objectCount ?? 0,
    status: ot.status || 'active',
    createdAt: ot.created_at || ot.createdAt || new Date().toISOString(),
  };
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ModelTab() {
  const { user } = useUser();
  const userId = user?.id || '';
  const { currentView } = useWorkspace();

  const [activeSection, setActiveSection] = useState<SidebarSection>('object_types');
  const [searchQuery, setSearchQuery] = useState('');
  const [showWizard, setShowWizard] = useState(false);
  const [showAutoDetect, setShowAutoDetect] = useState(false);
  const [showManualInfo, setShowManualInfo] = useState(false);
  const [showNewObjectModal, setShowNewObjectModal] = useState(false);
  const [selectedObjectTypeId, setSelectedObjectTypeId] = useState<string | null>(null);
  const [selectedObjectNav, setSelectedObjectNav] = useState<{ objectTypeId: string; objectId: string; objectName: string } | null>(null);

  const [objectTypes, setObjectTypes] = useState<ObjectTypeRecord[]>([]);
  const [hoveredCard, setHoveredCard] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [trackingSourceCount, setTrackingSourceCount] = useState(0);

  // ← ADDED: Materialize data from GraphEditor deepState
  const [materializeData, setMaterializeData] = useState<any>(null);

  // Track whether we've consumed the deep navigation from currentView
  const deepNavConsumed = useRef(false);

  const loadObjectTypes = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/model?userId=${userId}`);
      if (!res.ok) return;
      const text = await res.text();
      if (text.startsWith('<!') || text.startsWith('<html')) return;
      const data = JSON.parse(text);
      if (data.objectTypes) {
        setObjectTypes(data.objectTypes.map(mapObjectType));
      }
    } catch (err) {
      console.error('[ModelTab] Failed to load object types:', err);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => { loadObjectTypes(); }, [loadObjectTypes]);

  // ── Deep navigation from OmniSearch / Recents / GraphEditor materialize ──
  // Handles two deepState shapes:
  //   1. { objectTypeId, objectId?, objectName? } — from OmniSearch/Recents
  //   2. { materialize: { targetObjectTypeId, pendingLinkId, ... } } — from GraphEditor
  useEffect(() => {
    if (deepNavConsumed.current || isLoading || objectTypes.length === 0) return;
    const ds = (currentView as any).deepState as Record<string, any> | undefined;
    if (!ds) return;

    // ← ADDED: Handle materialize deepState from GraphEditor
    if (ds.materialize) {
      const m = ds.materialize;
      if (m.targetObjectTypeId) {
        setSelectedObjectTypeId(m.targetObjectTypeId);
        setMaterializeData(m);
        setActiveSection('object_types');
        deepNavConsumed.current = true;
        return;
      }
    }

    // Original: OmniSearch / Recents navigation
    if (ds.objectTypeId) {
      setSelectedObjectTypeId(ds.objectTypeId);
      if (ds.objectId && ds.objectName) {
        setSelectedObjectNav({
          objectTypeId: ds.objectTypeId,
          objectId: ds.objectId,
          objectName: ds.objectName,
        });
      }
      deepNavConsumed.current = true;
    }
  }, [currentView, isLoading, objectTypes]);

  const counts = useMemo<Partial<Record<SidebarSection, number>>>(() => {
    const totalLinks = objectTypes.reduce((s, o) => s + (o.linkCount || 0), 0);
    return {
      object_types: objectTypes.length,
      relationships: totalLinks,
      tracking: trackingSourceCount,
    };
  }, [objectTypes, trackingSourceCount]);

  const handleCreateComplete = useCallback(async (config: ObjectTypeConfig) => {
    try {
      const res = await fetch('/api/model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          name: config.metadata.name,
          pluralName: config.metadata.pluralName,
          description: config.metadata.description,
          color: config.metadata.iconColor,
          sourceId: config.source.sourceId,
          sourceService: config.source.sourceService,
          datasetId: config.source.datasetId,
          datasetName: config.source.datasetName,
          primaryKeyColumn: config.properties.find(p => p.role === 'primary')?.columnName || null,
          titleColumn: config.properties.find(p => p.role === 'title')?.columnName || null,
          properties: config.properties,
          actions: config.actions,
          saveLocation: config.saveLocation,
        }),
      });
      const data = await res.json();
      if (res.ok && data.objectType) {
        setObjectTypes(prev => [...prev, mapObjectType(data.objectType)]);
      }
    } catch (err) {
      console.error('[ModelTab] Create error:', err);
    }
    setShowWizard(false);
  }, [userId]);

  const handleAutoDetectComplete = useCallback((configs: ObjectTypeConfig[]) => {
    loadObjectTypes();
    setShowAutoDetect(false);
  }, [loadObjectTypes]);

  const handleDeleteObjectType = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/model?userId=${userId}&id=${id}&resource=object_type`, { method: 'DELETE' });
      if (res.ok) setObjectTypes(prev => prev.filter(o => o.id !== id));
    } catch (err) {
      console.error('[ModelTab] Delete error:', err);
    }
  }, [userId]);

  const filteredObjects = useMemo(() => {
    if (!searchQuery) return objectTypes;
    const q = searchQuery.toLowerCase();
    return objectTypes.filter(o =>
      o.name.toLowerCase().includes(q) ||
      o.description?.toLowerCase().includes(q) ||
      o.sourceService?.toLowerCase().includes(q)
    );
  }, [objectTypes, searchQuery]);

  const hasObjectTypes = objectTypes.length > 0;

  // ═══════════════════════════════════════════════════
  // RENDER: ObjectTypeView drill-down
  // ═══════════════════════════════════════════════════

  if (selectedObjectTypeId) {
    return (
      <div className={styles.container}>
        <div className={styles.sidebar}>
          <div className={styles.topBar}>
            <svg className={styles.topBarLogo} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
            </svg>
            <span className={styles.topBarTitle}>Model Manager</span>
          </div>
          {NAV_ITEMS.map(item => (
            <button
              key={item.id}
              className={`${styles.sidebarItem} ${activeSection === item.id ? styles.sidebarItemActive : ''}`}
              onClick={() => { setActiveSection(item.id); setSelectedObjectTypeId(null); setMaterializeData(null); }}
              style={item.comingSoon ? { opacity: 0.5 } : undefined}
            >
              <span className={styles.sidebarItemIcon}>{item.icon}</span>
              <span className={styles.sidebarItemLabel}>{item.label}</span>
              {item.comingSoon && (
                <span style={{ fontSize: 9, color: 'var(--ws-text-quaternary)', marginLeft: 'auto', fontWeight: 500, letterSpacing: '0.03em' }}>SOON</span>
              )}
              {item.showCount && !item.comingSoon && (
                <span className={styles.sidebarItemCount}>{counts[item.id] ?? 0}</span>
              )}
            </button>
          ))}
        </div>
        <div className={styles.main} style={{ padding: 0, display: 'flex', flexDirection: 'column' }}>
          <ObjectTypeView
            objectTypeId={selectedObjectTypeId}
            userId={userId}
            initialObjectId={selectedObjectNav?.objectTypeId === selectedObjectTypeId ? selectedObjectNav.objectId : undefined}
            initialObjectName={selectedObjectNav?.objectTypeId === selectedObjectTypeId ? selectedObjectNav.objectName : undefined}
            onBack={() => { setSelectedObjectTypeId(null); setSelectedObjectNav(null); setMaterializeData(null); loadObjectTypes(); }}
            materializeData={materializeData}
            onMaterializeHandled={() => setMaterializeData(null)}
          />
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════
  // RENDER: Main grid view
  // ═══════════════════════════════════════════════════

  return (
    <div className={styles.container}>
      {/* ── Sidebar ── */}
      <div className={styles.sidebar}>
        <div className={styles.topBar}>
          <svg className={styles.topBarLogo} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
            <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
          </svg>
          <span className={styles.topBarTitle}>Model Manager</span>
        </div>
        {NAV_ITEMS.map(item => (
          <button
            key={item.id}
            className={`${styles.sidebarItem} ${activeSection === item.id ? styles.sidebarItemActive : ''}`}
            onClick={() => !item.comingSoon && setActiveSection(item.id)}
            style={item.comingSoon ? { opacity: 0.5, cursor: 'default' } : undefined}
          >
            <span className={styles.sidebarItemIcon}>{item.icon}</span>
            <span className={styles.sidebarItemLabel}>{item.label}</span>
            {item.comingSoon && (
              <span style={{ fontSize: 9, color: 'var(--ws-text-quaternary)', marginLeft: 'auto', fontWeight: 500, letterSpacing: '0.03em' }}>SOON</span>
            )}
            {item.showCount && !item.comingSoon && (
              <span className={styles.sidebarItemCount}>{counts[item.id] ?? 0}</span>
            )}
          </button>
        ))}
      </div>

      {/* ── Main ── */}
      <div className={styles.main}>
        {activeSection === 'tracking' ? (
          <TrackingSection
            userId={userId}
            objectTypes={objectTypes.map(o => ({ id: o.id, name: o.name, color: o.color }))}
            onSourceCountChange={setTrackingSourceCount}
          />
        ) : (
        <>
        {/* ── Object Explorer search ── */}
        <div style={{ padding: '20px 24px 0' }}>
          <ObjectExplorer
            objectTypes={objectTypes.map(o => ({
              id: o.id, name: o.name, color: o.color, objectCount: o.objectCount,
            }))}
            userId={userId}
            onSelectObjectType={(id) => setSelectedObjectTypeId(id)}
            onSelectObject={(typeId, objId, objName) => {
              setSelectedObjectNav({ objectTypeId: typeId, objectId: objId, objectName: objName });
              setSelectedObjectTypeId(typeId);
            }}
          />
        </div>

        <div style={{ padding: '0 24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className={styles.topBarSpacer} />
            <div className={styles.topBarActions}>
              <button className={styles.topBarNewBtn} onClick={() => setShowNewObjectModal(true)}>
                New ▾
              </button>
            </div>
          </div>
        </div>

        <div className={styles.mainContent}>
          {/* Loading */}
          {isLoading && !hasObjectTypes && (
            <div className={styles.emptyState}>
              <div className={styles.emptyIcon}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" style={{ animation: 'spin 1s linear infinite' }}>
                  <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                </svg>
              </div>
              <h3 className={styles.emptyTitle}>Loading model…</h3>
            </div>
          )}

          {/* Object types grid */}
          {!isLoading && hasObjectTypes ? (
            <div className={styles.discoverContent}>
              <div className={styles.discoverHeader}>
                <h3 className={styles.discoverTitle}>Object types</h3>
                <span className={styles.discoverCount}>
                  {filteredObjects.length} type{filteredObjects.length !== 1 ? 's' : ''}
                </span>
              </div>
              <div className={styles.discoverGrid}>
                {filteredObjects.map(obj => {
                  const isH = hoveredCard === obj.id;
                  return (
                    <div
                      key={obj.id}
                      className={`${styles.objectCard} ${isH ? styles.objectCardHover : ''}`}
                      onMouseEnter={() => setHoveredCard(obj.id)}
                      onMouseLeave={() => setHoveredCard(null)}
                      onClick={() => setSelectedObjectTypeId(obj.id)}
                      style={{ cursor: 'pointer' }}
                    >
                      <div className={styles.objectCardTop}>
                        <div className={styles.objectCardIconCube} style={{ background: `${obj.color}12`, border: `1px solid ${obj.color}25` }}>
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={obj.color} strokeWidth="1.6" strokeLinecap="round">
                            <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                            <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
                          </svg>
                        </div>
                        <span className={styles.objectCardStatus} data-status={obj.status} />
                      </div>
                      <div className={styles.objectCardName}>{obj.name}</div>
                      {obj.description && <div className={styles.objectCardDesc}>{obj.description}</div>}
                      <div className={styles.objectCardMeta}>
                        <span className={styles.objectCardMetaItem}>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                            <line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" />
                            <line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" />
                          </svg>
                          {obj.propertyCount} props
                        </span>
                        <span className={styles.objectCardMetaItem}>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                          </svg>
                          {obj.linkCount} links
                        </span>
                        {obj.objectCount > 0 && (
                          <span className={styles.objectCardMetaItem}>
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
                            </svg>
                            {obj.objectCount} objects
                          </span>
                        )}
                        {obj.sourceService && (
                          <span className={styles.objectCardSource}>{obj.sourceService}</span>
                        )}
                      </div>
                    </div>
                  );
                })}

                <div className={styles.objectCardAdd} onClick={() => setShowNewObjectModal(true)}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                    <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                  <span>New object type</span>
                </div>
              </div>
            </div>
          ) : !isLoading ? (
            <div className={styles.emptyState}>
              <div className={styles.emptyIcon}>
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                  <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                  <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
                </svg>
              </div>
              <h3 className={styles.emptyTitle}>Your model has no object types</h3>
              <p className={styles.emptyDesc}>
                Upload your data and let AI automatically detect object types, properties, and relationships — or create them manually.
              </p>
              <div className={styles.emptyActions}>
                <button className={styles.emptyActionPrimary} onClick={() => setShowAutoDetect(true)}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M12 2l1.09 3.41L16 4l-1.41 2.91L18 8l-3.41 1.09L16 12l-2.91-1.41L12 14l-1.09-3.41L8 12l1.41-2.91L6 8l3.41-1.09L8 4l2.91 1.41z" />
                  </svg>
                  Auto-detect objects
                </button>
                <div className={styles.emptyActionRow}>
                  <button className={styles.emptyAction} onClick={() => setShowWizard(true)}>
                    Create manually
                  </button>
                  <div className={styles.infoIconWrap}>
                    <button className={styles.infoIconBtn} onClick={() => setShowManualInfo(!showManualInfo)} aria-label="More info">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" />
                      </svg>
                    </button>
                    {showManualInfo && (
                      <div className={styles.infoPopover}>
                        <div className={styles.infoPopoverTitle}>Manual object creation</div>
                        <div className={styles.infoPopoverText}>
                          Create a single object type by selecting a backing dataset, then configure its properties step by step.
                        </div>
                        <button className={styles.infoPopoverClose} onClick={() => setShowManualInfo(false)}>Got it</button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>
        </>
        )}
      </div>

      {showNewObjectModal && (
        <NewObjectModal
          onClose={() => setShowNewObjectModal(false)}
          onManual={() => { setShowNewObjectModal(false); setShowWizard(true); }}
          onAutoDetect={() => { setShowNewObjectModal(false); setShowAutoDetect(true); }}
        />
      )}

      {showWizard && (
        <CreateObjectWizard
          onClose={() => setShowWizard(false)}
          onComplete={handleCreateComplete}
          isFirstTime={objectTypes.length === 0}
          userId={userId}
        />
      )}

      {showAutoDetect && (
        <AutoDetectWizard
          onClose={() => setShowAutoDetect(false)}
          onComplete={handleAutoDetectComplete}
          userId={userId}
        />
      )}
    </div>
  );
}