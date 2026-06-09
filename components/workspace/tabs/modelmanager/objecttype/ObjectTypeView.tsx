// components/workspace/tabs/modelmanager/objecttype/ObjectTypeView.tsx
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import styles from './objecttype.module.css';
import ObjectTypeOverview from './ObjectTypeOverview';
import ObjectTypeProperties from './ObjectTypeProperties';
import ObjectTypeActionTypes from './ObjectTypeActionTypes';
import ObjectTypeDatasources from './ObjectTypeDatasources';
import LinkTypesPanel from './LinkTypesPanel';
import ObjectsList from './ObjectsList';
import ObjectTypeMapView from '../objects/ObjectTypeMapView';
import ObjectDetail from '@/components/workspace/tabs/objectexplorer/ObjectDetail';

import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { useDarkMode } from '@/context/DarkModeContext';
import { renderIconByName, resolveColor } from './IconColorPicker';

// ═══════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════

export interface ObjectTypeData {
  id: string;
  name: string;
  plural_name: string;
  description: string;
  color: string;
  icon?: string;
  status: string;
  dataset_id?: string;
  dataset_name?: string;
  /**
   * Lifecycle state of the primary source dataset (datasets.status),
   * resolved by /api/model when objectTypeId is present. 'orphaned' means
   * the original source has been permanently disconnected — surface a
   * warning indicator next to the dataset name in the overview.
   */
  source_dataset_status?: string | null;
  source_service?: string;
  primary_key_column?: string;
  title_column?: string;
  user_id: string;
  project_id?: string;
  created_at: string;
  updated_at: string;
}

export interface PropertyData {
  id: string;
  column_name: string;
  display_name: string;
  description?: string;
  data_type: string;
  raw_type?: string;
  role: string | null;
  enabled: boolean;
  searchable: boolean;
  sort_order: number;
  source?: string;
  source_dataset_id?: string;
  source_column?: string;
  /**
   * Phase 5 schema-enforcement metadata. Stamped by
   * lib/datasets/reconcilers/objectType.ts when the property's source
   * column is dropped or cross-compatGroup retyped. Both columns flow
   * through `select('*')` in /api/model unchanged.
   */
  deprecated_at?: string | null;
  deprecation_reason?: string | null;
  /** When set, this property is bound to a shared property artifact — its
   *  display name + base type come from the shared property; the column stays. */
  shared_property_id?: string | null;
}

export interface LinkTypeData {
  id: string;
  name: string;
  display_name: string;
  description?: string;
  source_type_id: string;
  target_type_id: string;
  source_type_name?: string;
  target_type_name?: string;
  source_type_color?: string;
  target_type_color?: string;
  source_type_icon?: string;
  target_type_icon?: string;
  cardinality: string;
  foreign_key_column?: string;
}

