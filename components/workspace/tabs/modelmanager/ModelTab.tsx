// ═══════════════════════════════════════════════════════════════════
// ModelTab.tsx — v6.2 (sessionStorage persistence for deep navigation)
//
// v6.2 CHANGES (over v6.1):
//   - Persist activeSection, selectedObjectTypeId, selectedObjectNav
//     to sessionStorage on every change
//   - Restore on mount → user stays on same object type / object view
//   - deepState from WorkspaceShell takes priority over session
//   - Added renderSidebar() helper to DRY up sidebar duplication
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useUser } from '@clerk/nextjs';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import styles from './modelmanager.module.css';
import { CreateObjectWizard, type ObjectTypeConfig } from './newobjecttype';

import ObjectExplorer from './ObjectExplorer';
import { ObjectTypeView, renderIconByName } from './objecttype';
import TrackingSection from './TrackingSection';
import LinkTypesManager from './linktypes/LinkTypesManager';
import LinkTypeDetailView from './linktypes/LinkTypeDetailView';
import type { LinkTypeRecord } from './linktypes/types';
import ReviewChangesModal, { type PendingChange } from './ReviewChangesModal';

// ============================================================================
// TYPES
// ============================================================================

interface ObjectTypeRecord {
  id: string; name: string; pluralName: string; description: string;
  icon: string; color: string; sourceService: string; sourceName: string;
  datasetName: string; datasetId: string; propertyCount: number;
  linkCount: number; objectCount: number; status: 'active' | 'draft' | 'archived';
  createdAt: string;
  primaryKeyColumn?: string | null;
  titleColumn?: string | null;
}

type SidebarSection = 'object_types' | 'link_types' | 'tracking' | 'activity' | 'settings';

interface NavItem {
  id: SidebarSection; label: string; icon: React.ReactNode;
  showCount?: boolean; comingSoon?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'object_types', label: 'Object types', showCount: true, icon: renderIconByName('cube', 16, '#E07B39') },
  { id: 'link_types', label: 'Link types', showCount: true, icon: renderIconByName('link', 16, '#2d72d2') },
  { id: 'tracking', label: 'Tracking', showCount: true, icon: renderIconByName('target', 16, '#2d72d2') },
  { id: 'activity', label: 'Activity', comingSoon: true, icon: renderIconByName('time', 16, '#78909C') },
  { id: 'settings', label: 'Settings', comingSoon: true, icon: renderIconByName('settings', 16, '#78909C') },
];

function mapObjectType(ot: any): ObjectTypeRecord {
  return {
    id: ot.id, name: ot.name,
    pluralName: ot.plural_name || ot.pluralName || ot.name + 's',
    description: ot.description || '', icon: ot.icon || 'cube', color: ot.color || '#2d72d2',
    sourceService: ot.source_service || ot.sourceService || '',
    sourceName: ot.dataset_name || ot.datasetName || '',
    datasetName: ot.dataset_name || ot.datasetName || '',
    datasetId: ot.dataset_id || ot.datasetId || '',
    propertyCount: ot.property_count ?? ot.propertyCount ?? 0,
    linkCount: ot.link_count ?? ot.linkCount ?? 0,
    objectCount: ot.object_count ?? ot.objectCount ?? 0,
    status: ot.status || 'active',
    createdAt: ot.created_at || ot.createdAt || new Date().toISOString(),
    primaryKeyColumn: ot.primary_key_column || ot.primaryKeyColumn || null,
    titleColumn: ot.title_column || ot.titleColumn || null,
  };
}

// ============================================================================
// SESSION PERSISTENCE
// ============================================================================

const MT_SESSION_KEY = 'model_tab_nav';

interface ModelTabNavState {
  activeSection: SidebarSection;
  selectedObjectTypeId: string | null;
  selectedObjectNav: { objectTypeId: string; objectId: string; objectName: string } | null;
}

function saveModelTabNav(state: ModelTabNavState) {
  try { sessionStorage.setItem(MT_SESSION_KEY, JSON.stringify(state)); } catch {}
}

