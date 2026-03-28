// components/workspace/tabs/modelmanager/objecttype/TwinSyncConfig.tsx
'use client';

import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import styles from './twinsync.module.css';
import type { ObjectTypeData, PropertyData, LinkTypeData } from './ObjectTypeView';
import { renderIconByName } from './IconColorPicker';
import { getTypeMeta } from '@/lib/types/base-types';

// ═══════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════

type TwinStatus = 'checking' | 'connected' | 'not_synced' | 'syncing' | 'error';

export interface TwinSyncConfigData {
  excludedPropertyIds: string[];
  excludedLinkTypeIds: string[];
}

interface TwinSyncConfigProps {
  objectType: ObjectTypeData & { twin_sync_config?: TwinSyncConfigData | null };
  properties: PropertyData[];
  linkTypes: LinkTypeData[];
  objectCount: number;
  userId: string;
  netStatus: string;
  netPulling: boolean;
  onPullToNet: () => void;
  onFieldChanged?: (updates: Record<string, any>) => void;
}

// ═══════════════════════════════════════════════════
// TOGGLE
// ═══════════════════════════════════════════════════

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={styles.toggle}>
      <input type="checkbox" className={styles.toggleInput} checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className={styles.toggleTrack} />
      <span className={styles.toggleKnob} />
    </label>
  );
}

// ═══════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════

