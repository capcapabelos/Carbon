// components/sources/explore/SyncPanel.tsx
// Right sidebar panel — shows selected resources and "Create sync" CTA
// Palantir Foundry style: empty state with big ⊕, or resource list + create button

'use client';

import React from 'react';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import type { SourceResource } from './ExploreSource';

interface SyncPanelProps {
  selectedResources: SourceResource[];
  outputFolder: string | null;
  onRemoveResource: (resourceId: string) => void;
  onCreateSync: () => void;
  isSyncing: boolean;
}

export default function SyncPanel({
  selectedResources,
  outputFolder,
  onRemoveResource,
  onCreateSync,
  isSyncing,
}: SyncPanelProps) {
  const count = selectedResources.length;

  return (
    <div className={styles.expSyncPanel}>
      <h3 className={styles.expSyncPanelTitle}>Resources to sync into Foundry</h3>

      {count === 0 ? (
        /* ── Empty state ── */
        <div className={styles.expSyncEmpty}>
          <div className={styles.expSyncEmptyIcon}>
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="16" />
              <line x1="8" y1="12" x2="16" y2="12" />
            </svg>
          </div>
          <h4 className={styles.expSyncEmptyTitle}>Añade recursos para crear un Sync</h4>
          <p className={styles.expSyncEmptyDesc}>
            Un Sync sincroniza datos entre un sistema source externo y la plataforma.
            Añade recursos aquí para comenzar el proceso de creación del Sync.
          </p>
        </div>
      ) : (
        /* ── Resources selected ── */
        <div className={styles.expSyncContent}>
          <p className={styles.expSyncInstruction}>
            Para completar la sincronización de datos en la plataforma, crea un Sync.
          </p>

          <button
            className={styles.expSyncCreateBtn}
            onClick={onCreateSync}
            disabled={isSyncing}
          >
            {isSyncing
              ? 'Sincronizando…'
              : `Crear sync para ${count} dataset${count !== 1 ? 's' : ''}`
            }
          </button>

          <div className={styles.expSyncToggleRow}>
            <div className={styles.expSyncToggle}>
              <div className={`${styles.expSyncToggleTrack} ${styles.expSyncToggleOn}`}>
                <div className={styles.expSyncToggleThumb} />
              </div>
            </div>
            <span className={styles.expSyncToggleLabel}>Run syncs after creating</span>
          </div>

          {outputFolder && (
            <p className={styles.expSyncFolderNote}>
              Los nuevos syncs se colocarán en <strong>{outputFolder}</strong>
            </p>
          )}

          <div className={styles.expSyncDivider} />

          {/* Resource list */}
          <div className={styles.expSyncList}>
            {selectedResources.map(resource => (
              <div key={resource.id} className={styles.expSyncItem}>
                <div className={styles.expSyncItemIcon}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="2" y="3" width="20" height="18" rx="2" />
                  </svg>
                </div>
                <div className={styles.expSyncItemInfo}>
                  <span className={styles.expSyncItemName}>{resource.name}</span>
                  <span className={styles.expSyncItemPath}>{resource.path}</span>
                </div>
                <button
                  className={styles.expSyncItemEdit}
                  title="Editar"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                  </svg>
                </button>
                <button
                  className={styles.expSyncItemRemove}
                  onClick={() => onRemoveResource(resource.id)}
                  title="Eliminar"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="15" y1="9" x2="9" y2="15" />
                    <line x1="9" y1="9" x2="15" y2="15" />
                  </svg>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}