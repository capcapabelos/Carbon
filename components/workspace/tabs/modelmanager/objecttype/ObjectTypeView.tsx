// components/workspace/tabs/modelmanager/objecttype/ObjectTypeView.tsx
'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import styles from './objecttype.module.css';
import ObjectTypeOverview from './ObjectTypeOverview';
import ObjectTypeProperties from './ObjectTypeProperties';
import ObjectTypeDatasources from './ObjectTypeDatasources';
import ObjectsList from './ObjectsList';
import ObjectTypeMapView from '../objects/ObjectTypeMapView';
import ObjectView from '../objects/ObjectView';
import type { MaterializeData } from '@/components/workspace/tabs/modelmanager/objects/newobject/pending/MaterializePendingModal';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';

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
  data_type: string;
  raw_type?: string;
  role: string | null;
  enabled: boolean;
  searchable: boolean;
  sort_order: number;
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
  cardinality: string;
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
  materializeData?: MaterializeData | null;
  onMaterializeHandled?: () => void;
}

type TabId = 'overview' | 'objects' | 'map';

// ═══════════════════════════════════════════════════
// NET STATUS TYPES
// ═══════════════════════════════════════════════════

type NetStatus = 'none' | 'pulling' | 'ready' | 'error' | 'stale';

// ═══════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════

export default function ObjectTypeView({ objectTypeId, userId, onBack, initialObjectId, initialObjectName, materializeData, onMaterializeHandled }: ObjectTypeViewProps) {
  const { trackRecent } = useWorkspace();
  const [objectType, setObjectType] = useState<ObjectTypeData | null>(null);
  const [properties, setProperties] = useState<PropertyData[]>([]);
  const [linkTypes, setLinkTypes] = useState<LinkTypeData[]>([]);
  const [objectCount, setObjectCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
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

  useEffect(() => {
    if (materializeData?.pendingLinkId) {
      setActiveTab('objects');
    }
  }, [materializeData]);

  const hasGeoProperties = useMemo(() => {
    if (properties.length === 0) return false;
    const geoPatterns = ['geo_latitude', 'geo_longitude', 'latitude', 'longitude', 'lat', 'lng', 'lon', 'coordinates', 'coords', 'location'];
    return properties.some(p =>
      geoPatterns.some(pat => (p.column_name || '').toLowerCase().includes(pat))
    );
  }, [properties]);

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

  const loadData = useCallback(async () => {
    setLoading(true);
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

  useEffect(() => { loadData(); }, [loadData]);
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
      if (!res.ok) loadData(); // Revert on failure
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
          <button className={styles.retryBtn} onClick={loadData}>Retry</button>
          <button className={styles.retryBtn} onClick={onBack}>Go back</button>
        </div>
      </div>
    );
  }

  const tabs: { id: TabId; label: string; count?: number }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'objects', label: 'Objects', count: objectCount },
    ...(hasGeoProperties ? [{ id: 'map' as TabId, label: 'Map' }] : []),
  ];

  return (
    <div className={styles.container}>
      {selectedObject && objectType ? (
        <>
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
        </>
      ) : (
        <>
          <div className={styles.topBar}>
            <button className={styles.backBtn} onClick={onBack}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
              Model
            </button>
            <span className={styles.breadcrumb}>/ {objectType.name}</span>

            <div style={{ marginLeft: 'auto' }}>
              {renderNetButton()}
            </div>
          </div>

          <div className={styles.tabs}>
            {tabs.map(t => (
              <button
                key={t.id}
                className={`${styles.tab} ${activeTab === t.id ? styles.tabActive : ''}`}
                onClick={() => setActiveTab(t.id)}
              >
                {t.label}
                {t.count !== undefined && (
                  <span className={styles.tabBadge}>{t.count}</span>
                )}
              </button>
            ))}
          </div>

          <div className={styles.body}>
            <div className={styles.bodyInner}>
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
                    <ObjectTypeProperties properties={properties} />
                    <ObjectTypeDatasources objectType={objectType} userId={userId} onFieldChanged={handleFieldChanged} />
                  </div>
                </>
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
                  materializeData={materializeData}
                  onMaterializeHandled={onMaterializeHandled}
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
            </div>
          </div>
        </>
      )}
    </div>
  );
}