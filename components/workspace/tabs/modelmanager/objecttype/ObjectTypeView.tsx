// components/workspace/tabs/modelmanager/objecttype/ObjectTypeView.tsx
'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import styles from './objecttype.module.css';
import ObjectTypeOverview from './ObjectTypeOverview';
import ObjectTypeProperties from './ObjectTypeProperties';
import ObjectTypeDatasources from './ObjectTypeDatasources';
import LinkTypesPanel from './LinkTypesPanel';
import ObjectsList from './ObjectsList';
import ObjectTypeMapView from '../objects/ObjectTypeMapView';
import ObjectView from '../objects/ObjectView';
import TwinSyncConfig from './TwinSyncConfig';

import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { renderIconByName } from './IconColorPicker';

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
  onNavigateToObjectType?: (objectTypeId: string) => void;
  onNavigateToLinkType?: (linkType: any) => void;
}

type TabId = 'overview' | 'objects' | 'properties' | 'datasources' | 'map' | 'twin';

// ═══════════════════════════════════════════════════
// NET STATUS TYPES
// ═══════════════════════════════════════════════════

type NetStatus = 'none' | 'pulling' | 'ready' | 'error' | 'stale';

// ═══════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════

export default function ObjectTypeView({ objectTypeId, userId, onBack, initialObjectId, initialObjectName, onNavigateToObjectType, onNavigateToLinkType }: ObjectTypeViewProps) {
  const { trackRecent } = useWorkspace();
  const [objectType, setObjectType] = useState<ObjectTypeData | null>(null);
  const [properties, setProperties] = useState<PropertyData[]>([]);
  const [linkTypes, setLinkTypes] = useState<LinkTypeData[]>([]);
  const [objectCount, setObjectCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [propSidebarOpen, setPropSidebarOpen] = useState(false);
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

  // ── Net pull state ──
  const [netStatus, setNetStatus] = useState<NetStatus>('none');
  const [netPulling, setNetPulling] = useState(false);
  const [netGeneration, setNetGeneration] = useState(0);

  const hasGeoProperties = useMemo(() => {
    if (properties.length === 0) return false;
    const geoPatterns = ['geo_latitude', 'geo_longitude', 'latitude', 'longitude', 'lat', 'lng', 'lon', 'coordinates', 'coords', 'location'];
    return properties.some(p =>
      geoPatterns.some(pat => (p.column_name || '').toLowerCase().includes(pat))
    );
  }, [properties]);

  // ── Schema warnings ──
  const missingPK = !objectType?.primary_key_column;
  const missingTitle = !objectType?.title_column;
  const hasSchemaWarnings = missingPK || missingTitle;

  // ── Check net status for this object type ──
  const checkNetStatus = useCallback(async () => {
    try {
      const res = await fetch(`/api/model/net/status?objectTypeId=${objectTypeId}&userId=${userId}`);
      if (res.ok) {
        const data = await res.json();
        if (data.exists) {
          setNetStatus(data.status as NetStatus);
          setNetGeneration(data.generation || 0);
          if (data.status === 'analyzing') {
            setNetStatus('pulling');
            setTimeout(checkNetStatus, 3000);
          }
        } else {
          setNetStatus('none');
        }
      }
    } catch {
      // silent — net status is non-critical
    }
  }, [objectTypeId, userId]);

  // ── Pull to Net ──
  const handlePullToNet = useCallback(async () => {
    setNetPulling(true);
    setNetStatus('pulling');
    try {
      const res = await fetch('/api/model/net/pull', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ objectTypeId, userId }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to pull');
      }
      const pollInterval = setInterval(async () => {
        try {
          const statusRes = await fetch(`/api/model/net/status?objectTypeId=${objectTypeId}&userId=${userId}`);
          if (statusRes.ok) {
            const statusData = await statusRes.json();
            if (statusData.status === 'ready') {
              setNetStatus('ready');
              setNetGeneration(statusData.generation || 0);
              setNetPulling(false);
              clearInterval(pollInterval);
            } else if (statusData.status === 'error') {
              setNetStatus('error');
              setNetPulling(false);
              clearInterval(pollInterval);
            }
          }
        } catch {
          // keep polling
        }
      }, 3000);
      setTimeout(() => {
        clearInterval(pollInterval);
        setNetPulling(false);
      }, 120_000);
    } catch (err: any) {
      console.error('[ObjectTypeView] Pull to net error:', err);
      setNetStatus('error');
      setNetPulling(false);
    }
  }, [objectTypeId, userId]);

  const loadData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const [otRes, objRes] = await Promise.all([
        fetch(`/api/model?objectTypeId=${objectTypeId}&userId=${userId}`),
        fetch(`/api/model/objects?objectTypeId=${objectTypeId}&userId=${userId}&limit=1`),
      ]);
      if (!otRes.ok) throw new Error('Failed to load object type');
      const otData = await otRes.json();
      setObjectType(otData.objectType || otData);
      setProperties(otData.properties || []);
      const rawLinks = otData.links || otData.linkTypes || [];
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
  useEffect(() => { checkNetStatus(); }, [checkNetStatus]);

  const refreshObjectCount = useCallback(async () => {
    try {
      const res = await fetch(`/api/model/objects?objectTypeId=${objectTypeId}&userId=${userId}&limit=1`);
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

  // ── Net button rendering ──
  const renderNetButton = () => {
    if (netPulling || netStatus === 'pulling') {
      return (
        <button className={styles.netBtn} disabled style={{ opacity: 0.7 }}>
          <svg className={styles.netSpinner} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
          </svg>
          Pulling…
        </button>
      );
    }

    if (netStatus === 'ready') {
      return (
        <button className={`${styles.netBtn} ${styles.netBtnReady}`} onClick={handlePullToNet} title="Re-pull to update net">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
            <polyline points="22 4 12 14.01 9 11.01" />
          </svg>
          Synced
          {netGeneration > 0 && <span className={styles.netGen}>v{netGeneration}</span>}
        </button>
      );
    }

    if (netStatus === 'stale') {
      return (
        <button className={`${styles.netBtn} ${styles.netBtnStale}`} onClick={handlePullToNet} title="Net is stale — click to refresh">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
          Update net
        </button>
      );
    }

    if (netStatus === 'error') {
      return (
        <button className={`${styles.netBtn} ${styles.netBtnError}`} onClick={handlePullToNet} title="Pull failed — click to retry">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="10" />
            <line x1="15" y1="9" x2="9" y2="15" />
            <line x1="9" y1="9" x2="15" y2="15" />
          </svg>
          Retry pull
        </button>
      );
    }

    return (
      <button className={styles.netBtn} onClick={handlePullToNet}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
        Pull to Twin
      </button>
    );
  };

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
    { id: 'overview', label: 'Overview', icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg> },
    { id: 'properties', label: 'Properties', count: properties.length, icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M9 3v18" /></svg> },
    { id: 'datasources', label: 'Datasources', icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" /><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" /></svg> },
    { id: 'objects', label: 'Objects', count: objectCount, icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 00-3-3.87" /><path d="M16 3.13a4 4 0 010 7.75" /></svg> },
    ...(hasGeoProperties ? [{ id: 'map' as TabId, label: 'Map', icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="10" r="3" /><path d="M12 2a8 8 0 018 8c0 5.4-8 12-8 12S4 15.4 4 10a8 8 0 018-8z" /></svg> }] : []),
    { id: 'twin' as TabId, label: 'Twin', icon: renderIconByName('graph', 16, 'currentColor') },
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
        <div style={{ flex: 1, overflow: 'hidden' }}>
          <ObjectView
            objectId={selectedObject.id}
            objectName={selectedObject.name}
            objectTypeName={objectType.name}
            objectTypeIcon={objectType.icon}
            objectTypeColor={objectType.color}
            objectTypeId={objectType.id}
            userId={userId}
            onBack={() => setSelectedObject(null)}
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
            {renderIconByName('cube', 20, '#E07B39')}
            <button className={styles.otBackBtn} onClick={onBack}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
              Model
            </button>
          </div>

          {/* Object type identity */}
          <div className={styles.otSidebarHeader}>
            <div className={styles.otSidebarIcon} style={{ background: objectType.color + '14' }}>
              {renderIconByName(objectType.icon || 'cube', 20, objectType.color)}
            </div>
            <div className={styles.otSidebarInfo}>
              <div className={styles.otSidebarName}>{objectType.name}</div>
              <div className={styles.otSidebarMeta}>{objectCount} object{objectCount !== 1 ? 's' : ''}</div>
            </div>
            {hasSchemaWarnings && (
              <span
                className={styles.otSchemaWarnIcon}
                onMouseEnter={e => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setSchemaTooltip({ top: r.bottom + 6, left: r.left + r.width / 2 });
                }}
                onMouseLeave={() => setSchemaTooltip(null)}
              >
                {renderIconByName('high-priority', 14, '#cf222e')}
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
        <div className={`${styles.otContent} ${propSidebarOpen ? styles.otContentSidebarOpen : ''}`}>
          <div className={styles.otContentInner}>
            {/* Schema warnings */}
            {hasSchemaWarnings && (
              <div className={styles.otSchemaBanner}>
                <div className={styles.otSchemaBannerIcon}>
                  {renderIconByName('high-priority', 16, '#cf222e')}
                </div>
                <div className={styles.otSchemaBannerBody}>
                  <span className={styles.otSchemaBannerText}>
                    {missingPK && missingTitle
                      ? 'This object type has no primary key or title configured. All properties must be mapped to a column of a correct type before the object type can be indexed.'
                      : missingPK
                      ? 'No primary key configured. A primary key is required to uniquely identify objects across backing datasets.'
                      : 'No title property configured. A title property defines the display name for each object.'
                    }
                  </span>
                </div>
                <button
                  className={styles.otSchemaBannerAction}
                  onClick={() => setActiveTab('properties')}
                >
                  Go to properties tab
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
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
                  onPullToNet={handlePullToNet}
                  onNavigateToTwin={() => setActiveTab('twin')}
                  netStatus={netPulling ? 'pulling' : netStatus}
                  netPulling={netPulling}
                />

                {objectCount > 0 && hasGeoProperties && (
                  <div style={{ marginTop: 20, height: 500, position: 'relative' }}>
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
                  <ObjectTypeProperties properties={properties} objectType={objectType} userId={userId} onPropertiesChanged={loadData} onSidebarToggle={setPropSidebarOpen} />
                  <ObjectTypeDatasources objectType={objectType} properties={properties} userId={userId} onDatasetLinked={refreshObjectCount} />
                </div>
              </>
            )}

            {activeTab === 'properties' && (
              <ObjectTypeProperties properties={properties} objectType={objectType} userId={userId} onPropertiesChanged={loadData} onSidebarToggle={setPropSidebarOpen} />
            )}

            {activeTab === 'datasources' && (
              <ObjectTypeDatasources objectType={objectType} properties={properties} userId={userId} onDatasetLinked={refreshObjectCount} />
            )}

            {activeTab === 'objects' && (
              <ObjectsList
                objectTypeId={objectTypeId}
                objectTypeName={objectType.name}
                objectTypeColor={objectType.color}
                properties={properties}
                userId={userId}
                onCountChange={setObjectCount}
                onExtractComplete={refreshObjectCount}
                onSelectObject={(obj: { id: string; name: string }) => selectObject(obj)}

              />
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

            {activeTab === 'twin' && (
              <TwinSyncConfig
                objectType={objectType}
                properties={properties}
                linkTypes={linkTypes}
                objectCount={objectCount}
                userId={userId}
                netStatus={netPulling ? 'pulling' : netStatus as any}
                netPulling={netPulling}
                onPullToNet={handlePullToNet}
                onFieldChanged={handleFieldChanged}
              />
            )}
          </div>
        </div>
      </div>

      {/* Schema warning tooltip (portal) */}
      {schemaTooltip && hasSchemaWarnings && createPortal(
        <div className={styles.otSchemaTooltip} style={{ top: schemaTooltip.top, left: schemaTooltip.left }}>
          <div className={styles.otSchemaTooltipArrow} />
          {missingPK && <div>No primary key configured</div>}
          {missingTitle && <div>No title property configured</div>}
        </div>,
        document.body
      )}
    </div>
  );
}