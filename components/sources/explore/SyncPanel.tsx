// components/sources/explore/SyncPanel.tsx
// Right sidebar panel — "Resources to sync into Node"
//
// v3.0:
// - Shows output folder path with ✏️ edit button
// - Edit opens ProjectLocationPicker modal to change folder
// - If no output folder → blocks sync, shows prompt to select one
// - Existing dataset detection (orange warning)
// - Disabled button when all datasets already exist

'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { ORPHAN_ORANGE } from '@/components/sources/OrphanIndicator';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { SourceResource } from './ExploreSource';

interface OrphanMatch {
  name: string;
  datasetId: string;
  fileId: string | null;
  oldFolderName: string | null;
  oldProjectName: string | null;
}

interface SyncPanelProps {
  selectedResources: SourceResource[];
  outputFolder: string | null;
  outputFolderInfo?: { projectId: string; folderId: string; folderPath: string } | null;
  onOutputFolderChange?: (folder: { projectId: string; folderId: string; folderPath: string }) => void;
  onRemoveResource: (resourceId: string) => void;
  onCreateSync: () => void;
  isSyncing: boolean;
  existingDatasets?: Set<string>;
  userId?: string;
  /**
   * Canonical service id from the integration registry (e.g. 'postgresql',
   * 'mysql', 'azure'). Required for the rebirth detection — when set, the
   * panel queries /api/datasets?scope=orphan_match to find datasets that
   * were orphaned by a previous source of the same service and would be
   * REFRESHED in place rather than duplicated by the upcoming sync.
   */
  service?: string;
}

/** Derive human-readable label from selected resources (dataset/page/file) */
function resourceLabel(resources: SourceResource[]): string {
  if (resources.length === 0) return 'dataset';
  const types = new Set(resources.map(r => r.type));
  if (types.size === 1) {
    const t = types.values().next().value;
    if (t === 'page') return 'page';
    if (t === 'file') return 'file';
    if (t === 'table') return 'dataset';
    if (t === 'folder') return 'folder';
    if (t === 'channel') return 'channel';
    return 'dataset';
  }
  return 'resource'; // Mixed types
}

