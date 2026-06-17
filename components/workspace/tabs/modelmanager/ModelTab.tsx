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
import { CreateObjectWizard, type ObjectTypeConfig, type SourceSelection } from './newobjecttype';

import ObjectExplorer from './ObjectExplorer';
import { ObjectTypeView, renderIconByName, resolveColor } from './objecttype';
import { RoleTooltip } from './objecttype/PropertyRoleBadges';
import { ObjectTypeStatusIcon } from './objecttype/objectTypeStatus';
import TrackingSection from './TrackingSection';
import LinkTypesManager from './linktypes/LinkTypesManager';
import LinkTypeDetailView from './linktypes/LinkTypeDetailView';
import CreateLinkTypeWizard from './objecttype/CreateLinkTypeWizard';
import type { LinkTypeRecord } from './linktypes/types';
import ActionTypesManager, { configToBody as actionTypeConfigToBody } from './actiontypes/ActionTypesManager';
import ActionTypeDetailView from './actiontypes/detail/ActionTypeDetailView';
import CreateActionTypeWizard, { type ActionTypeConfig } from './actiontypes/CreateActionTypeWizard';
import type { ActionTypeRecord } from './actiontypes/types';
import ReviewChangesModal, { type PendingChange } from './ReviewChangesModal';
import ModelSectionEmpty from './ModelSectionEmpty';
import PropertiesSection from './PropertiesSection';
import SharedPropertiesSection from './SharedPropertiesSection';
import CreateSharedPropertyWizard from './CreateSharedPropertyWizard';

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

type SidebarSection = 'object_types' | 'link_types' | 'action_types' | 'shared_properties' | 'properties' | 'functions';

interface NavItem {
  id: SidebarSection; label: string; icon: React.ReactNode;
  showCount?: boolean; comingSoon?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'object_types', label: 'Object types', showCount: true, icon: renderIconByName('cube', 17, 'var(--ws-text-secondary, #5c7080)') },
  { id: 'link_types', label: 'Link types', showCount: true, icon: renderIconByName('link', 17, 'var(--ws-text-secondary, #5c7080)') },
  { id: 'action_types', label: 'Action types', showCount: true, icon: renderIconByName('take-action', 17, 'var(--ws-text-secondary, #5c7080)') },
  { id: 'shared_properties', label: 'Shared properties', showCount: true, icon: renderIconByName('globe-network', 17, 'var(--ws-text-secondary, #5c7080)') },
  { id: 'properties', label: 'Properties', showCount: true, icon: renderIconByName('properties', 17, 'var(--ws-text-secondary, #5c7080)') },
  { id: 'functions', label: 'Functions', showCount: true, icon: renderIconByName('function', 17, 'var(--ws-text-secondary, #5c7080)') },
];

