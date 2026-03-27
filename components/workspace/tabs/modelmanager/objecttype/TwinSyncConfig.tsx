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

type NetStatus = 'none' | 'pulling' | 'ready' | 'error' | 'stale';

export interface TwinSyncConfigData {
  /** Property IDs excluded from sync (whitelist = all minus excluded) */
  excludedPropertyIds: string[];
  /** Link Type IDs excluded from sync */
  excludedLinkTypeIds: string[];
}

interface TwinSyncConfigProps {
  objectType: ObjectTypeData & { twin_sync_config?: TwinSyncConfigData | null };
  properties: PropertyData[];
  linkTypes: LinkTypeData[];
  objectCount: number;
  userId: string;
  netStatus: NetStatus;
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
      <input
        type="checkbox"
        className={styles.toggleInput}
        checked={checked}
        onChange={e => onChange(e.target.checked)}
      />
      <span className={styles.toggleTrack} />
      <span className={styles.toggleKnob} />
    </label>
  );
}

// ═══════════════════════════════════════════════════

// ═══════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════

export default function TwinSyncConfig({
  objectType, properties, linkTypes, objectCount,
  userId, netStatus, netPulling, onPullToNet, onFieldChanged,
}: TwinSyncConfigProps) {

  // ── Filter link types: only those associated with this ObjectType ──
  const relevantLinks = useMemo(() =>
    linkTypes.filter(l => l.source_type_id === objectType.id || l.target_type_id === objectType.id),
    [linkTypes, objectType.id],
  );

  // ── Initialize from saved config or defaults ──
  const saved = objectType.twin_sync_config;

  const [propEnabled, setPropEnabled] = useState<Record<string, boolean>>(() => {
    const excluded = new Set(saved?.excludedPropertyIds || []);
    const map: Record<string, boolean> = {};
    for (const p of properties) {
      map[p.id] = !excluded.has(p.id) && p.enabled !== false;
    }
    return map;
  });

  const [linkEnabled, setLinkEnabled] = useState<Record<string, boolean>>(() => {
    const excluded = new Set(saved?.excludedLinkTypeIds || []);
    const map: Record<string, boolean> = {};
    for (const l of relevantLinks) {
      map[l.id] = !excluded.has(l.id);
    }
    return map;
  });

  // ── Persist config on change (debounced) ──
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const persistConfig = useCallback(() => {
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

  const toggleProp = useCallback((id: string, val: boolean) => {
    setPropEnabled(prev => {
      const next = { ...prev, [id]: val };
      // Schedule persist after state update
      setTimeout(() => debouncedPersist(), 0);
      return next;
    });
  }, [debouncedPersist]);

  const toggleLink = useCallback((id: string, val: boolean) => {
    setLinkEnabled(prev => {
      const next = { ...prev, [id]: val };
      setTimeout(() => debouncedPersist(), 0);
      return next;
    });
  }, [debouncedPersist]);

  // ── Counts ──
  const selectedProps = useMemo(() => properties.filter(p => propEnabled[p.id]).length, [properties, propEnabled]);
  const selectedLinks = useMemo(() => relevantLinks.filter(l => linkEnabled[l.id]).length, [relevantLinks, linkEnabled]);

  // ── Status helpers ──
  const isSynced = netStatus === 'ready' || netStatus === 'stale';
  const isPulling = netPulling || netStatus === 'pulling';

  const statusLabel = isPulling ? 'Syncing…'
    : netStatus === 'ready' ? 'Synced to Twin'
    : netStatus === 'stale' ? 'Stale — needs re-sync'
    : netStatus === 'error' ? 'Sync failed'
    : 'Not synced';

  const statusClass = isPulling ? styles.statusPulling
    : netStatus === 'ready' ? styles.statusSynced
    : netStatus === 'error' ? styles.statusError
    : styles.statusNone;

  const estimatedEdges = objectCount > 0 && selectedLinks > 0
    ? Math.min(objectCount * selectedLinks * 2, objectCount * 10)
    : 0;

  return (
    <div className={styles.container}>
      {/* ── Header ── */}
      <div className={styles.header}>
        <div className={styles.headerIcon}>
          {renderIconByName('graph', 20, '#2d72d2')}
        </div>
        <div className={styles.headerInfo}>
          <div className={styles.headerTitle}>Twin Sync Configuration</div>
          <div className={styles.headerMeta}>
            <span className={`${styles.statusDot} ${statusClass}`} />
            {statusLabel}
          </div>
        </div>
        <button
          className={`${styles.syncBtn} ${isSynced && !isPulling ? styles.syncBtnSynced : ''}`}
          disabled={isPulling}
          onClick={onPullToNet}
        >
          {isPulling ? (
            <>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ animation: 'spin 1s linear infinite' }}>
                <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
              </svg>
              Syncing…
            </>
          ) : isSynced ? (
            <>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <polyline points="23 4 23 10 17 10" />
                <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
              </svg>
              Re-sync
            </>
          ) : (
            <>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              Sync to Twin
            </>
          )}
        </button>
      </div>

      {/* ── Properties section ── */}
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitle}>
            {renderIconByName('properties', 15, 'currentColor')}
            Properties
            <span className={styles.sectionCount}>{selectedProps} / {properties.length}</span>
          </div>
          <span className={styles.sectionDesc}>Select which properties to include in the Twin graph</span>
        </div>

        {properties.length === 0 ? (
          <div className={styles.list}>
            <div className={styles.emptyList}>No properties defined</div>
          </div>
        ) : (
          <div className={styles.list}>
            {properties.map(p => {
              const meta = getTypeMeta(p.data_type);
              return (
                <div key={p.id} className={styles.listItem}>
                  <div className={styles.listItemIcon}>
                    {renderIconByName(meta.icon, 14, meta.color)}
                  </div>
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

      {/* ── Link Types section ── */}
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitle}>
            {renderIconByName('new-link', 15, 'currentColor')}
            Link Types
            <span className={styles.sectionCount}>{selectedLinks} / {relevantLinks.length}</span>
          </div>
          <span className={styles.sectionDesc}>Relationships to sync between objects</span>
        </div>

        {relevantLinks.length === 0 ? (
          <div className={styles.list}>
            <div className={styles.emptyList}>No link types associated with this object type</div>
          </div>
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
                    <div className={styles.listItemName}>
                      {l.display_name || l.name}
                    </div>
                    <div className={styles.listItemMeta}>
                      <span className={styles.linkDirection}>
                        {isSource ? '→' : '←'} {otherName || 'Unknown'}
                      </span>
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
        </div>

        <div className={styles.summaryAction}>
          <span className={styles.summaryNote}>
            Estimated: ~{objectCount.toLocaleString()} nodes + ~{estimatedEdges.toLocaleString()} edges in Neo4j
          </span>
          <button
            className={styles.syncBtn}
            disabled={isPulling || (selectedProps === 0 && selectedLinks === 0)}
            onClick={onPullToNet}
          >
            {isPulling ? 'Syncing…' : isSynced ? 'Re-sync to Twin' : 'Pull to Twin'}
          </button>
        </div>
      </div>
    </div>
  );
}
