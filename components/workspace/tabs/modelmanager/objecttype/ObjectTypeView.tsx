// components/workspace/tabs/modelmanager/objecttype/ObjectTypeView.tsx
'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import styles from './objecttype.module.css';
import ObjectTypeOverview from './ObjectTypeOverview';
import ObjectTypeProperties from './ObjectTypeProperties';
import ObjectTypeActions from './ObjectTypeActions';
import ObjectTypeDatasources from './ObjectTypeDatasources';
import ObjectsList from './ObjectsList';
import ObjectTypeMapView from '../objects/ObjectTypeMapView';
import ObjectView from '../objects/ObjectView';
import type { MaterializeData } from '@/components/workspace/tabs/modelmanager/objects/newobject/pending/MaterializePendingModal';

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

export interface ActionData {
  id: string;
  action_type: string;
  enabled: boolean;
  permissions?: Record<string, any>;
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
  /** If set, immediately navigate to this object on mount */
  initialObjectId?: string;
  initialObjectName?: string;
  /** When navigating from GraphEditor "Materialize as object" via deepState */
  materializeData?: MaterializeData | null;
  onMaterializeHandled?: () => void;
}

type TabId = 'overview' | 'objects' | 'map';

// ═══════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════

export default function ObjectTypeView({ objectTypeId, userId, onBack, initialObjectId, initialObjectName, materializeData, onMaterializeHandled }: ObjectTypeViewProps) {
  // ── State ──
  const [objectType, setObjectType] = useState<ObjectTypeData | null>(null);
  const [properties, setProperties] = useState<PropertyData[]>([]);
  const [actions, setActions] = useState<ActionData[]>([]);
  const [linkTypes, setLinkTypes] = useState<LinkTypeData[]>([]);
  const [objectCount, setObjectCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [selectedObject, setSelectedObject] = useState<{ id: string; name: string } | null>(
    initialObjectId && initialObjectName ? { id: initialObjectId, name: initialObjectName } : null
  );

  // ── Auto-switch to Objects tab when materializeData arrives ──
  useEffect(() => {
    if (materializeData?.pendingLinkId) {
      setActiveTab('objects');
    }
  }, [materializeData]);

  // ── Detect if this object type has geo properties (for dynamic map) ──
  const hasGeoProperties = useMemo(() => {
    if (properties.length === 0) return false;
    const geoPatterns = ['geo_latitude', 'geo_longitude', 'latitude', 'longitude', 'lat', 'lng', 'lon', 'coordinates', 'coords', 'location'];
    return properties.some(p =>
      geoPatterns.some(pat => (p.column_name || '').toLowerCase().includes(pat))
    );
  }, [properties]);

  // ── Fetch all data ──
  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      // Fetch object type + properties + actions + link types in parallel
      const [otRes, objRes] = await Promise.all([
        fetch(`/api/model?objectTypeId=${objectTypeId}&userId=${userId}`),
        fetch(`/api/model/objects?objectTypeId=${objectTypeId}&userId=${userId}&limit=1`),
      ]);

      if (!otRes.ok) throw new Error('Failed to load object type');

      const otData = await otRes.json();

      // The model API returns: { objectType, properties, actions, links }
      setObjectType(otData.objectType || otData);
      setProperties(otData.properties || []);
      setActions(otData.actions || []);

      // Map links → LinkTypeData (API returns nested source_type/target_type objects)
      const rawLinks = otData.links || otData.linkTypes || [];
      setLinkTypes(rawLinks.map((l: any) => ({
        ...l,
        source_type_name: l.source_type?.name || l.source_type_name || '',
        target_type_name: l.target_type?.name || l.target_type_name || '',
      })));

      // Object count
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

  useEffect(() => {
    loadData();
  }, [loadData]);

  // ── Refresh object count (called after extraction) ──
  const refreshObjectCount = useCallback(async () => {
    try {
      const res = await fetch(`/api/model/objects?objectTypeId=${objectTypeId}&userId=${userId}&limit=1`);
      if (res.ok) {
        const data = await res.json();
        setObjectCount(data.total || 0);
      }
    } catch {}
  }, [objectTypeId, userId]);

  // ── Loading ──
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

  // ── Error ──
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

  // ── Tabs ──
  const tabs: { id: TabId; label: string; count?: number }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'objects', label: 'Objects', count: objectCount },
    ...(hasGeoProperties ? [{ id: 'map' as TabId, label: 'Map' }] : []),
  ];

  return (
    <div className={styles.container}>
      {/* ── If an object is selected, show ObjectView ── */}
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
              objectTypeColor={objectType.color}
              objectTypeId={objectType.id}
              userId={userId}
              onBack={() => setSelectedObject(null)}
            />
          </div>
        </>
      ) : (
        <>
      {/* Top bar */}
      <div className={styles.topBar}>
        <button className={styles.backBtn} onClick={onBack}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          Model
        </button>
        <span className={styles.breadcrumb}>/ {objectType.name}</span>
      </div>

      {/* Tabs */}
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

      {/* Body */}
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
              />

              {/* Dynamic map — appears if object type has geo properties */}
              {objectCount > 0 && hasGeoProperties && (
                <div style={{ marginTop: 20, height: 500, position: 'relative' }}>
                  <ObjectTypeMapView
                    objectTypeId={objectTypeId}
                    objectTypeName={objectType.name}
                    objectTypeColor={objectType.color}
                    userId={userId}
                    onSelectObject={(obj) => setSelectedObject(obj)}
                  />
                </div>
              )}

              <div style={{ marginTop: 24, display: 'flex', flexDirection: 'column', gap: 20 }}>
                <ObjectTypeProperties properties={properties} />

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
                  <ObjectTypeActions actions={actions} />
                  <ObjectTypeDatasources
                    objectType={objectType}
                    userId={userId}
                  />
                </div>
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
              onSelectObject={(obj: { id: string; name: string }) => setSelectedObject(obj)}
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
                userId={userId}
                onSelectObject={(obj) => setSelectedObject(obj)}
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