function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return (n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '') + 'k';
  return (n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0).replace(/\.0$/, '') + 'M';
}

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
  // Transient deep-link target when opening an object type straight onto a
  // specific property (from the global Properties section). Not persisted.
  const [selectedPropertyNav, setSelectedPropertyNav] = useState<{
    objectTypeId: string; propertyId: string;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [showWizard, setShowWizard] = useState(false);
  // Pre-selected backing source for the create-object-type wizard, set by the
  // deep-link from the Pipelines "Create new object type" action.
  const [wizardInitialSource, setWizardInitialSource] = useState<SourceSelection | null>(null);
  const [showManualInfo, setShowManualInfo] = useState(false);
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [showLinkTypeWizard, setShowLinkTypeWizard] = useState(false);
  const [showActionTypeWizard, setShowActionTypeWizard] = useState(false);
  const [showSharedPropWizard, setShowSharedPropWizard] = useState(false);
  const [actionTypeBumpKey, setActionTypeBumpKey] = useState(0);
  // Destination seed for the +New auto-create flow (deepState.create). When
  // present it pre-populates the matched wizard's save-location, winning over
  // the workspace favorite-location default. null = manual flow (favorite).
  const [createDestLocation, setCreateDestLocation] = useState<{
    projectId: string; projectName: string; folderId: string | null; folderPath: string;
  } | null>(null);
  const newMenuRef = React.useRef<HTMLDivElement>(null);

  const [objectTypes, setObjectTypes] = useState<ObjectTypeRecord[]>([]);
  const [hoveredCard, setHoveredCard] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [trackingSourceCount, setTrackingSourceCount] = useState(0);
  const [linkTypeCount, setLinkTypeCount] = useState(0);
  const [actionTypeCount, setActionTypeCount] = useState(0);
  const [propertyCount, setPropertyCount] = useState(0);
  const [sharedPropertyCount, setSharedPropertyCount] = useState(0);
  const [sharedPropBumpKey, setSharedPropBumpKey] = useState(0);
  const [selectedLinkType, setSelectedLinkType] = useState<LinkTypeRecord | null>(null);
  const [initialLinkTypeId, setInitialLinkTypeId] = useState<string | null>(null);
  const [initialSharedPropertyId, setInitialSharedPropertyId] = useState<string | null>(null);
  const [selectedActionType, setSelectedActionType] = useState<ActionTypeRecord | null>(null);
  const [initialActionTypeId, setInitialActionTypeId] = useState<string | null>(null);
  const [pendingEdits, setPendingEdits] = useState(0);
  const [pendingWarnings, setPendingWarnings] = useState(0);
  const [pendingErrors, setPendingErrors] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [pendingChangesList, setPendingChangesList] = useState<PendingChange[]>([]);
  const saveHandlerRef = useRef<(() => Promise<void>) | null>(null);

  // Track the last currentView.id whose deepState we already consumed.
  // Using an id sentinel (vs a boolean) lets us re-consume when the user
  // navigates from view to view within the same ModelTab mount — e.g.
  // Object Type view → click an Action Type row → land on AT detail.
  const lastConsumedViewId = useRef<string | null>(null);

  // ── Close "New" menu only on outside click (toggled by the New button) ──
  useEffect(() => {
    if (!showNewMenu) return;
    const handler = (e: MouseEvent) => {
      if (newMenuRef.current && !newMenuRef.current.contains(e.target as Node)) {
        setShowNewMenu(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showNewMenu]);

  // ── Persist nav state on every change ──
  useEffect(() => {
    saveModelTabNav({ activeSection, selectedObjectTypeId, selectedObjectNav });
  }, [activeSection, selectedObjectTypeId, selectedObjectNav]);

  // ── Load object types ──
  const loadObjectTypes = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/model`);
      if (!res.ok) return;
      const text = await res.text();
      if (text.startsWith('<!') || text.startsWith('<html')) return;
      const data = JSON.parse(text);
      if (data.objectTypes) setObjectTypes(data.objectTypes.map(mapObjectType));
    } catch (err) { console.error('[ModelTab] Load error:', err); }
    finally { setIsLoading(false); }
  }, [userId]);

  useEffect(() => { loadObjectTypes(); }, [loadObjectTypes]);

  // ── Deep-link: auto-open the create-object-type wizard with a pre-selected
  // dataset (Pipelines "Create new object type" action). Kept separate from
  // the navigation effect below because it must fire even with zero object
  // types — i.e. the very first object type a workspace ever creates. ──
  const consumedCreateViewId = useRef<string | null>(null);
  useEffect(() => {
    const viewId = currentView?.id || null;
    if (!viewId || consumedCreateViewId.current === viewId) return;
    const ds = (currentView as any).deepState as Record<string, any> | undefined;
    const src = ds?.createObjectTypeSource as SourceSelection | undefined;
    if (src && src.datasetId) {
      setWizardInitialSource(src);
      setShowWizard(true);
      consumedCreateViewId.current = viewId;
    }
  }, [currentView]);

  // ── +New auto-create (uniform deepState.create contract from
  // ProjectDetailView.handleNewAction). On mount, if deepState.create matches
  // one of this app's four ontology kinds, auto-open the matching create
  // wizard and seed its save-location from the project/folder where +New was
  // clicked. One-shot ref so it doesn't re-pop on re-render / restore. Must
  // fire even with zero object types (the very first artifact a workspace
  // creates), so it is kept out of the navigation effect below. ──
  const consumedNewCreateViewId = useRef<string | null>(null);
  useEffect(() => {
    const viewId = currentView?.id || null;
    if (!viewId || consumedNewCreateViewId.current === viewId) return;
    const ds = (currentView as any).deepState as Record<string, any> | undefined;
    const kind = ds?.create as string | undefined;
    if (!kind || !ds?.locationProjectId) return;
    if (kind !== 'object_type' && kind !== 'link_type' && kind !== 'action_type' && kind !== 'shared_property') return;

    const folderName = (ds.locationFolderName as string | null | undefined) ?? null;
    setCreateDestLocation({
      projectId: ds.locationProjectId as string,
      projectName: '',
      folderId: (ds.locationFolderId as string | null) ?? null,
      folderPath: folderName ? `/${folderName}` : '/',
    });

    if (kind === 'object_type') {
      setActiveSection('object_types');
      setShowWizard(true);
    } else if (kind === 'link_type') {
      setActiveSection('link_types');
      setShowLinkTypeWizard(true);
    } else if (kind === 'action_type') {
      setActiveSection('action_types');
      setShowActionTypeWizard(true);
    } else if (kind === 'shared_property') {
      setActiveSection('shared_properties');
      setShowSharedPropWizard(true);
    }
    consumedNewCreateViewId.current = viewId;
  }, [currentView]);

  // ── Deep navigation from WorkspaceShell (OmniSearch / Recents / GraphEditor / intra-tab links) ──
  useEffect(() => {
    if (isLoading || objectTypes.length === 0) return;
    const viewId = currentView?.id || null;
    if (!viewId || lastConsumedViewId.current === viewId) return;
    const ds = (currentView as any).deepState as Record<string, any> | undefined;
    if (!ds) {
      // No deepState on this view — remember it so we don't loop, but don't
      // mutate any local selection (the user reached this view via a
      // non-deep-link path like openModel).
      lastConsumedViewId.current = viewId;
      return;
    }

    if (ds.sharedPropertyId) {
      // Shared-property artifact opened from Files — land on the Shared
      // properties section and select that row (opens its sidebar). The bump
      // key remounts the section so it consumes the new target.
      setActiveSection('shared_properties');
      setInitialSharedPropertyId(ds.sharedPropertyId);
      setSharedPropBumpKey(k => k + 1);
      setSelectedObjectTypeId(null);
      setSelectedObjectNav(null);
      setSelectedActionType(null);
      setSelectedLinkType(null);
    } else if (ds.linkTypeId) {
      // Switching to a link-type target: drop any OT / AT drill-downs so the
      // Back button from the link-type detail lands on the link-types list.
      setActiveSection('link_types');
      setInitialLinkTypeId(ds.linkTypeId);
      setSelectedObjectTypeId(null);
      setSelectedObjectNav(null);
      setSelectedActionType(null);
    } else if (ds.actionTypeId) {
      setActiveSection('action_types');
      setInitialActionTypeId(ds.actionTypeId);
      setSelectedObjectTypeId(null);
      setSelectedObjectNav(null);
      setSelectedLinkType(null);
    } else if (ds.objectTypeId) {
      // Silent fail if the OT was deleted between when the caller
      // captured the id (e.g., a deployed pipeline_output island in
      // the canvas) and now. Falls through to the OT list view rather
      // than mounting ObjectTypeView with a stale id that would
      // 404 on its detail fetch.
      const exists = objectTypes.some((ot) => ot.id === ds.objectTypeId);
      if (exists) {
        setSelectedObjectTypeId(ds.objectTypeId);
        if (ds.objectId && ds.objectName) {
          setSelectedObjectNav({ objectTypeId: ds.objectTypeId, objectId: ds.objectId, objectName: ds.objectName });
        }
      } else {
        setSelectedObjectTypeId(null);
        setSelectedObjectNav(null);
      }
      setSelectedActionType(null);
      setSelectedLinkType(null);
    }
    lastConsumedViewId.current = viewId;
  }, [currentView, isLoading, objectTypes]);

  const counts = useMemo<Partial<Record<SidebarSection, number>>>(() => {
    return {
      object_types: objectTypes.length, link_types: linkTypeCount, action_types: actionTypeCount,
      shared_properties: sharedPropertyCount, properties: propertyCount, functions: 0,
    };
  }, [objectTypes, linkTypeCount, actionTypeCount, propertyCount, sharedPropertyCount]);

  const handleCreateComplete = useCallback(async (config: ObjectTypeConfig) => {
    try {
      const res = await fetch('/api/model', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId, name: config.metadata.name, pluralName: config.metadata.pluralName,
          description: config.metadata.description, icon: config.metadata.icon || 'cube', color: config.metadata.iconColor,
          sourceId: config.source.sourceId, sourceService: config.source.sourceService,
          datasetId: config.source.datasetId, datasetName: config.source.datasetName,
          primaryKeyColumn: config.properties.find(p => p.role === 'primary' || p.role === 'both')?.columnName || null,
          titleColumn: config.properties.find(p => p.role === 'title' || p.role === 'both')?.columnName || null,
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
      const res = await fetch(`/api/model?id=${id}&resource=object_type`, { method: 'DELETE' });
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
    setSelectedPropertyNav(null);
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

  // Deep-link from the global Properties section → open the object type on its
  // Properties tab with the clicked property scrolled-to and highlighted.
  const handleOpenProperty = useCallback((objectTypeId: string, propertyId: string) => {
    setSelectedPropertyNav({ objectTypeId, propertyId });
    handleSelectObjectType(objectTypeId);
  }, [handleSelectObjectType]);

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

  const handleSelectLinkType = useCallback((lt: LinkTypeRecord) => {
    setSelectedLinkType(lt);
    setInitialLinkTypeId(null);
    const label = lt.display_name || lt.name;
    trackRecent({
      key: `link_type:${lt.id}`, iconType: 'link',
      label, path: `Model > Links > ${label}`, color: '#6366f1',
      nav: { viewType: 'model', viewLabel: label, deepState: { linkTypeId: lt.id } },
    });
  }, [trackRecent]);

  const handleSelectActionType = useCallback((at: ActionTypeRecord) => {
    setSelectedActionType(at);
    setInitialActionTypeId(null);
    trackRecent({
      key: `action_type:${at.id}`, iconType: 'action_type', iconName: at.icon,
      label: at.name, path: `Model > Actions > ${at.name}`, color: at.color || '#E07B39',
      nav: { viewType: 'model', viewLabel: at.name, deepState: { actionTypeId: at.id } },
    });
  }, [trackRecent]);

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
        <span className={styles.mmIconBlock}>
          {renderIconByName('cube', 24, '#E07B39', true)}
        </span>
        <span className={styles.mmTopBarTitle}>Ontology Manager</span>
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
        <div ref={newMenuRef} style={{ position: 'relative' }}>
          <div className={styles.mmTopBarNewBtn} onClick={() => setShowNewMenu(!showNewMenu)} style={{ cursor: 'pointer' }}>
            New
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </div>
          {showNewMenu && (
            <div style={{ position: 'absolute', top: '100%', right: 0, marginTop: 4, width: 300, background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)', borderRadius: 8, boxShadow: '0 8px 28px rgba(0,0,0,0.14)', zIndex: 100, overflow: 'hidden', padding: '4px 0' }}>
              {([
                { icon: 'cube', label: 'Object type', desc: 'Map datasets and models to object types', onClick: () => setShowWizard(true) },
                { icon: 'link', label: 'Link type', desc: 'Create relationships between object types', onClick: () => setShowLinkTypeWizard(true) },
                { icon: 'take-action', label: 'Action type', desc: 'Allow users to writeback to their ontology', onClick: () => setShowActionTypeWizard(true) },
                { icon: 'globe-network', label: 'Shared property', desc: 'Create properties that can be shared across object types', onClick: () => setShowSharedPropWizard(true) },
                { icon: 'function', label: 'Function', desc: 'Define object modifications in code', onClick: () => setActiveSection('functions') },
              ] as const).map((item) => (
                <div key={item.label}
                  onClick={() => { setShowNewMenu(false); item.onClick(); }}
                  style={{ display: 'flex', alignItems: 'flex-start', gap: 11, padding: '9px 14px', cursor: 'pointer', transition: 'background 0.1s' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.04))'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                  <span style={{ display: 'inline-flex', flexShrink: 0, marginTop: 1 }}>{renderIconByName(item.icon, 16, 'var(--ws-text-secondary, #5c7080)')}</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)', lineHeight: 1.3 }}>{item.label}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)', lineHeight: 1.35, marginTop: 1 }}>{item.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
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

  // ─── Creation wizards — rendered in every return branch so the top-bar
  // "New" menu works from the main grid *and* any drill-down view
  // (ObjectTypeView, LinkTypeDetailView, ActionTypeDetailView). ───
  const wizards = (
    <>
      {showWizard && (
        <CreateObjectWizard
          onClose={() => { setShowWizard(false); setWizardInitialSource(null); setCreateDestLocation(null); }}
          onComplete={(cfg) => { setWizardInitialSource(null); setCreateDestLocation(null); handleCreateComplete(cfg); }}
          isFirstTime={objectTypes.length === 0}
          userId={userId}
          initialSource={wizardInitialSource}
          initialLocation={createDestLocation}
        />
      )}
      {showLinkTypeWizard && (
        <CreateLinkTypeWizard
          sourceObjectType={{ id: '', name: '', color: '#2d72d2', icon: 'cube' }}
          userId={userId}
          onClose={() => { setShowLinkTypeWizard(false); setCreateDestLocation(null); }}
          onCreated={() => { setShowLinkTypeWizard(false); setCreateDestLocation(null); }}
          initialLocation={createDestLocation}
        />
      )}
      {showSharedPropWizard && (
        <CreateSharedPropertyWizard
          userId={userId}
          initialLocation={createDestLocation}
          onClose={() => { setShowSharedPropWizard(false); setCreateDestLocation(null); }}
          onComplete={async (config) => {
            setCreateDestLocation(null);
            // Persist the shared property as a first-class project_files
            // artifact in the chosen location. Its config lives in metadata
            // until a dedicated shared_properties satellite table exists.
            try {
              if (config.saveLocation) {
                await fetch('/api/projects', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    userId,
                    projectId: config.saveLocation.projectId,
                    parentId: config.saveLocation.folderId,
                    name: config.metadata.name,
                    fileType: 'shared_property',
                    metadata: {
                      description: config.metadata.description,
                      aliases: config.metadata.aliases,
                      api_name: config.metadata.apiName,
                      base_type: config.configuration.baseType,
                      allow_multiple: config.configuration.allowMultiple,
                      visibility: config.configuration.visibility,
                      require_values: config.configuration.requireValues,
                    },
                  }),
                });
              }
            } catch (err) {
              console.error('[ModelTab] Shared property create error:', err);
            } finally {
              setShowSharedPropWizard(false);
              setActiveSection('shared_properties');
              setSharedPropBumpKey(k => k + 1); // remount → refetch the list
            }
          }}
        />
      )}
      {showActionTypeWizard && (
        <CreateActionTypeWizard
          userId={userId}
          initialLocation={createDestLocation}
          onClose={() => { setShowActionTypeWizard(false); setCreateDestLocation(null); }}
          onComplete={async (config: ActionTypeConfig) => {
            setCreateDestLocation(null);
            const body = actionTypeConfigToBody(config);
            if ('error' in body) {
              console.error('[ModelTab] Invalid action type config:', body.error);
              setShowActionTypeWizard(false);
              return;
            }
            try {
              const res = await fetch('/api/actiontypes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
              });
              if (!res.ok) {
                const err = await res.json().catch(() => null);
                console.error('[ModelTab] Action type create failed:', err?.error || `HTTP ${res.status}`);
              }
            } catch (err: any) {
              console.error('[ModelTab] Action type create error:', err?.message || err);
            } finally {
              setShowActionTypeWizard(false);
              setActiveSection('action_types');
              setActionTypeBumpKey(k => k + 1);
            }
          }}
        />
      )}
    </>
  );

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
        {wizards}
      </div>
    );
  }

  // ═══ RENDER: ActionTypeDetailView drill-down ═══
  if (selectedActionType) {
    return (
      <div className={styles.mmWrapper}>
        {topBar}
        <div className={styles.container}>
          <ActionTypeDetailView
            actionType={selectedActionType}
            userId={userId}
            onBack={() => setSelectedActionType(null)}
          />
        </div>
        {reviewModal}
        {wizards}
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
            initialTab={selectedPropertyNav?.objectTypeId === selectedObjectTypeId ? 'properties' : undefined}
            initialFocusedPropertyId={selectedPropertyNav?.objectTypeId === selectedObjectTypeId ? selectedPropertyNav.propertyId : undefined}
            onBack={handleBack}

            onNavigateToObjectType={(id) => setSelectedObjectTypeId(id)}
            onNavigateToLinkType={(lt) => { setSelectedObjectTypeId(null); setActiveSection('link_types'); handleSelectLinkType(lt); }}
          />
        </div>
        {reviewModal}
        {wizards}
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
        <div className={styles.sectionShell}>
        {activeSection === 'action_types' ? (
          <ActionTypesManager
            key={actionTypeBumpKey}
            userId={userId}
            onCountChange={setActionTypeCount}
            onSelectActionType={handleSelectActionType}
            initialActionTypeId={initialActionTypeId}
          />
        ) : activeSection === 'link_types' ? (
          <LinkTypesManager userId={userId} onCountChange={setLinkTypeCount} onSelectLinkType={handleSelectLinkType} initialLinkTypeId={initialLinkTypeId} />
        ) : activeSection === 'shared_properties' ? (
          <SharedPropertiesSection key={sharedPropBumpKey} userId={userId} initialSelectedId={initialSharedPropertyId} onCountChange={setSharedPropertyCount} onNew={() => setShowSharedPropWizard(true)} />
        ) : activeSection === 'properties' ? (
          <PropertiesSection userId={userId} onCountChange={setPropertyCount} onOpenProperty={handleOpenProperty} />
        ) : activeSection === 'functions' ? (
          <ModelSectionEmpty title="Functions" newLabel="New function" emptyText="Could not find any functions" />
        ) : (
          <>
            <div style={{ marginBottom: 16 }}>
              <ObjectExplorer
                objectTypes={objectTypes.map(o => ({ id: o.id, name: o.name, icon: o.icon, color: o.color, objectCount: o.objectCount }))}
                userId={userId}
                onSelectObjectType={handleSelectObjectType}
                onSelectObject={handleSelectObject}
              />
            </div>
            <div className={styles.mainContent}>
              {isLoading && !hasObjectTypes && (
                <div className={styles.emptyState}>
                  <div className={styles.emptyIcon}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" style={{ animation: 'spin 1s linear infinite' }}><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg></div>
                  <h3 className={styles.emptyTitle}>Loading object types…</h3>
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
                            <div className={styles.objectCardIconCube} style={{ background: `${resolveColor(obj.color)}12`, border: `1px solid ${resolveColor(obj.color)}25` }}>
                              {renderIconByName(obj.icon || 'cube', 20, obj.color)}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              {(!obj.primaryKeyColumn || !obj.titleColumn) && (
                                <RoleTooltip
                                  label={
                                    !obj.primaryKeyColumn && !obj.titleColumn
                                      ? 'No primary key or title configured'
                                      : !obj.primaryKeyColumn
                                        ? 'No primary key configured'
                                        : 'No title configured'
                                  }
                                >
                                  <span className={styles.objectCardWarnIcon}>
                                    {renderIconByName('error', 13, '#cf222e')}
                                  </span>
                                </RoleTooltip>
                              )}
                              <ObjectTypeStatusIcon status={obj.status} size={14} />
                            </div>
                          </div>
                          <div className={styles.objectCardName}>{obj.name}</div>
                          {obj.description && <div className={styles.objectCardDesc}>{obj.description}</div>}
                          <div className={styles.objectCardMeta}>
                            <span className={styles.objectCardMetaItem}>{renderIconByName('properties', 12, 'var(--ws-text-quaternary)')}{obj.propertyCount} props</span>
                            <span className={styles.objectCardMetaItem}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>{obj.linkCount} links</span>
                            {obj.objectCount > 0 && <span className={styles.objectCardMetaItem}>{renderIconByName('cube', 12, 'var(--ws-text-quaternary)')}{formatCount(obj.objectCount)} objects</span>}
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
                  <div className={styles.emptyIcon} style={{ marginBottom: 8 }}>{renderIconByName('cube', 64, 'var(--ws-text-tertiary, #8b949e)')}</div>
                  <h3 className={styles.emptyTitle}>Your model has no object types</h3>
                  <p className={styles.emptyDesc}>Create an object type and link a dataset to automatically generate objects from its rows.</p>
                  <div className={styles.emptyActions} style={{ display: 'flex', justifyContent: 'center' }}>
                      <button className={styles.emptyActionPrimary} onClick={() => setShowWizard(true)}>Create object type</button>
                  </div>
                </div>
              ) : null}
            </div>
          </>
        )}
        </div>
      </div>
      </div>
      {reviewModal}
      {wizards}
    </div>
  );
}
