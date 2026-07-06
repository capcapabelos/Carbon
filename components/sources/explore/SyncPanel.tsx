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

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { SourceResource } from './ExploreSource';

interface SyncPanelProps {
  selectedResources: SourceResource[];
  outputFolder: string | null;
  outputFolderInfo?: { projectId: string; folderId: string; folderPath: string } | null;
  onOutputFolderChange?: (folder: { projectId: string; folderId: string; folderPath: string }) => void;
  onRemoveResource: (resourceId: string) => void;
  onCreateSync: () => void;
  isSyncing: boolean;
  existingDatasets?: Set<string>;
  /** Names that already exist in the target Warehouse schema via ANOTHER source. */
  collidingDatasets?: Set<string>;
  /** The target Warehouse schema name (for the collision warning copy). */
  targetSchemaName?: string | null;
  /** The target Warehouse catalog name — paired with targetSchemaName to render
   *  the fully-qualified destination route (catalog.schema[.table]). */
  targetCatalogName?: string | null;
  userId?: string;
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
  collidingDatasets,
  targetSchemaName,
  targetCatalogName,
  userId,
}: SyncPanelProps) {
  const [showFolderPicker, setShowFolderPicker] = useState(false);

  // ── Warehouse destination route (replaces the legacy project/files path) ──
  // `catalog.schema` is where new syncs land; `warehouseRoute(name)` is a
  // dataset's fully-qualified master coordinate, starting from the catalog.
  const warehouseDestination = targetCatalogName && targetSchemaName
    ? `${targetCatalogName}.${targetSchemaName}`
    : targetSchemaName || null;
  const warehouseRoute = (name: string) =>
    warehouseDestination ? `${warehouseDestination}.${name}` : name;

  const count = selectedResources.length;
  const allExist = existingDatasets && count > 0 &&
    selectedResources.every(r => existingDatasets.has(r.name));
  const newResources = existingDatasets
    ? selectedResources.filter(r => !existingDatasets.has(r.name))
    : selectedResources;
  const newCount = newResources.length;

  // Cross-source collisions among the selected tables: their name already exists
  // in this source's target schema, owned by another source. Syncing is allowed
  // (the writer adopts + refreshes that shared table) but we warn loudly.
  const collidingResources = collidingDatasets
    ? selectedResources.filter(r => collidingDatasets.has(r.name) && !existingDatasets?.has(r.name))
    : [];
  const schemaLabel = targetSchemaName || 'the target schema';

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
            To complete synchronizing the data into Carbon, create a Sync.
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

          {/* ── No-output-folder guard (destination display removed per design) ── */}
          {!(warehouseDestination || folderDisplay) && (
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

          {/* ── Cross-source collision warning ── */}
          {collidingResources.length > 0 && (
            <p style={{
              fontSize: 12, color: '#c87619', margin: '8px 0 0', lineHeight: 1.5,
              padding: '8px 10px', background: '#fef6e7', borderRadius: 4,
              border: '1px solid #f5deb3',
            }}>
              ⚠ {collidingResources.length} table{collidingResources.length !== 1 ? 's' : ''}{' '}
              already exist{collidingResources.length === 1 ? 's' : ''} in{' '}
              <strong style={{ wordBreak: 'break-all' }}>{schemaLabel}</strong> via another source.
              Syncing will refresh {collidingResources.length !== 1 ? 'those shared tables' : 'that shared table'} —
              to keep {collidingResources.length !== 1 ? 'them' : 'it'} separate, point this source to a different schema.
            </p>
          )}

          <div className={styles.expSyncDivider} />

          {/* ── Resource list ── */}
          <div className={styles.expSyncList}>
            {selectedResources.map(resource => {
              const isExisting = existingDatasets?.has(resource.name);
              const isColliding = !isExisting && collidingDatasets?.has(resource.name);
              return (
                <div key={resource.id} className={styles.expSyncItem}>
                  <div className={styles.expSyncItemIcon}>
                    {renderDatasetIcon(14)}
                  </div>
                  <div className={styles.expSyncItemInfo}>
                    <span
                      className={styles.expSyncItemName}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: 6,
                        fontFamily: "'Source Code Pro', 'SF Mono', Menlo, Consolas, monospace",
                      }}
                      title={warehouseRoute(resource.name)}
                    >
                      {warehouseDestination
                        ? warehouseRoute(resource.name)
                        : `"${resource.path.includes('.') ? resource.path.split('.')[0] : 'public'}"."${resource.name}"`}
                    </span>
                    {isExisting && (
                      <span style={{
                        display: 'block', fontSize: 11, color: '#C87619', lineHeight: 1.4,
                        marginTop: 4,
                      }}>
                        Detected an existing dataset with the same name in{' '}
                        {warehouseDestination || folderDisplay || '/Sources'}.{' '}
                        Each dataset only needs to be synced into Node once.
                      </span>
                    )}
                    {isColliding && (
                      <span style={{
                        display: 'block', fontSize: 11, color: '#C87619', lineHeight: 1.4,
                        marginTop: 4,
                      }}>
                        ⚠ Already exists in &quot;{schemaLabel}&quot; via another source — syncing refreshes that shared table.
                      </span>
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