function restoreModelTabNav(): ModelTabNavState | null {
  try {
    const raw = sessionStorage.getItem(MT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.activeSection === 'string') return parsed;
  } catch {}
  return null;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ModelTab() {
  const { user } = useUser();
  const userId = user?.id || '';
  const { currentView, trackRecent } = useWorkspace();

  // Restore from session (only on first mount, before deepState overrides)
  const savedNav = useRef(restoreModelTabNav());
  const hasDeepState = !!(currentView as any)?.deepState;

  const [activeSection, setActiveSection] = useState<SidebarSection>(
    hasDeepState ? 'object_types' : (savedNav.current?.activeSection || 'object_types')
  );
  const [selectedObjectTypeId, setSelectedObjectTypeId] = useState<string | null>(
    hasDeepState ? null : (savedNav.current?.selectedObjectTypeId || null)
  );
  const [selectedObjectNav, setSelectedObjectNav] = useState<{
    objectTypeId: string; objectId: string; objectName: string;
  } | null>(
    hasDeepState ? null : (savedNav.current?.selectedObjectNav || null)
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [showWizard, setShowWizard] = useState(false);
  const [showManualInfo, setShowManualInfo] = useState(false);

  const [objectTypes, setObjectTypes] = useState<ObjectTypeRecord[]>([]);
  const [hoveredCard, setHoveredCard] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [trackingSourceCount, setTrackingSourceCount] = useState(0);
  const [linkTypeCount, setLinkTypeCount] = useState(0);
  const [selectedLinkType, setSelectedLinkType] = useState<LinkTypeRecord | null>(null);
  const [pendingEdits, setPendingEdits] = useState(0);
  const [pendingWarnings, setPendingWarnings] = useState(0);
  const [pendingErrors, setPendingErrors] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [pendingChangesList, setPendingChangesList] = useState<PendingChange[]>([]);
  const saveHandlerRef = useRef<(() => Promise<void>) | null>(null);

  const deepNavConsumed = useRef(false);

  // ── Persist nav state on every change ──
  useEffect(() => {
    saveModelTabNav({ activeSection, selectedObjectTypeId, selectedObjectNav });
  }, [activeSection, selectedObjectTypeId, selectedObjectNav]);

  // ── Load object types ──
  const loadObjectTypes = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/model?userId=${userId}`);
      if (!res.ok) return;
      const text = await res.text();
      if (text.startsWith('<!') || text.startsWith('<html')) return;
      const data = JSON.parse(text);
      if (data.objectTypes) setObjectTypes(data.objectTypes.map(mapObjectType));
    } catch (err) { console.error('[ModelTab] Load error:', err); }
    finally { setIsLoading(false); }
  }, [userId]);

  useEffect(() => { loadObjectTypes(); }, [loadObjectTypes]);

  // ── Deep navigation from WorkspaceShell (OmniSearch / Recents / GraphEditor) ──
  useEffect(() => {
    if (deepNavConsumed.current || isLoading || objectTypes.length === 0) return;
    const ds = (currentView as any).deepState as Record<string, any> | undefined;
    if (!ds) return;

    if (ds.objectTypeId) {
      setSelectedObjectTypeId(ds.objectTypeId);
      if (ds.objectId && ds.objectName) {
        setSelectedObjectNav({ objectTypeId: ds.objectTypeId, objectId: ds.objectId, objectName: ds.objectName });
      }
      deepNavConsumed.current = true;
    }
  }, [currentView, isLoading, objectTypes]);

  const counts = useMemo<Partial<Record<SidebarSection, number>>>(() => {
    return { object_types: objectTypes.length, link_types: linkTypeCount, tracking: trackingSourceCount };
  }, [objectTypes, linkTypeCount, trackingSourceCount]);

  const handleCreateComplete = useCallback(async (config: ObjectTypeConfig) => {
    try {
      const res = await fetch('/api/model', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId, name: config.metadata.name, pluralName: config.metadata.pluralName,
          description: config.metadata.description, icon: config.metadata.icon || 'cube', color: config.metadata.iconColor,
          sourceId: config.source.sourceId, sourceService: config.source.sourceService,
          datasetId: config.source.datasetId, datasetName: config.source.datasetName,
          primaryKeyColumn: config.properties.find(p => p.role === 'primary')?.columnName || null,
          titleColumn: config.properties.find(p => p.role === 'title')?.columnName || null,
          properties: config.properties, saveLocation: config.saveLocation,
        }),
      });
      const data = await res.json();
      if (res.ok && data.objectType) setObjectTypes(prev => [...prev, mapObjectType(data.objectType)]);
    } catch (err) { console.error('[ModelTab] Create error:', err); }
    setShowWizard(false);
  }, [userId]);


  const handleDeleteObjectType = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/model?userId=${userId}&id=${id}&resource=object_type`, { method: 'DELETE' });
      if (res.ok) setObjectTypes(prev => prev.filter(o => o.id !== id));
    } catch (err) { console.error('[ModelTab] Delete error:', err); }
  }, [userId]);

  const filteredObjects = useMemo(() => {
    if (!searchQuery) return objectTypes;
    const q = searchQuery.toLowerCase();
    return objectTypes.filter(o => o.name.toLowerCase().includes(q) || o.description?.toLowerCase().includes(q) || o.sourceService?.toLowerCase().includes(q));
  }, [objectTypes, searchQuery]);

  const hasObjectTypes = objectTypes.length > 0;

  const handleBack = useCallback(() => {
    setSelectedObjectTypeId(null);
    setSelectedObjectNav(null);
    loadObjectTypes();
  }, [loadObjectTypes]);

  // ── Track object type / object selection as recent ──
  const handleSelectObjectType = useCallback((id: string) => {
    setSelectedObjectTypeId(id);
    const ot = objectTypes.find(o => o.id === id);
    if (ot) {
      trackRecent({
        key: `object_type:${id}`, iconType: 'object_type', iconName: ot.icon,
        label: ot.name, path: `Model > ${ot.name}`, color: ot.color || '#2d72d2',
        nav: { viewType: 'model', viewLabel: ot.name, deepState: { objectTypeId: id } },
      });
    }
  }, [objectTypes, trackRecent]);

  const handleSelectObject = useCallback((typeId: string, objId: string, objName: string) => {
    setSelectedObjectNav({ objectTypeId: typeId, objectId: objId, objectName: objName });
    setSelectedObjectTypeId(typeId);
    const ot = objectTypes.find(o => o.id === typeId);
    trackRecent({
      key: `object:${objId}`, iconType: 'object', iconName: ot?.icon,
      label: objName, path: `Model > ${ot?.name || 'Type'} > ${objName}`, color: ot?.color || '#06B6D4',
      nav: { viewType: 'model', viewLabel: objName, deepState: { objectTypeId: typeId, objectId: objId, objectName: objName } },
    });
  }, [objectTypes, trackRecent]);

  // ═══ SIDEBAR (shared) ═══
  const renderSidebar = (fromDrillDown: boolean) => (
    <div className={styles.sidebar}>
      {NAV_ITEMS.map(item => (
        <button key={item.id}
          className={`${styles.sidebarItem} ${activeSection === item.id ? styles.sidebarItemActive : ''}`}
          onClick={() => {
            if (item.comingSoon && !fromDrillDown) return;
            setActiveSection(item.id);
            if (fromDrillDown) { setSelectedObjectTypeId(null); setSelectedObjectNav(null); }
          }}
          style={item.comingSoon ? { opacity: 0.5, ...(fromDrillDown ? {} : { cursor: 'default' }) } : undefined}
        >
          <span className={styles.sidebarItemIcon}>{item.icon}</span>
          <span className={styles.sidebarItemLabel}>{item.label}</span>
          {item.comingSoon && <span style={{ fontSize: 9, color: 'var(--ws-text-quaternary)', marginLeft: 'auto', fontWeight: 500, letterSpacing: '0.03em' }}>SOON</span>}
          {item.showCount && !item.comingSoon && <span className={styles.sidebarItemCount}>{counts[item.id] ?? 0}</span>}
        </button>
      ))}
    </div>
  );

  // ═══ TOP BAR (always visible) ═══
  const handleGlobalSave = useCallback(async () => {
    if (saveHandlerRef.current) {
      setIsSaving(true);
      try { await saveHandlerRef.current(); }
      finally { setIsSaving(false); setShowReviewModal(false); }
    }
  }, []);

  const handleOpenReview = useCallback(() => {
    setShowReviewModal(true);
  }, []);

  const handleDiscard = useCallback(() => {
    setPendingEdits(0); setPendingWarnings(0); setPendingErrors(0);
    setPendingChangesList([]);
    saveHandlerRef.current = null;
    setShowReviewModal(false);
  }, []);

  const handlePendingChange = useCallback((edits: number, warns: number, errs: number, saveFn: (() => Promise<void>) | null, changesList?: any[]) => {
    setPendingEdits(edits);
    setPendingWarnings(warns);
    setPendingErrors(errs);
    saveHandlerRef.current = saveFn;
    if (changesList) setPendingChangesList(changesList);
  }, []);

  const topBar = (
    <div className={styles.mmTopBar}>
      <div className={styles.mmTopBarLeft}>
        {renderIconByName('cube', 20, '#E07B39')}
        <span className={styles.mmTopBarTitle}>Model Manager</span>
      </div>
      <div className={styles.mmTopBarRight}>
        {pendingEdits > 0 && (
          <span className={styles.mmTopBarEdits}>{pendingEdits} edit{pendingEdits !== 1 ? 's' : ''}</span>
        )}
        {pendingWarnings > 0 && (
          <span className={styles.mmTopBarWarnings}>
            {renderIconByName('warning-sign', 12, '#C87619')}
            {pendingWarnings}
          </span>
        )}
        {pendingErrors > 0 && (
          <span className={styles.mmTopBarErrors}>
            {renderIconByName('error', 12, '#CD4246')}
            {pendingErrors}
          </span>
        )}
        <button
          className={styles.mmTopBarSaveBtn}
          disabled={pendingEdits === 0 || isSaving}
          onClick={handleOpenReview}
        >
          {isSaving ? 'Saving...' : 'Save'}
        </button>
        <div className={styles.mmTopBarNewBtn}>
          New
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </div>
      </div>
    </div>
  );

  const reviewModal = showReviewModal ? (
    <ReviewChangesModal
      changes={pendingChangesList}
      onClose={() => setShowReviewModal(false)}
      onDiscard={handleDiscard}
      onSave={handleGlobalSave}
      saving={isSaving}
    />
  ) : null;

  // ═══ RENDER: LinkTypeDetailView drill-down ═══
  if (selectedLinkType) {
    return (
      <div className={styles.mmWrapper}>
        {topBar}
        <div className={styles.container}>
          <LinkTypeDetailView
            linkType={selectedLinkType}
            userId={userId}
            onBack={() => { setSelectedLinkType(null); setPendingEdits(0); setPendingWarnings(0); setPendingErrors(0); saveHandlerRef.current = null; }}
            onPendingChange={handlePendingChange}
          />
        </div>
        {reviewModal}
      </div>
    );
  }

  // ═══ RENDER: ObjectTypeView drill-down ═══
  if (selectedObjectTypeId) {
    return (
      <div className={styles.mmWrapper}>
        {topBar}
        <div className={styles.container}>
          <ObjectTypeView
            objectTypeId={selectedObjectTypeId}
            userId={userId}
            initialObjectId={selectedObjectNav?.objectTypeId === selectedObjectTypeId ? selectedObjectNav.objectId : undefined}
            initialObjectName={selectedObjectNav?.objectTypeId === selectedObjectTypeId ? selectedObjectNav.objectName : undefined}
            onBack={handleBack}

            onNavigateToObjectType={(id) => setSelectedObjectTypeId(id)}
            onNavigateToLinkType={(lt) => { setSelectedObjectTypeId(null); setActiveSection('link_types'); setSelectedLinkType(lt); }}
          />
        </div>
        {reviewModal}
      </div>
    );
  }

  // ═══ RENDER: Main grid view ═══
  return (
    <div className={styles.mmWrapper}>
      {topBar}
      <div className={styles.container}>
        {renderSidebar(false)}
      <div className={styles.main}>
        {activeSection === 'link_types' ? (
          <LinkTypesManager userId={userId} onCountChange={setLinkTypeCount} onSelectLinkType={setSelectedLinkType} />
        ) : activeSection === 'tracking' ? (
          <TrackingSection userId={userId} objectTypes={objectTypes.map(o => ({ id: o.id, name: o.name, color: o.color }))} onSourceCountChange={setTrackingSourceCount} />
        ) : (
          <>
            <div style={{ padding: '20px 24px 0' }}>
              <ObjectExplorer
                objectTypes={objectTypes.map(o => ({ id: o.id, name: o.name, icon: o.icon, color: o.color, objectCount: o.objectCount }))}
                userId={userId}
                onSelectObjectType={handleSelectObjectType}
                onSelectObject={handleSelectObject}
              />
            </div>
            <div style={{ padding: '0 24px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div className={styles.topBarSpacer} />
                <div className={styles.topBarActions}>
                  <button className={styles.topBarNewBtn} onClick={() => setShowWizard(true)}>New ▾</button>
                </div>
              </div>
            </div>
            <div className={styles.mainContent}>
              {isLoading && !hasObjectTypes && (
                <div className={styles.emptyState}>
                  <div className={styles.emptyIcon}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" style={{ animation: 'spin 1s linear infinite' }}><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg></div>
                  <h3 className={styles.emptyTitle}>Loading model…</h3>
                </div>
              )}
              {!isLoading && hasObjectTypes ? (
                <div className={styles.discoverContent}>
                  <div className={styles.discoverHeader}>
                    <h3 className={styles.discoverTitle}>Object types</h3>
                    <span className={styles.discoverCount}>{filteredObjects.length} type{filteredObjects.length !== 1 ? 's' : ''}</span>
                  </div>
                  <div className={styles.discoverGrid}>
                    {filteredObjects.map(obj => {
                      const isH = hoveredCard === obj.id;
                      return (
                        <div key={obj.id} className={`${styles.objectCard} ${isH ? styles.objectCardHover : ''}`} onMouseEnter={() => setHoveredCard(obj.id)} onMouseLeave={() => setHoveredCard(null)} onClick={() => handleSelectObjectType(obj.id)} style={{ cursor: 'pointer' }}>
                          <div className={styles.objectCardTop}>
                            <div className={styles.objectCardIconCube} style={{ background: `${obj.color}12`, border: `1px solid ${obj.color}25` }}>
                              {renderIconByName(obj.icon || 'cube', 20, obj.color)}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              {(!obj.primaryKeyColumn || !obj.titleColumn) && (
                                <span className={styles.objectCardWarnIcon} title={!obj.primaryKeyColumn && !obj.titleColumn ? 'No primary key or title configured' : !obj.primaryKeyColumn ? 'No primary key configured' : 'No title configured'}>
                                  {renderIconByName('high-priority', 13, '#cf222e')}
                                </span>
                              )}
                              <span className={styles.objectCardStatus} data-status={obj.status} />
                            </div>
                          </div>
                          <div className={styles.objectCardName}>{obj.name}</div>
                          {obj.description && <div className={styles.objectCardDesc}>{obj.description}</div>}
                          <div className={styles.objectCardMeta}>
                            <span className={styles.objectCardMetaItem}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>{obj.propertyCount} props</span>
                            <span className={styles.objectCardMetaItem}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>{obj.linkCount} links</span>
                            {obj.objectCount > 0 && <span className={styles.objectCardMetaItem}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /></svg>{obj.objectCount} objects</span>}
                            {obj.sourceService && <span className={styles.objectCardSource}>{obj.sourceService}</span>}
                          </div>
                        </div>
                      );
                    })}
                    <div className={styles.objectCardAdd} onClick={() => setShowWizard(true)}>
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
                      <span>New object type</span>
                    </div>
                  </div>
                </div>
              ) : !isLoading ? (
                <div className={styles.emptyState}>
                  <div className={styles.emptyIcon}><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></svg></div>
                  <h3 className={styles.emptyTitle}>Your model has no object types</h3>
                  <p className={styles.emptyDesc}>Create an object type and link a dataset to automatically generate objects from its rows.</p>
                  <div className={styles.emptyActions}>
                    <div className={styles.emptyActionRow}>
                      <button className={styles.emptyActionPrimary} onClick={() => setShowWizard(true)}>Create object type</button>
                      <div className={styles.infoIconWrap}>
                        <button className={styles.infoIconBtn} onClick={() => setShowManualInfo(!showManualInfo)} aria-label="More info"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></svg></button>
                        {showManualInfo && (<div className={styles.infoPopover}><div className={styles.infoPopoverTitle}>Manual object creation</div><div className={styles.infoPopoverText}>Create a single object type by selecting a backing dataset, then configure its properties step by step.</div><button className={styles.infoPopoverClose} onClick={() => setShowManualInfo(false)}>Got it</button></div>)}
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </>
        )}
      </div>
      {showWizard && <CreateObjectWizard onClose={() => setShowWizard(false)} onComplete={handleCreateComplete} isFirstTime={objectTypes.length === 0} userId={userId} />}
      </div>
      {reviewModal}
    </div>
  );
}