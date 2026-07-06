'use client';

// components/workspace/shared/ArtifactBreadcrumb.tsx
// ═══════════════════════════════════════════════════════════════════
// Shared, normalized app top-bar breadcrumb: shows an artifact's REAL
// location in Project & Files (project › folders › name) with every
// segment clickable to deep-link into Project & Files. Single source of
// truth so every workspace app — Pipelines, Dashboards, Notepads,
// Notebooks, Graphs, Lineage — reads and behaves identically.
//
//   · Resolves the path from `fileId` via useArtifactPath.
//   · The project crumb opens the project root; each folder crumb opens
//     that folder (onOpenInFiles fires navigateTo with FilesTab deepState).
//   · `renameNode` swaps the leaf for an inline-rename field; `trailing`
//     hangs extra controls (e.g. a favourite star) after the name.
// ═══════════════════════════════════════════════════════════════════

import React from 'react';
import { ChevronRight } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { useArtifactPath } from '@/lib/projects/useArtifactPath';
import styles from './ArtifactBreadcrumb.module.css';

// The project glyph + colour Project & Files paints projects with
// (FileTypeIcon: project → 'projects' @ #E8A838). Mirrored here so the
// breadcrumb root reads as a Project & Files location.
const PROJECT_ICON = 'projects';
const PROJECT_COLOR = '#E8A838';

interface ArtifactBreadcrumbProps {
  /** project_files.id of the open artifact — drives the resolved path. */
  fileId: string | null | undefined;
  /** Leaf label (the artifact's own name). Ignored when `renameNode` is set. */
  name: string;
  /** Replaces the leaf label — e.g. an inline-rename field while renaming. */
  renameNode?: React.ReactNode;
  /** Root crumb label shown while the project name resolves / if unresolved. */
  fallbackRoot: string;
  /** Deep-link opener: project crumb (no folderId) + each folder crumb. */
  onOpenInFiles?: (projectId: string, folderId?: string | null) => void;
  /** Root crumb click before projectId resolves (e.g. go back to app home). */
  onRootClick?: () => void;
  /** Double-click the leaf label — e.g. to start an inline rename. */
  onLeafDoubleClick?: () => void;
  /** Rendered right after the leaf — e.g. a favourite star. */
  trailing?: React.ReactNode;
}

export default function ArtifactBreadcrumb({
  fileId, name, renameNode, fallbackRoot, onOpenInFiles, onRootClick, onLeafDoubleClick, trailing,
}: ArtifactBreadcrumbProps) {
  const location = useArtifactPath(fileId);
  const projectId = location.projectId;
  const canNav = !!onOpenInFiles && !!projectId;

  // Live rename propagation: when this artifact is renamed elsewhere (e.g. the
  // Project & Files context menu), reflect the new leaf name immediately even
  // if the host hasn't refreshed its own `name` prop. Reset whenever the
  // artifact or the prop name changes so a fresh prop always wins.
  const [renameOverride, setRenameOverride] = React.useState<string | null>(null);
  React.useEffect(() => { setRenameOverride(null); }, [fileId, name]);
  React.useEffect(() => {
    if (!fileId) return;
    const onRenamed = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.fileId === fileId && typeof d.name === 'string') setRenameOverride(d.name);
    };
    window.addEventListener('node:artifact-renamed', onRenamed);
    return () => window.removeEventListener('node:artifact-renamed', onRenamed);
  }, [fileId]);
  const leafName = renameOverride ?? name;

  return (
    <div className={styles.trail}>
      <span className={styles.rootIcon} aria-hidden>
        {renderIconByName(PROJECT_ICON, 14, PROJECT_COLOR)}
      </span>
      <button
        type="button"
        className={styles.crumb}
        onClick={() => (canNav ? onOpenInFiles!(projectId!) : onRootClick?.())}
      >
        {location.projectName ?? fallbackRoot}
      </button>
      {location.folders.map((folder, i) => (
        <React.Fragment key={folder.id || `${i}-${folder.name}`}>
          <span className={styles.sep}><ChevronRight size={12} /></span>
          {canNav && folder.id ? (
            <button
              type="button"
              className={styles.crumb}
              onClick={() => onOpenInFiles!(projectId!, folder.id)}
            >
              {folder.name}
            </button>
          ) : (
            <span className={styles.folderStatic}>{folder.name}</span>
          )}
        </React.Fragment>
      ))}
      <span className={styles.sep}><ChevronRight size={12} /></span>
      {renameNode ?? (
        <span className={styles.active} onDoubleClick={onLeafDoubleClick}>{leafName}</span>
      )}
      {trailing}
    </div>
  );
}
