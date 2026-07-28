'use client';

// components/workspace/shared/AppMenuBar.tsx
// ═══════════════════════════════════════════════════════════════════
// Shared File / Help menu strip used across workspace apps (Pipelines,
// Jupyter, …). Renders the two anchored dropdowns with Blueprint icons,
// square corners and a click-swallowing backdrop. File labels adapt to
// the host's resource noun ("pipeline", "notebook", …); Help is generic.
// ═══════════════════════════════════════════════════════════════════

import React, { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import PipelineNodeContextMenu, { type PipelineContextMenuItem } from '@/components/workspace/tabs/pipelines/PipelineNodeContextMenu';
import { copyArtifactFullPath } from '@/lib/projects/artifactPath';
import styles from './AppMenuBar.module.css';

const HELP_MENU_ITEMS: PipelineContextMenuItem[] = [
  { id: 'tour', label: 'Take a tour', iconName: 'route' },
  { id: 'hotkeys', label: 'Keyboard shortcuts', iconName: 'key', shortcut: '?' },
  { id: 'div-1', label: '', divider: true },
  { id: 'aip', label: 'Ask Ciro', iconName: 'predictive-analysis' },
  { id: 'docs', label: 'Open documentation', iconName: 'book' },
  { id: 'updates', label: 'View app updates', iconName: 'box' },
  { id: 'div-2', label: '', divider: true },
  { id: 'issue', label: 'Report issue', iconName: 'issue' },
  { id: 'feedback', label: 'Send feedback', iconName: 'comment', submenu: true },
];

interface Props {
  /** Singular resource noun for the File labels, e.g. 'pipeline', 'notebook'. */
  resourceNoun: string;
  /** Breadcrumb-style fallback path copied by "Copy full path" when no fileId. */
  pathLabel?: string;
  /** project_files id — resolves the REAL "Project/folder/.../Item" path for
   *  Copy full path (and is the key for other path-aware actions). */
  fileId?: string;
  /** Where "New …" / "Open …" lead (typically back to the app home). */
  onNew?: () => void;
  onOpen?: () => void;
  /** Enter inline-rename mode. When omitted, the Rename item is hidden
   *  (e.g. schema-level views with no single named artifact). */
  onRename?: () => void;
  /** Open the Move dialog. When omitted, the Move item is hidden. */
  onMove?: () => void;
  /** Open the Share (resource details) panel. When omitted, Share is hidden. */
  onShare?: () => void;
  /** Current favourite (pinned) state — drives the Favorite/Unfavorite label. */
  favorite?: boolean;
  /** Toggle favourite. When omitted, the Favorite item is hidden. */
  onToggleFavorite?: () => void;
  /** Current trash state — drives the Move-to-trash / Restore-from-trash toggle. */
  trashed?: boolean;
  /** Move the artifact to trash (opens the host's confirm). */
  onTrash?: () => void;
  /** Restore the artifact from trash (opens the host's confirm). */
  onRestore?: () => void;
  /** Host-specific File items inserted as their own section before trash. */
  extraFileItems?: PipelineContextMenuItem[];
  /** Fallback for any item id not handled internally (extras, pending). */
  onAction?: (id: string) => void;
  /** Render a thin divider before the File button — used when the menu sits
   *  inline right after the breadcrumb path (mirrors the saved-Map top bar). */
  leadingDivider?: boolean;
  /** Hide the leading "New …" / "Open …" items — for viewer artifacts with no
   *  create/open-picker flow of their own (the File menu then starts at Rename). */
  hideNewOpen?: boolean;
}

export default function AppMenuBar({ resourceNoun, pathLabel, fileId, onNew, onOpen, onRename, onMove, onShare, favorite, onToggleFavorite, trashed, onTrash, onRestore, extraFileItems, onAction, leadingDivider, hideNewOpen }: Props) {
  const fileBtnRef = useRef<HTMLButtonElement>(null);
  const helpBtnRef = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ kind: 'file' | 'help'; x: number; y: number } | null>(null);

  const fileItems: PipelineContextMenuItem[] = [
    ...(hideNewOpen ? [] : [
      { id: 'new', label: `New ${resourceNoun}`, iconName: 'add' as const },
      { id: 'open', label: `Open ${resourceNoun}…`, iconName: 'document-open' as const },
      { id: 'div-1', label: '', divider: true },
    ]),
    ...(onRename ? [{ id: 'rename', label: 'Rename', iconName: 'text-highlight' as const }] : []),
    ...(onMove ? [{ id: 'move', label: 'Move…', iconName: 'circle-arrow-right' as const }] : []),
    { id: 'copy-path', label: 'Copy full path', iconName: 'duplicate' },
    { id: 'div-2', label: '', divider: true },
    ...(onShare ? [{ id: 'share', label: 'Share…', iconName: 'people' as const }] : []),
    ...(onToggleFavorite ? [{ id: 'favorite', label: favorite ? 'Unfavorite' : 'Favorite', iconName: 'star-empty' as const }] : []),
    ...(extraFileItems?.length ? [{ id: 'div-extra', label: '', divider: true }, ...extraFileItems] : []),
    ...((onTrash || onRestore) ? [
      { id: 'div-3', label: '', divider: true },
      trashed
        ? { id: 'restore', label: 'Restore from trash…', iconName: 'history' as const }
        : { id: 'trash', label: 'Move to trash…', iconName: 'trash' as const },
    ] : []),
  ];

  const openMenu = (kind: 'file' | 'help', ref: React.RefObject<HTMLButtonElement | null>) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setMenu({ kind, x: r.left, y: r.bottom + 4 });
  };

  const handleAction = (id: string) => {
    setMenu(null);
    switch (id) {
      case 'new':
        onNew?.();
        return;
      case 'open':
        onOpen?.();
        return;
      case 'rename':
        onRename?.();
        return;
      case 'move':
        onMove?.();
        return;
      case 'share':
        if (onShare) { onShare(); return; }
        break;
      case 'favorite':
        if (onToggleFavorite) { onToggleFavorite(); return; }
        break;
      case 'trash':
        if (onTrash) { onTrash(); return; }
        break;
      case 'restore':
        if (onRestore) { onRestore(); return; }
        break;
      case 'copy-path':
        if (fileId) {
          copyArtifactFullPath(fileId, pathLabel);
        } else if (pathLabel) {
          navigator.clipboard?.writeText(pathLabel).then(
            () => toast.success('Path copied to clipboard'),
            () => {},
          );
        }
        return;
    }
    // Everything else (host extras + pending built-ins) goes to the host.
    onAction?.(id);
  };

  return (
    <>
      {leadingDivider && <span className={styles.leadingDivider} aria-hidden />}
      <button
        ref={fileBtnRef}
        type="button"
        className={`${styles.menuBtn} ${menu?.kind === 'file' ? styles.menuBtnActive : ''}`}
        onClick={() => openMenu('file', fileBtnRef)}
      >
        File <ChevronDown size={11} />
      </button>
      <button
        ref={helpBtnRef}
        type="button"
        className={`${styles.menuBtn} ${menu?.kind === 'help' ? styles.menuBtnActive : ''}`}
        onClick={() => openMenu('help', helpBtnRef)}
      >
        Help <ChevronDown size={11} />
      </button>
      <PipelineNodeContextMenu
        open={!!menu}
        position={menu ?? { x: 0, y: 0 }}
        items={menu?.kind === 'help' ? HELP_MENU_ITEMS : fileItems}
        onAction={handleAction}
        onClose={() => setMenu(null)}
        square
        backdrop
      />
    </>
  );
}