export interface ObjectData {
  id: string;
  name: string;
  primary_key: string;
  properties: Record<string, any>;
  source_dataset_ids: string[];
  confidence: number;
  status: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

// ═══════════════════════════════════════════════════
// PROPS
// ═══════════════════════════════════════════════════

interface ObjectTypeViewProps {
  objectTypeId: string;
  userId: string;
  onBack: () => void;
  initialObjectId?: string;
  initialObjectName?: string;
  /** Deep-link: open straight onto a tab (e.g. 'properties' from the
      global Properties section). Applied on mount only. */
  initialTab?: TabId;
  /** Deep-link: scroll-to + flash this property id once data has loaded. */
  initialFocusedPropertyId?: string | null;
  onNavigateToObjectType?: (objectTypeId: string) => void;
  onNavigateToLinkType?: (linkType: any) => void;
}

type TabId = 'overview' | 'objects' | 'properties' | 'datasources' | 'map';

// ═══════════════════════════════════════════════════

// ═══════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════

export default function ObjectTypeView({ objectTypeId, userId, onBack, initialObjectId, initialObjectName, initialTab, initialFocusedPropertyId, onNavigateToObjectType, onNavigateToLinkType }: ObjectTypeViewProps) {
  const { trackRecent } = useWorkspace();
  const { darkMode } = useDarkMode();
  const [objectType, setObjectType] = useState<ObjectTypeData | null>(null);
  const [properties, setProperties] = useState<PropertyData[]>([]);
  const [linkTypes, setLinkTypes] = useState<LinkTypeData[]>([]);
  const [backingDatasets, setBackingDatasets] = useState<Array<{ datasetId: string; datasetName: string | null }>>([]);
  const [objectCount, setObjectCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>(initialTab ?? 'overview');
  const [propSidebarOpen, setPropSidebarOpen] = useState(false);
  const [focusedPropertyId, setFocusedPropertyId] = useState<string | null>(null);
  // True only for the global-Properties deep-link: focusing the property also
  // pops its configuration sidebar. The in-view Overview handoff leaves it off.
  const [focusOpensSidebar, setFocusOpensSidebar] = useState<boolean>(!!initialFocusedPropertyId);
  // Deep-link focus is applied after the first data load (rows must exist for
  // ObjectTypeProperties to scroll-to/flash). Consumed once, then cleared.
  const pendingFocusRef = useRef<string | null>(initialFocusedPropertyId ?? null);

  /** Overview → Properties tab handoff, with a focus id so the target
      panel can scroll-to/highlight the clicked row (without popping the sidebar). */
  const handleSelectProperty = useCallback((propertyId: string) => {
    setFocusOpensSidebar(false);
    setFocusedPropertyId(propertyId);
    setActiveTab('properties');
  }, []);
  const [schemaTooltip, setSchemaTooltip] = useState<{ top: number; left: number } | null>(null);
  const [selectedObject, setSelectedObject] = useState<{ id: string; name: string } | null>(
    initialObjectId && initialObjectName ? { id: initialObjectId, name: initialObjectName } : null
  );

  /** Select an object AND track it as a recent */
  const selectObject = useCallback((obj: { id: string; name: string }) => {
    setSelectedObject(obj);
    trackRecent({
      key: `object:${obj.id}`, iconType: 'object', iconName: objectType?.icon,
      label: obj.name, path: `Model > ${objectType?.name || 'Type'} > ${obj.name}`,
      color: objectType?.color || '#06B6D4',
      nav: { viewType: 'model', viewLabel: obj.name, deepState: { objectTypeId, objectId: obj.id, objectName: obj.name } },
    });
  }, [trackRecent, objectType, objectTypeId]);

  const hasGeoProperties = useMemo(() => {
    if (properties.length === 0) return false;
    const geoPatterns = ['geo_latitude', 'geo_longitude', 'latitude', 'longitude', 'lat', 'lng', 'lon', 'coordinates', 'coords', 'location'];
    return properties.some(p =>
      geoPatterns.some(pat => (p.column_name || '').toLowerCase().includes(pat))
    );
  }, [properties]);

  // ── Schema warnings ──
  // Two severity tiers:
  //   critical (red)  — PK/title missing. Object type cannot index.
  //   advisory (amber) — properties stamped `deprecated_at` by the
  //                      Phase 5 reconciler. Indexable but stale.
  // When both apply, critical wins on the banner; the tooltip lists
  // every issue regardless.
  const missingPK = !objectType?.primary_key_column;
  const missingTitle = !objectType?.title_column;
  const deprecatedCount = useMemo(
    () => properties.reduce((n, p) => n + (p.deprecated_at ? 1 : 0), 0),
    [properties],
  );
  const hasCritical = missingPK || missingTitle;
  const hasAdvisory = deprecatedCount > 0;
  const hasSchemaWarnings = hasCritical || hasAdvisory;
  const warnTone: 'critical' | 'advisory' = hasCritical ? 'critical' : 'advisory';
  const WARN_COLOR = warnTone === 'critical' ? '#cf222e' : '#d9822b';

  const loadData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const [otRes, objRes] = await Promise.all([
        fetch(`/api/model?objectTypeId=${objectTypeId}`),
        fetch(`/api/model/objects?objectTypeId=${objectTypeId}&limit=1`),
      ]);
      if (!otRes.ok) throw new Error('Failed to load object type');
      const otData = await otRes.json();
      setObjectType(otData.objectType || otData);
      setProperties(otData.properties || []);
      // Deep-link: now that rows exist, hand the focus id to the Properties
      // panel so it scrolls-to + flashes the target row.
      if (pendingFocusRef.current) {
        setFocusedPropertyId(pendingFocusRef.current);
        pendingFocusRef.current = null;
      }
      const rawLinks = otData.links || otData.linkTypes || [];
      // Phase D — surface backing datasets to BulkResolutionPanel.
      // Same data the ColumnMapping subtab uses; capturing here avoids
      // a second round-trip when the bulk panel needs candidate
      // columns to compute suggestions across all bindings.
      setBackingDatasets(
        Array.isArray(otData.datasets)
          ? otData.datasets
              .filter((d: any) => !!d.dataset_id)
              .map((d: any) => ({
                datasetId: String(d.dataset_id),
                datasetName: d.dataset_name ?? null,
              }))
          : [],
      );
      setLinkTypes(rawLinks.map((l: any) => ({
        ...l,
        source_type_name: l.source_type?.name || l.source_type_name || '',
        target_type_name: l.target_type?.name || l.target_type_name || '',
        source_type_color: l.source_type?.color || l.source_type_color || '#2d72d2',
        target_type_color: l.target_type?.color || l.target_type_color || '#2d72d2',
        source_type_icon: l.source_type?.icon || l.source_type_icon || 'cube',
        target_type_icon: l.target_type?.icon || l.target_type_icon || 'cube',
      })));
      if (objRes.ok) {
        const objData = await objRes.json();
        setObjectCount(objData.total || 0);
      }
    } catch (err: any) {
      console.error('[ObjectTypeView] Load error:', err);
      setError(err.message || 'Failed to load object type');
    } finally {
      setLoading(false);
    }
  }, [objectTypeId, userId]);

  useEffect(() => { loadData(true); }, [loadData]);

  // ── Cross-tab refetch on dataset rebirth ──
  // SourceDetailView dispatches `node:dataset-rebirth` after a successful
  // sync run that refreshed an orphaned dataset. We pull a fresh copy of
  // the object type so the linked dataset rows + the primary source dataset
  // both shed their orphan badge in real-time, without forcing the user to
  // re-navigate. The /api/model endpoint runs the canonical orphan enricher
  // so the badge state is always coherent across tabs.
  useEffect(() => {
    const handler = () => { loadData(false); };
    window.addEventListener('node:dataset-rebirth', handler);
    return () => window.removeEventListener('node:dataset-rebirth', handler);
  }, [loadData]);

  const refreshObjectCount = useCallback(async () => {
    try {
      const res = await fetch(`/api/model/objects?objectTypeId=${objectTypeId}&limit=1`);
      if (res.ok) {
        const data = await res.json();
        setObjectCount(data.total || 0);
      }
    } catch {}
  }, [objectTypeId, userId]);

  // ── Inline field changes (persists immediately via PUT) ──
  const handleFieldChanged = useCallback(async (updates: Record<string, any>) => {
    // Optimistic update
    setObjectType(prev => prev ? { ...prev, ...updates } : prev);
    try {
      const res = await fetch('/api/model', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id: objectTypeId, updates }),
      });
      if (!res.ok) {
        loadData(); // Revert on failure
      } else if (updates.primary_key_column !== undefined || updates.title_column !== undefined) {
        // PK/title change triggers auto-sync — refresh counts
        refreshObjectCount();
      }
    } catch {
      loadData();
    }
  }, [userId, objectTypeId, loadData]);


  if (loading) {
    return (
      <div className={styles.container}>
        <div className={styles.loadingState}>
          <div className={styles.spinner} />
          <span className={styles.loadingText}>Loading object type…</span>
        </div>
      </div>
    );
  }

  if (error || !objectType) {
    return (
      <div className={styles.container}>
        <div className={styles.errorState}>
          <span className={styles.errorText}>{error || 'Object type not found'}</span>
          <button className={styles.retryBtn} onClick={() => loadData(true)}>Retry</button>
          <button className={styles.retryBtn} onClick={onBack}>Go back</button>
        </div>
      </div>
    );
  }

  // ── Sidebar nav items ──
  const navItems: { id: TabId; label: string; count?: number; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'Overview', icon: renderIconByName('desktop', 16, 'currentColor') },
    { id: 'properties', label: 'Properties', count: properties.length, icon: renderIconByName('properties', 16, 'currentColor') },
    { id: 'datasources', label: 'Datasources', icon: renderIconByName('database', 16, 'currentColor') },
    { id: 'objects', label: 'Objects', count: objectCount, icon: renderIconByName('cube', 16, 'currentColor') },
    ...(hasGeoProperties ? [{ id: 'map' as TabId, label: 'Map', icon: renderIconByName('map-marker', 16, 'currentColor') }] : []),
  ];

  // ── When viewing a selected object, show object view full-screen ──
  if (selectedObject && objectType) {
    return (
      <div className={styles.container}>
        <div className={styles.topBar}>
          <button className={styles.backBtn} onClick={onBack}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
            Model
          </button>
          <span className={styles.breadcrumb} style={{ cursor: 'pointer' }} onClick={() => setSelectedObject(null)}>
            / {objectType.name}
          </span>
          <span className={styles.breadcrumb}>/ {selectedObject.name}</span>
        </div>
        <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <ObjectDetail
            darkMode={darkMode}
            objectId={selectedObject.id}
            objectName={selectedObject.name}
            typeId={objectType.id}
            typeName={objectType.name}
            typeIcon={objectType.icon || 'cube'}
            typeColor={objectType.color || '#2d72d2'}
            showCreateLinkButton
            userId={userId}
          />
        </div>
      </div>
    );
  }

  // ── Main layout: sidebar + content ──
  return (
    <div className={styles.container}>
      <div className={styles.otLayout}>
        {/* ── Sidebar ── */}
        <div className={styles.otSidebar}>
          {/* Back navigation */}
          <div className={styles.otBackRow}>
            <button className={styles.otBackBtn} onClick={onBack}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
              Object types
            </button>
          </div>

          {/* Object type identity */}
          <div className={styles.otSidebarHeader}>
            <div className={styles.otSidebarIcon} style={{ background: resolveColor(objectType.color) + '14' }}>
              {renderIconByName(objectType.icon || 'cube', 20, objectType.color)}
            </div>
            <div className={styles.otSidebarInfo}>
              <div className={styles.otSidebarName}>{objectType.name}</div>
              <div className={styles.otSidebarMeta}>{objectCount} object{objectCount !== 1 ? 's' : ''}</div>
            </div>
            {hasSchemaWarnings && (
              <span
                className={`${styles.otSchemaWarnIcon} ${warnTone === 'advisory' ? styles.otSchemaWarnIconAdvisory : ''}`}
                onMouseEnter={e => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setSchemaTooltip({ top: r.bottom + 6, left: r.left + r.width / 2 });
                }}
                onMouseLeave={() => setSchemaTooltip(null)}
              >
                {renderIconByName('error', 14, WARN_COLOR)}
              </span>
            )}
          </div>

          {/* Navigation */}
          <nav className={styles.otSidebarNav}>
            {navItems.map(item => (
              <button
                key={item.id}
                className={`${styles.otNavItem} ${activeTab === item.id ? styles.otNavItemActive : ''}`}
                onClick={() => { setActiveTab(item.id); setPropSidebarOpen(false); }}
              >
                <span className={styles.otNavIcon}>{item.icon}</span>
                {item.label}
                {item.count !== undefined && (
                  <span className={styles.otNavBadge}>{item.count}</span>
                )}
              </button>
            ))}
          </nav>

        </div>

        {/* ── Content ── */}
        <div
          className={`${styles.otContent} ${propSidebarOpen ? styles.otContentSidebarOpen : ''}`}
          style={activeTab === 'objects' ? { display: 'flex', flexDirection: 'column' } : undefined}
        >
          {activeTab === 'objects' ? (
            // Objects fills the content area as a real flex child so the
            // virtualized table inherits a definite height from the flex chain
            // (container → otLayout → otContent → here). Robust across remounts
            // — no viewport-calc hack that collapses when re-entering the tab.
            <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '20px 24px' }}>
              <ObjectsList
                objectTypeId={objectTypeId}
                objectTypeName={objectType.name}
                objectTypePluralName={objectType.plural_name}
                objectTypeColor={objectType.color}
                objectTypeIcon={objectType.icon}
                properties={properties}
                userId={userId}
                onCountChange={setObjectCount}
                onExtractComplete={refreshObjectCount}
                onSelectObject={(obj: { id: string; name: string }) => selectObject(obj)}
              />
            </div>
          ) : (
          <div className={styles.otContentInner}>
            {/* Schema warnings */}
            {hasSchemaWarnings && (
              <div
                style={{
                  display: 'flex', alignItems: 'center', gap: 12,
                  padding: '12px 14px 12px 16px', marginBottom: 16,
                  borderRadius: 8,
                  border: `1px solid ${WARN_COLOR}29`,
                  borderLeft: `3px solid ${WARN_COLOR}`,
                  background: `${WARN_COLOR}0d`,
                }}
              >
                <span style={{
                  display: 'inline-flex', flexShrink: 0, alignItems: 'center', justifyContent: 'center',
                  width: 28, height: 28, borderRadius: '50%', background: `${WARN_COLOR}1a`,
                }}>
                  {renderIconByName('error', 16, WARN_COLOR)}
                </span>
                <span style={{ flex: 1, fontSize: 13, lineHeight: 1.45, color: 'var(--ws-text, #1c2127)' }}>
                  {missingPK && missingTitle
                    ? 'This object type has no primary key or title configured. All properties must be mapped to a column of a correct type before it can be indexed.'
                    : missingPK
                    ? 'No primary key configured. A primary key is required to uniquely identify objects across backing datasets.'
                    : missingTitle
                    ? 'No title property configured. A title property defines the display name for each object.'
                    : deprecatedCount === 1
                    ? '1 property has a deprecated source binding. The object type still indexes, but the underlying column changed — review and re-bind from the Properties tab.'
                    : `${deprecatedCount} properties have deprecated source bindings. The object type still indexes, but the underlying columns changed — review and re-bind from the Properties tab.`}
                </span>
                <button
                  onClick={() => setActiveTab('properties')}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0,
                    padding: '6px 12px', borderRadius: 6,
                    border: `1px solid ${WARN_COLOR}33`, background: 'transparent',
                    color: WARN_COLOR, fontSize: 12.5, fontWeight: 500,
                    cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
                    transition: 'background 120ms ease',
                  }}
                  onMouseEnter={e => { e.currentTarget.style.background = `${WARN_COLOR}14`; }}
                  onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                >
                  Go to properties
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12h14M13 5l7 7-7 7" />
                  </svg>
                </button>
              </div>
            )}
            {activeTab === 'overview' && (
              <>
                <ObjectTypeOverview
                  objectType={objectType}
                  properties={properties}
                  linkTypes={linkTypes}
                  objectCount={objectCount}
                  userId={userId}
                  onDeleted={onBack}
                  onFieldChanged={handleFieldChanged}
                />

                {hasGeoProperties && (
                  <div style={{ marginTop: 20, position: 'relative', height: 420 }}>
                    <ObjectTypeMapView
                      objectTypeId={objectTypeId}
                      objectTypeName={objectType.name}
                      objectTypeColor={objectType.color}
                      objectTypeIcon={objectType.icon}
                      userId={userId}
                      onSelectObject={(obj) => selectObject(obj)}
                    />
                  </div>
                )}

                <div style={{ marginTop: 24, display: 'flex', flexDirection: 'column', gap: 20 }}>
                  <LinkTypesPanel objectType={objectType} linkTypes={linkTypes} userId={userId} onCreated={loadData} onNavigateToObjectType={onNavigateToObjectType} onNavigateToLinkType={onNavigateToLinkType} />
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, alignItems: 'stretch' }}>
                    <ObjectTypeProperties properties={properties} objectType={objectType} userId={userId} onPropertiesChanged={loadData} onSidebarToggle={setPropSidebarOpen} compact onSelectProperty={handleSelectProperty} />
                    <ObjectTypeActionTypes objectTypeId={objectType.id} objectTypeName={objectType.name} />
                  </div>
                  <ObjectTypeDatasources objectType={objectType} properties={properties} userId={userId} onDatasetLinked={refreshObjectCount} />
                </div>
              </>
            )}

            {activeTab === 'properties' && (
              <ObjectTypeProperties
                properties={properties}
                objectType={objectType}
                userId={userId}
                onPropertiesChanged={loadData}
                onSidebarToggle={setPropSidebarOpen}
                focusedPropertyId={focusedPropertyId}
                openSidebarOnFocus={focusOpensSidebar}
                backingDatasets={backingDatasets}
              />
            )}

            {activeTab === 'datasources' && (
              <ObjectTypeDatasources objectType={objectType} properties={properties} userId={userId} onDatasetLinked={refreshObjectCount} />
            )}

            {activeTab === 'map' && (
              <div style={{ height: 700, position: 'relative' }}>
                <ObjectTypeMapView
                  objectTypeId={objectTypeId}
                  objectTypeName={objectType.name}
                  objectTypeColor={objectType.color}
                  objectTypeIcon={objectType.icon}
                  userId={userId}
                  onSelectObject={(obj) => selectObject(obj)}
                />
              </div>
            )}

          </div>
          )}
        </div>
      </div>

      {/* Schema warning tooltip (portal) */}
      {schemaTooltip && hasSchemaWarnings && createPortal(
        <div
          className={`${styles.otSchemaTooltip} ${warnTone === 'advisory' ? styles.otSchemaTooltipAdvisory : ''}`}
          style={{ top: schemaTooltip.top, left: schemaTooltip.left }}
        >
          <div className={`${styles.otSchemaTooltipArrow} ${warnTone === 'advisory' ? styles.otSchemaTooltipArrowAdvisory : ''}`} />
          {missingPK && <div>No primary key configured</div>}
          {missingTitle && <div>No title property configured</div>}
          {deprecatedCount > 0 && (
            <div>
              {deprecatedCount === 1
                ? '1 deprecated property binding'
                : `${deprecatedCount} deprecated property bindings`}
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
