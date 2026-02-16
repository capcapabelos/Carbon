// components/sources/explore/EditSyncsTab.tsx
// Edit Syncs tab — v2.0
// Palantir Foundry style with sticky footer + green Configure → button
//
// CHANGES from v1:
// - Added sticky footer bar with "Configure N sync(s)" + green Configure → button
// - onConfigure callback → navigates to SyncConfigView
// - Visual polish: scrollbar, hover states, spacing
// - Footer label matches sync count

'use client';

import React, { useState } from 'react';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import syncStyles from './syncs/syncs.module.css';

export interface SyncItem {
  id: string;
  name: string;
  path: string;
  status: 'succeeded' | 'running' | 'failed' | 'pending';
}

interface EditSyncsTabProps {
  syncs: SyncItem[];
  onConfigure?: (selectedSyncs: SyncItem[]) => void;
}

export default function EditSyncsTab({ syncs, onConfigure }: EditSyncsTabProps) {
  const [selectedSync, setSelectedSync] = useState<string | null>(
    syncs.length > 0 ? syncs[0].id : null
  );
  const selected = syncs.find(s => s.id === selectedSync);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div className={styles.editSyncsLayout} style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
        {/* ── Left sidebar ── */}
        <aside className={styles.editSyncsSidebar}>
          <button className={styles.editSyncsOverviewBtn}>
            Overview
            <span>›</span>
          </button>

          <div className={styles.editSyncsList}>
            <div className={styles.editSyncsListHeader}>
              <span>Syncs ({syncs.length})</span>
            </div>
            {syncs.map(sync => (
              <button
                key={sync.id}
                className={`${styles.editSyncsItem} ${sync.id === selectedSync ? styles.editSyncsItemActive : ''}`}
                onClick={() => setSelectedSync(sync.id)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" opacity="0.5">
                  <rect x="2" y="3" width="20" height="18" rx="2" />
                </svg>
                <div className={styles.editSyncsItemInfo}>
                  <span className={styles.editSyncsItemName}>{sync.name}</span>
                  <span className={styles.editSyncsItemPath}>{sync.path}</span>
                </div>
                <span style={{ color: '#a7b6c2' }}>›</span>
              </button>
            ))}
            {syncs.length > 0 && (
              <span className={styles.editSyncsCount}>Showing all syncs</span>
            )}
          </div>
        </aside>

        {/* ── Right content ── */}
        <main className={styles.editSyncsMain} style={{ overflow: 'auto' }}>
          {syncs.length === 0 ? (
            <div className={styles.editSyncsEmpty}>
              <h3>No syncs configured</h3>
              <p>Explore the source to add resources and create syncs.</p>
            </div>
          ) : (
            <>
              <h3 className={styles.editSyncsTitle} style={{ padding: '20px 24px 0' }}>
                Configure {syncs.length} sync{syncs.length !== 1 ? 's' : ''}
              </h3>

              {/* Hero card with dataset badge */}
              <div className={styles.wizCard} style={{ margin: '16px 24px' }}>
                <div className={styles.editSyncsHero}>
                  {selected && (
                    <span className={styles.editSyncsBadge}>{selected.name}</span>
                  )}
                  <div className={styles.editSyncsHeroIcon}>
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#5c7080" strokeWidth="1">
                      <line x1="8" y1="6" x2="8" y2="18" />
                      <line x1="12" y1="4" x2="12" y2="20" />
                      <line x1="16" y1="8" x2="16" y2="16" />
                    </svg>
                  </div>
                  <h4>Edit the configuration of {syncs.length} sync{syncs.length !== 1 ? 's' : ''} on source</h4>
                  <p className={styles.editSyncsHeroDesc}>
                    We recommend configuring this sync so it runs on a regular schedule moving forward.
                  </p>
                </div>
              </div>

              {/* Steps card */}
              <div className={styles.wizCard} style={{ margin: '0 24px 24px' }}>
                <h4 className={styles.wizCardHeading}>To configure a sync</h4>
                <div className={styles.editSyncsSteps}>
                  <div className={styles.editSyncsStepItem}>
                    <span className={styles.editSyncsStepIcon}>
                      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="#5c7080" strokeWidth="1.5">
                        <path d="M4 5h12M4 10h8M4 15h10" />
                        <circle cx="15" cy="12" r="3" />
                      </svg>
                    </span>
                    <div>
                      <strong>Select a sync from the left</strong>
                      <p>Configure the dataset if it should be imported regularly.</p>
                    </div>
                  </div>
                  <div className={styles.editSyncsStepItem}>
                    <span className={styles.editSyncsStepIcon}>
                      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="#5c7080" strokeWidth="1.5">
                        <circle cx="10" cy="10" r="8" />
                        <path d="M10 5v5l3 2" />
                      </svg>
                    </span>
                    <div>
                      <strong>Add a schedule</strong>
                      <p>Choose how often you want to import that dataset, based on your desired data freshness for your workflows.</p>
                    </div>
                  </div>
                  <div className={styles.editSyncsStepItem}>
                    <span className={styles.editSyncsStepIcon}>
                      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="#5c7080" strokeWidth="1.5">
                        <rect x="3" y="3" width="14" height="14" rx="2" />
                        <path d="M3 8h14M8 3v14" />
                      </svg>
                    </span>
                    <div>
                      <strong>Add a transaction type</strong>
                      <p>Transaction types define how the platform adds new, updated data to your existing dataset.</p>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </main>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          STICKY FOOTER BAR — "Configure N syncs" + green Configure → button
          ══════════════════════════════════════════════════════════════════════ */}
      {syncs.length > 0 && (
        <div className={syncStyles.esFooter}>
          <span className={syncStyles.esFooterLabel}>
            Configure {syncs.length} sync{syncs.length !== 1 ? 's' : ''}
          </span>
          <button
            className={syncStyles.esConfigureBtn}
            onClick={() => onConfigure?.(syncs)}
          >
            Configure
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M3 8h10M9 4l4 4-4 4" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}