export default function SyncPanel({
  selectedResources,
  outputFolder,
  outputFolderInfo,
  onOutputFolderChange,
  onRemoveResource,
  onCreateSync,
  isSyncing,
  existingDatasets,
  userId,
  service,
}: SyncPanelProps) {
  const [showFolderPicker, setShowFolderPicker] = useState(false);

  // ── Rebirth preview ──
  // Map of resource.name → OrphanMatch for tables that match an orphaned
  // dataset of the SAME service (regardless of credential). When set, the
  // upcoming sync will refresh those datasets in place instead of creating
  // duplicates — see lib/workers/polling/dataset-writer.findOrCreateDataset
  // step 3 (rebirth) for the backend side. We surface this to the user as
  // a banner above the resource list so they understand the move-and-refresh
  // behaviour before they hit the sync button.
  const [orphanMatches, setOrphanMatches] = useState<Map<string, OrphanMatch>>(new Map());

  useEffect(() => {
    if (!userId || !service || selectedResources.length === 0) {
      setOrphanMatches(new Map());
      return;
    }
    const names = selectedResources.map(r => r.name).join(',');
    let cancelled = false;
    (async () => {
      try {
        const resp = await fetch(
          `/api/datasets?scope=orphan_match&userId=${encodeURIComponent(userId)}` +
          `&service=${encodeURIComponent(service)}&names=${encodeURIComponent(names)}`,
        );
        if (!resp.ok || cancelled) return;
        const data = await resp.json();
        const next = new Map<string, OrphanMatch>();
        for (const m of (data.matches || []) as OrphanMatch[]) {
          if (m?.name) next.set(m.name, m);
        }
        if (!cancelled) setOrphanMatches(next);
      } catch {
        // Best-effort preview — silent on failure, the sync still works
        // because the rebirth logic also runs server-side at ingest time.
      }
    })();
    return () => { cancelled = true; };
  }, [userId, service, selectedResources]);

  const count = selectedResources.length;
  const allExist = existingDatasets && count > 0 &&
    selectedResources.every(r => existingDatasets.has(r.name));
  const newResources = existingDatasets
    ? selectedResources.filter(r => !existingDatasets.has(r.name))
    : selectedResources;
  const newCount = newResources.length;
  const rebirthCount = selectedResources.filter(r => orphanMatches.has(r.name)).length;

  const hasOutputFolder = !!(outputFolderInfo?.projectId || outputFolderInfo?.folderPath || outputFolder);
  const folderDisplay = outputFolderInfo?.folderPath || outputFolder || null;

  const handlePickerSelect = (loc: LocationSelection) => {
    onOutputFolderChange?.({
      projectId: loc.projectId,
      folderId: loc.folderId || '',
      folderPath: loc.folderPath || `/${loc.projectName || 'Project'}`,
    });
    setShowFolderPicker(false);
  };

  return (
    <div className={styles.expSyncPanel}>
      <h3 className={styles.expSyncPanelTitle}>Resources to sync into Node</h3>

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
          <h4 className={styles.expSyncEmptyTitle}>Add resources to create a Sync</h4>
          <p className={styles.expSyncEmptyDesc}>
            A Sync synchronizes data between an external source system and the platform.
            Add resources here to start the Sync creation process.
          </p>
        </div>
      ) : (
        /* ── Resources selected ── */
        <div className={styles.expSyncContent}>
          <p className={styles.expSyncInstruction}>
            To complete synchronizing the data into Foundry, create a Sync.
          </p>

          {/* ── Sync button — allExist always wins over missing folder ── */}
          {allExist ? (
            <button
              className={styles.expSyncCreateBtn}
              disabled
              style={{ opacity: 0.5, cursor: 'not-allowed' }}
            >
              All {resourceLabel(selectedResources)}s already synced
            </button>
          ) : hasOutputFolder ? (
            <button
              className={styles.expSyncCreateBtn}
              onClick={onCreateSync}
              disabled={isSyncing}
            >
              {isSyncing
                ? 'Syncing…'
                : `Create sync for ${newCount} ${resourceLabel(newResources)}${newCount !== 1 ? 's' : ''}`
              }
            </button>
          ) : (
            /* No output folder AND new datasets to sync — show prompt */
            <button
              className={styles.expSyncCreateBtn}
              onClick={() => setShowFolderPicker(true)}
              style={{ background: '#c87619' }}
            >
              Select output folder to continue
            </button>
          )}

          {/* ── Output folder display ── */}
          {folderDisplay ? (
            <p style={{
              fontSize: 12, color: 'var(--ws-text-tertiary)', margin: '8px 0 0', lineHeight: 1.5,
              padding: '8px 10px', background: 'var(--ws-bg-subtle)', borderRadius: 4,
              border: '1px solid var(--ws-border)',
            }}>
              New syncs will be placed in{' '}
              <strong style={{ color: 'var(--ws-text-secondary)', wordBreak: 'break-all' }}>{folderDisplay}</strong>.
              {onOutputFolderChange && (
                <span
                  role="button" tabIndex={0}
                  onClick={() => setShowFolderPicker(true)}
                  style={{
                    marginLeft: 6, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    width: 18, height: 18, borderRadius: 3, border: '1px solid var(--ws-border-light)',
                    color: 'var(--ws-text-secondary)', fontSize: 11, cursor: 'pointer', verticalAlign: 'middle',
                    background: 'var(--ws-bg-elevated)',
                  }}
                  title="Change output folder"
                >
                  ✏
                </span>
              )}
            </p>
          ) : (
            <p style={{
              fontSize: 12, color: '#c87619', margin: '8px 0 0', lineHeight: 1.5,
              padding: '8px 10px', background: '#fef6e7', borderRadius: 4,
              border: '1px solid #f5deb3',
            }}>
              ⚠ No output folder configured. Select a folder where synced datasets will be stored.
              <span
                role="button" tabIndex={0}
                onClick={() => setShowFolderPicker(true)}
                style={{
                  display: 'inline-block', marginLeft: 4, color: '#2d72d2',
                  textDecoration: 'underline', cursor: 'pointer',
                }}
              >
                Choose folder
              </span>
            </p>
          )}

          {/* ── Rebirth preview banner ──
              Lists the orphaned datasets that will be REFRESHED in place
              by this sync (instead of duplicated). Only shown when the
              orphan_match query returned at least one hit. The matched
              names are also tagged inline in the resource list below. */}
          {rebirthCount > 0 && (
            <div
              style={{
                marginTop: 10,
                padding: '10px 12px',
                background: 'rgba(200, 118, 25, 0.08)',
                border: '1px solid rgba(200, 118, 25, 0.28)',
                borderRadius: 5,
                display: 'flex',
                alignItems: 'flex-start',
                gap: 9,
              }}
              role="status"
              aria-live="polite"
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0, marginTop: 1 }}>
                {renderIconByName('warning-sign', 14, ORPHAN_ORANGE)}
              </span>
              <div style={{ fontSize: 11.5, lineHeight: 1.5, color: 'var(--ws-text-secondary)' }}>
                <strong style={{ color: 'var(--ws-text)' }}>
                  {rebirthCount} dataset{rebirthCount === 1 ? '' : 's'} will be refreshed in place
                </strong>
                {' '}— previously orphaned by a removed source. Their existing
                rows are preserved and the file will be moved from its old
                location to <strong style={{ color: 'var(--ws-text)', wordBreak: 'break-all' }}>
                  {folderDisplay || 'this source folder'}
                </strong>.
                <div style={{ marginTop: 5, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {selectedResources
                    .map(r => orphanMatches.get(r.name))
                    .filter((m): m is OrphanMatch => !!m)
                    .map(m => (
                      <span
                        key={m.datasetId}
                        title={
                          m.oldFolderName
                            ? `Currently in ${m.oldFolderName}${m.oldProjectName ? ` (${m.oldProjectName})` : ''}`
                            : 'Currently orphaned'
                        }
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          padding: '1px 7px',
                          borderRadius: 3,
                          background: 'rgba(200, 118, 25, 0.15)',
                          color: '#8a4f10',
                          fontFamily: "'SF Mono','Menlo','Consolas',monospace",
                          fontSize: 10.5,
                          fontWeight: 600,
                        }}
                      >
                        {m.name}
                      </span>
                    ))}
                </div>
              </div>
            </div>
          )}

          <div className={styles.expSyncDivider} />

          {/* ── Resource list ── */}
          <div className={styles.expSyncList}>
            {selectedResources.map(resource => {
              const isExisting = existingDatasets?.has(resource.name);
              const willRebirth = orphanMatches.has(resource.name);
              return (
                <div key={resource.id} className={styles.expSyncItem}>
                  <div className={styles.expSyncItemIcon}>
                    {renderDatasetIcon(14)}
                  </div>
                  <div className={styles.expSyncItemInfo}>
                    <span className={styles.expSyncItemName} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      &quot;{resource.path.includes('.') ? resource.path.split('.')[0] : 'public'}&quot;.&quot;{resource.name}&quot;
                      {willRebirth && (
                        <span
                          title="This table matches an orphaned dataset and will be refreshed in place."
                          style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}
                        >
                          {renderIconByName('warning-sign', 11, ORPHAN_ORANGE)}
                        </span>
                      )}
                    </span>
                    {isExisting && (
                      <span style={{
                        display: 'block', fontSize: 11, color: ORPHAN_ORANGE, lineHeight: 1.4,
                        marginTop: 4,
                      }}>
                        Detected an existing dataset with the same name in{' '}
                        {folderDisplay || '/Sources'}.{' '}
                        Each dataset only needs to be synced into Foundry once.
                      </span>
                    )}
                    {!isExisting && willRebirth && (
                      <span style={{
                        display: 'block', fontSize: 11, color: '#8a4f10', lineHeight: 1.4,
                        marginTop: 4,
                      }}>
                        Orphaned dataset — will be refreshed and moved to the new folder.
                      </span>
                    )}
                    {!isExisting && !willRebirth && resource.path && (
                      <span className={styles.expSyncItemPath}>{resource.path}</span>
                    )}
                  </div>
                  <button className={styles.expSyncItemEdit} title="Edit">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                    </svg>
                  </button>
                  <button className={styles.expSyncItemRemove} onClick={() => onRemoveResource(resource.id)} title="Remove">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="12" cy="12" r="10" />
                      <line x1="15" y1="9" x2="9" y2="15" />
                      <line x1="9" y1="9" x2="15" y2="15" />
                    </svg>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Folder Picker Modal ── */}
      {showFolderPicker && userId && typeof document !== 'undefined' && createPortal(
        <ProjectLocationPicker
          userId={userId}
          title="Select output folder for syncs"
          onSelect={handlePickerSelect}
          onClose={() => setShowFolderPicker(false)}
        />,
        document.body
      )}
    </div>
  );
}