export default function TwinSyncConfig({
  objectType, properties, linkTypes, objectCount,
  userId, netStatus, netPulling, onPullToNet, onFieldChanged,
}: TwinSyncConfigProps) {

  // ── Real twin status from Neo4j ──
  const [twinStatus, setTwinStatus] = useState<TwinStatus>('checking');
  const [twinMeta, setTwinMeta] = useState<{ objects: number; lastSync: string | null }>({ objects: 0, lastSync: null });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/model/twin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'cypher-query',
            query: `MATCH (ot:ObjectType {id: $otId, userId: $userId})
                    OPTIONAL MATCH (o:Object {objectTypeId: $otId, userId: $userId})
                    RETURN ot.name AS name, ot.lastSyncAt AS lastSync, count(o) AS objectCount`,
            params: { otId: objectType.id },
          }),
        });
        if (cancelled) return;
        if (!res.ok) { setTwinStatus('error'); return; }
        const data = await res.json();
        const records = data.records || data.rows || [];
        if (records.length > 0 && records[0].name) {
          setTwinStatus('connected');
          setTwinMeta({
            objects: parseInt(records[0].objectCount, 10) || 0,
            lastSync: records[0].lastSync || null,
          });
        } else {
          setTwinStatus('not_synced');
        }
      } catch {
        if (!cancelled) setTwinStatus('error');
      }
    })();
    return () => { cancelled = true; };
  }, [objectType.id, userId, netPulling]);

  // When pulling, override status
  const status: TwinStatus = netPulling ? 'syncing' : twinStatus;

  // ── Filter link types ──
  const relevantLinks = useMemo(() =>
    linkTypes.filter(l => l.source_type_id === objectType.id || l.target_type_id === objectType.id),
    [linkTypes, objectType.id],
  );

  // ── Config state ──
  const saved = objectType.twin_sync_config;

  const [propEnabled, setPropEnabled] = useState<Record<string, boolean>>(() => {
    const excluded = new Set(saved?.excludedPropertyIds || []);
    const map: Record<string, boolean> = {};
    for (const p of properties) { map[p.id] = !excluded.has(p.id) && p.enabled !== false; }
    return map;
  });

  const [linkEnabled, setLinkEnabled] = useState<Record<string, boolean>>(() => {
    const excluded = new Set(saved?.excludedLinkTypeIds || []);
    const map: Record<string, boolean> = {};
    for (const l of relevantLinks) { map[l.id] = !excluded.has(l.id); }
    return map;
  });

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const persistConfig = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const config: TwinSyncConfigData = {
      excludedPropertyIds: properties.filter(p => !propEnabled[p.id]).map(p => p.id),
      excludedLinkTypeIds: relevantLinks.filter(l => !linkEnabled[l.id]).map(l => l.id),
    };
    onFieldChanged?.({ twin_sync_config: config });
  }, [properties, propEnabled, relevantLinks, linkEnabled, onFieldChanged]);

  const debouncedPersist = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(persistConfig, 800);
  }, [persistConfig]);

  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);

  // Flush any pending config before sync to ensure consistency
  const handleSync = useCallback(() => {
    persistConfig(); // flush immediately
    onPullToNet();
  }, [persistConfig, onPullToNet]);

  const toggleProp = useCallback((id: string, val: boolean) => {
    setPropEnabled(prev => { const next = { ...prev, [id]: val }; setTimeout(() => debouncedPersist(), 0); return next; });
  }, [debouncedPersist]);

  const toggleLink = useCallback((id: string, val: boolean) => {
    setLinkEnabled(prev => { const next = { ...prev, [id]: val }; setTimeout(() => debouncedPersist(), 0); return next; });
  }, [debouncedPersist]);

  const selectedProps = useMemo(() => properties.filter(p => propEnabled[p.id]).length, [properties, propEnabled]);
  const selectedLinks = useMemo(() => relevantLinks.filter(l => linkEnabled[l.id]).length, [relevantLinks, linkEnabled]);

  // ── Status display ──
  const statusConfig = {
    checking:   { dot: styles.statusNone,    label: 'Checking connection...', icon: 'refresh' as const },
    connected:  { dot: styles.statusSynced,  label: `Connected — ${twinMeta.objects} objects in Twin`, icon: 'tick-circle' as const },
    not_synced: { dot: styles.statusNone,    label: 'Not synced to Twin yet', icon: 'circle' as const },
    syncing:    { dot: styles.statusPulling,  label: 'Syncing to Twin...', icon: 'refresh' as const },
    error:      { dot: styles.statusError,   label: 'Twin unavailable', icon: 'warning-sign' as const },
  };

  const sc = statusConfig[status];

  return (
    <div className={styles.container}>
      {/* ── Connection Status ── */}
      <div className={styles.header}>
        <div className={styles.headerIcon}>
          {renderIconByName('graph', 20, status === 'connected' ? '#2da44e' : status === 'error' ? '#cf222e' : '#2d72d2')}
        </div>
        <div className={styles.headerInfo}>
          <div className={styles.headerTitle}>Twin Sync</div>
          <div className={styles.headerMeta}>
            <span className={`${styles.statusDot} ${sc.dot}`} />
            {sc.label}
          </div>
          {status === 'connected' && twinMeta.lastSync && (
            <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 2 }}>
              Last sync: {new Date(twinMeta.lastSync).toLocaleString()}
            </div>
          )}
        </div>
        <button
          className={`${styles.syncBtn} ${status === 'connected' ? styles.syncBtnSynced : ''}`}
          disabled={status === 'syncing' || status === 'checking'}
          onClick={handleSync}
        >
          {status === 'syncing' ? (
            <>
              {renderIconByName('refresh', 14, 'currentColor')}
              Syncing...
            </>
          ) : status === 'connected' ? (
            <>
              {renderIconByName('refresh', 14, 'currentColor')}
              Re-sync
            </>
          ) : (
            <>
              {renderIconByName('cloud-upload', 14, 'currentColor')}
              Sync to Twin
            </>
          )}
        </button>
      </div>

      {/* ── Properties ── */}
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitle}>
            {renderIconByName('tags', 15, 'currentColor')}
            Properties
            <span className={styles.sectionCount}>{selectedProps} / {properties.length}</span>
          </div>
          <span className={styles.sectionDesc}>Select which properties to include in the Twin</span>
        </div>

        {properties.length === 0 ? (
          <div className={styles.list}><div className={styles.emptyList}>No properties defined</div></div>
        ) : (
          <div className={styles.list}>
            {properties.map(p => {
              const meta = getTypeMeta(p.data_type);
              return (
                <div key={p.id} className={styles.listItem}>
                  <div className={styles.listItemIcon}>{renderIconByName(meta.icon, 14, meta.color)}</div>
                  <div className={styles.listItemInfo}>
                    <div className={styles.listItemName}>
                      {p.display_name || p.column_name}
                      {p.role === 'primary' && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 600, color: '#b45309' }}>PK</span>}
                      {p.role === 'title' && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 600, color: '#0369a1' }}>TITLE</span>}
                    </div>
                    <div className={styles.listItemMeta}>
                      {p.column_name} · <span style={{ color: meta.color }}>{p.data_type}</span>
                    </div>
                  </div>
                  <Toggle checked={!!propEnabled[p.id]} onChange={v => toggleProp(p.id, v)} />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Link Types ── */}
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitle}>
            {renderIconByName('link', 15, 'currentColor')}
            Link Types
            <span className={styles.sectionCount}>{selectedLinks} / {relevantLinks.length}</span>
          </div>
          <span className={styles.sectionDesc}>Relationships to sync between objects</span>
        </div>

        {relevantLinks.length === 0 ? (
          <div className={styles.list}><div className={styles.emptyList}>No link types associated with this object type</div></div>
        ) : (
          <div className={styles.list}>
            {relevantLinks.map(l => {
              const isSource = l.source_type_id === objectType.id;
              const otherName = isSource ? l.target_type_name : l.source_type_name;
              const otherColor = isSource ? l.target_type_color : l.source_type_color;
              const otherIcon = isSource ? l.target_type_icon : l.source_type_icon;
              return (
                <div key={l.id} className={styles.listItem}>
                  <div className={styles.listItemIcon} style={{ background: (otherColor || '#2d72d2') + '14' }}>
                    {renderIconByName(otherIcon || 'cube', 14, otherColor || '#2d72d2')}
                  </div>
                  <div className={styles.listItemInfo}>
                    <div className={styles.listItemName}>{l.display_name || l.name}</div>
                    <div className={styles.listItemMeta}>
                      <span className={styles.linkDirection}>{isSource ? '→' : '←'} {otherName || 'Unknown'}</span>
                      {' '}
                      <span className={styles.linkCardinality}>{l.cardinality || 'n:n'}</span>
                    </div>
                  </div>
                  <Toggle checked={!!linkEnabled[l.id]} onChange={v => toggleLink(l.id, v)} />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Sync Summary ── */}
      <div className={styles.summary}>
        <div className={styles.summaryTitle}>Sync Summary</div>
        <div className={styles.summaryGrid}>
          <div className={styles.summaryCard}>
            <div className={styles.summaryValue}>{selectedProps}</div>
            <div className={styles.summaryLabel}>Properties</div>
          </div>
          <div className={styles.summaryCard}>
            <div className={styles.summaryValue}>{selectedLinks}</div>
            <div className={styles.summaryLabel}>Link Types</div>
          </div>
          <div className={styles.summaryCard}>
            <div className={styles.summaryValue}>
              {objectCount >= 1000 ? `${(objectCount / 1000).toFixed(1)}k` : objectCount}
            </div>
            <div className={styles.summaryLabel}>Objects</div>
          </div>
          {status === 'connected' && (
            <div className={styles.summaryCard}>
              <div className={styles.summaryValue} style={{ color: '#2da44e' }}>
                {twinMeta.objects >= 1000 ? `${(twinMeta.objects / 1000).toFixed(1)}k` : twinMeta.objects}
              </div>
              <div className={styles.summaryLabel}>In Twin</div>
            </div>
          )}
        </div>

        <div className={styles.summaryAction}>
          <span className={styles.summaryNote}>
            {status === 'connected'
              ? `${twinMeta.objects} of ${objectCount} objects synced to Twin`
              : `${objectCount.toLocaleString()} objects ready to sync`}
          </span>
          <button
            className={styles.syncBtn}
            disabled={status === 'syncing' || status === 'checking' || (selectedProps === 0 && selectedLinks === 0)}
            onClick={handleSync}
          >
            {status === 'syncing' ? 'Syncing...' : status === 'connected' ? 'Re-sync to Twin' : 'Sync to Twin'}
          </button>
        </div>
      </div>
    </div>
  );
}
