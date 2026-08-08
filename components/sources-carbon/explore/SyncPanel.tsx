// components/sources-carbon/explore/SyncPanel.tsx
// Carbon version of components/sources/explore/SyncPanel.tsx — same contract
// and business logic (output folder guard, existing/colliding dataset
// warnings, resource list) rebuilt with Carbon primitives: `Button` +
// `InlineNotification` instead of hand-rolled colored `<p>` boxes, `IconButton`
// for row removal. The output-folder picker still opens the legacy (non-Carbon)
// `ProjectLocationPicker` modal — migrating that shared cross-app component is
// a separate pass, out of scope for this tab.

'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { ActionableNotification, Button, IconButton, InlineNotification } from '@carbon/react';
import { Add, Close } from '@carbon/icons-react';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { RESOURCE_ICON, type SourceResource } from './ExploreSourceTab';
import styles from './exploreSource.module.css';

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
  const warehouseDestination = targetCatalogName && targetSchemaName
    ? `${targetCatalogName}.${targetSchemaName}`
    : targetSchemaName || null;
  const warehouseRoute = (name: string) =>
    warehouseDestination ? `${warehouseDestination}.${name}` : name;

  const count = selectedResources.length;
  const allExist = !!existingDatasets && count > 0 &&
    selectedResources.every(r => existingDatasets.has(r.name));
  const newResources = existingDatasets
    ? selectedResources.filter(r => !existingDatasets.has(r.name))
    : selectedResources;
  const newCount = newResources.length;

  // Cross-source collisions among the selected tables.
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
    <aside className={styles.rightPanel}>
      <h3 className={styles.rightPanelTitle}>Resources to sync into Carbon</h3>

      {count === 0 ? (
        <div className={styles.rightPanelEmpty}>
          <div className={styles.rightPanelEmptyIcon}><Add size={40} /></div>
          <p className={styles.rightPanelEmptyTitle}>Add resources to create a sync</p>
          <p className={styles.rightPanelEmptyDesc}>
            A sync synchronizes data between an external source system and the platform.
            Add resources here to start the sync creation process.
          </p>
        </div>
      ) : (
        <div className={styles.rightPanelBody}>
          <p className={styles.rightPanelInstruction}>
            To complete synchronizing the data into Carbon, create a sync.
          </p>

          {allExist ? (
            <Button kind="tertiary" size="md" disabled>
              All {resourceLabel(selectedResources)}s already synced
            </Button>
          ) : hasOutputFolder ? (
            <Button kind="primary" size="md" onClick={onCreateSync} disabled={isSyncing}>
              {isSyncing ? 'Syncing…' : `Create sync for ${newCount} ${resourceLabel(newResources)}${newCount !== 1 ? 's' : ''}`}
            </Button>
          ) : (
            <Button kind="secondary" size="md" onClick={() => setShowFolderPicker(true)}>
              Select output folder to continue
            </Button>
          )}

          {!(warehouseDestination || folderDisplay) && (
            <ActionableNotification
              inline
              kind="warning"
              lowContrast
              hideCloseButton
              title="No output folder configured."
              subtitle="Select a folder where synced datasets will be stored."
              actionButtonLabel="Choose folder"
              onActionButtonClick={() => setShowFolderPicker(true)}
            />
          )}

          {collidingResources.length > 0 && (
            <InlineNotification
              kind="warning"
              lowContrast
              hideCloseButton
              title={`${collidingResources.length} table${collidingResources.length !== 1 ? 's' : ''} already exist${collidingResources.length === 1 ? 's' : ''} in "${schemaLabel}" via another source.`}
              subtitle={`Syncing will refresh ${collidingResources.length !== 1 ? 'those shared tables' : 'that shared table'} — to keep ${collidingResources.length !== 1 ? 'them' : 'it'} separate, point this source to a different schema.`}
            />
          )}

          <div className={styles.rightPanelList}>
            {selectedResources.map(resource => {
              const isExisting = existingDatasets?.has(resource.name);
              const isColliding = !isExisting && collidingDatasets?.has(resource.name);
              const ResourceIcon = RESOURCE_ICON[resource.type];
              return (
                <div key={resource.id} className={styles.syncItem}>
                  <span className={styles.syncItemIcon}><ResourceIcon size={14} style={{ fill: 'var(--cds-icon-secondary)' }} /></span>
                  <div className={styles.syncItemInfo}>
                    <span className={styles.syncItemName} title={warehouseRoute(resource.name)}>
                      {warehouseDestination
                        ? warehouseRoute(resource.name)
                        : `"${resource.path.includes('.') ? resource.path.split('.')[0] : 'public'}"."${resource.name}"`}
                    </span>
                    {isExisting && (
                      <span className={styles.syncItemWarning}>
                        Detected an existing dataset with the same name in{' '}
                        {warehouseDestination || folderDisplay || '/Sources'}.{' '}
                        Each dataset only needs to be synced into Node once.
                      </span>
                    )}
                    {isColliding && (
                      <span className={styles.syncItemWarning}>
                        Already exists in &quot;{schemaLabel}&quot; via another source — syncing refreshes that shared table.
                      </span>
                    )}
                  </div>
                  <div className={styles.syncItemActions}>
                    <IconButton kind="ghost" size="sm" label="Remove" onClick={() => onRemoveResource(resource.id)}>
                      <Close size={16} />
                    </IconButton>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {showFolderPicker && userId && typeof document !== 'undefined' && createPortal(
        <ProjectLocationPicker
          userId={userId}
          title="Select output folder for syncs"
          onSelect={handlePickerSelect}
          onClose={() => setShowFolderPicker(false)}
        />,
        document.body,
      )}
    </aside>
  );
}
