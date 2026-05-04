// components/workspace/tabs/projects/FileContextMenu.tsx
/**
 * Palantir Node–style right-click context menu for project files.
 *
 * Usage:
 *   <FileContextMenu
 *     x={200} y={300}
 *     file={file}
 *     onAction={(action, file) => { ... }}
 *     onClose={() => setMenu(null)}
 *   />
 *
 * Actions: open, rename, move, copyLink, copyRID, pin, unpin, addTags, trash
 */

'use client';

import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import styles from './projects.module.css';

// ============================================================================
// TYPES
// ============================================================================

export type ContextAction =
  | 'open'
  | 'rename'
  | 'move'
  | 'copyLink'
  | 'copyRID'
  | 'pin'
  | 'unpin'
  | 'addTags'
  | 'trash';

export interface ContextMenuFile {
  id: string;
  name: string;
  type: string;
  pinned?: boolean;
}

interface FileContextMenuProps {
  x: number;
  y: number;
  file: ContextMenuFile;
  onAction: (action: ContextAction, file: ContextMenuFile) => void;
  onClose: () => void;
  /**
   * 'file' (default) → full file/folder menu (Move, Pin, Add tags…).
   * 'project' → trimmed menu for project rows in FilesTab: Open, Rename,
   * Copy link, Copy RID, Move to trash. Pin/Move/Tags don't apply at the
   * project level (a project lives in a Space, not a folder).
   */
  kind?: 'file' | 'project';
}

// ============================================================================
// MENU ITEM HELPER
// ============================================================================

function MenuItem({
  icon,
  label,
  danger,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={`${styles.ctxMenuItem} ${danger ? styles.ctxMenuItemDanger : ''} ${disabled ? styles.ctxMenuItemDisabled : ''}`}
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
    >
      <span className={styles.ctxMenuItemIcon}>{icon}</span>
      {label}
    </button>
  );
}

function MenuDivider() {
  return <div className={styles.ctxMenuDivider} />;
}

// ============================================================================
// ICONS
// ============================================================================

const icons = {
  open: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M6 3H3a1 1 0 00-1 1v8a1 1 0 001 1h10a1 1 0 001-1V7" />
      <path d="M8 8l5-5M10 3h3v3" />
    </svg>
  ),
  rename: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M11.5 1.5l3 3L5 14H2v-3L11.5 1.5z" />
    </svg>
  ),
  move: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M2 4.5A1.5 1.5 0 013.5 3h3.172a1.5 1.5 0 011.06.44L8.94 4.646A.5.5 0 009.293 4.5H12.5A1.5 1.5 0 0114 6v5.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 11.5V4.5z" />
      <path d="M8 7v5M6 10l2 2 2-2" />
    </svg>
  ),
  copyLink: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M6.5 9.5a3.5 3.5 0 005 0l2-2a3.5 3.5 0 00-5-5l-1 1" />
      <path d="M9.5 6.5a3.5 3.5 0 00-5 0l-2 2a3.5 3.5 0 005 5l1-1" />
    </svg>
  ),
  copyRID: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="5" y="2" width="8" height="10" rx="1" />
      <path d="M3 6v7a1 1 0 001 1h7" />
    </svg>
  ),
  pin: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M8 1l2.35 4.76 5.25.77-3.8 3.7.9 5.24L8 13.27l-4.7 2.47.9-5.24-3.8-3.7 5.25-.77z" />
    </svg>
  ),
  tags: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M2 8.5V3a1 1 0 011-1h5.5a1 1 0 01.7.3l4.5 4.5a1 1 0 010 1.4l-5.5 5.5a1 1 0 01-1.4 0L2.3 9.2a1 1 0 01-.3-.7z" />
      <circle cx="5.5" cy="5.5" r="1" />
    </svg>
  ),
  trash: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M3 4h10M5 4V3a1 1 0 011-1h4a1 1 0 011 1v1" />
      <path d="M4 4l.8 9a1 1 0 001 .9h4.4a1 1 0 001-.9L12 4" />
    </svg>
  ),
};

// ============================================================================
// COMPONENT
// ============================================================================

export default function FileContextMenu({
  x, y, file, onAction, onClose, kind = 'file',
}: FileContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  // ── Close on outside click or Escape ──
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [onClose]);

  // ── Clamp position to viewport ──
  const menuWidth = 220;
  const menuHeight = 320;
  const clampedX = Math.min(x, window.innerWidth - menuWidth - 8);
  const clampedY = Math.min(y, window.innerHeight - menuHeight - 8);

  const menu = (
    <div
      ref={menuRef}
      className={styles.ctxMenu}
      style={{ left: clampedX, top: clampedY }}
      onContextMenu={e => e.preventDefault()}
    >
      {kind === 'project' ? (
        <>
          <MenuItem icon={icons.open} label="Open" onClick={() => { onAction('open', file); onClose(); }} />
          <MenuItem icon={icons.rename} label="Rename" onClick={() => { onAction('rename', file); onClose(); }} />
          <MenuItem icon={icons.copyLink} label="Copy link" onClick={() => { onAction('copyLink', file); onClose(); }} />
          <MenuItem icon={icons.copyRID} label="Copy RID" onClick={() => { onAction('copyRID', file); onClose(); }} />
          <MenuDivider />
          {/* Per-project trash lives inside the project sidebar — projects
              themselves don't get a "Move to trash" path; deletion is
              permanent and cascades through every file inside. */}
          <MenuItem
            icon={icons.trash}
            label="Delete"
            danger
            onClick={() => { onAction('trash', file); onClose(); }}
          />
        </>
      ) : (
        <>
          {/* Group 1: Navigate */}
          {file.type === 'folder' && (
            <MenuItem icon={icons.open} label="Open" onClick={() => { onAction('open', file); onClose(); }} />
          )}

          {/* Group 2: Edit */}
          <MenuItem icon={icons.rename} label="Rename" onClick={() => { onAction('rename', file); onClose(); }} />
          <MenuItem icon={icons.move} label="Move…" onClick={() => { onAction('move', file); onClose(); }} />
          <MenuItem icon={icons.copyLink} label="Copy link" onClick={() => { onAction('copyLink', file); onClose(); }} />
          <MenuItem icon={icons.copyRID} label="Copy RID" onClick={() => { onAction('copyRID', file); onClose(); }} />

          <MenuDivider />

          {/* Group 3: Organization */}
          <MenuItem icon={icons.tags} label="Add tags…" onClick={() => { onAction('addTags', file); onClose(); }} />
          <MenuItem
            icon={icons.pin}
            label={file.pinned ? 'Unpin from project' : 'Pin in project'}
            onClick={() => { onAction(file.pinned ? 'unpin' : 'pin', file); onClose(); }}
          />

          <MenuDivider />

          {/* Group 4: Danger */}
          <MenuItem
            icon={icons.trash}
            label="Move to trash…"
            danger
            onClick={() => { onAction('trash', file); onClose(); }}
          />
        </>
      )}
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(menu, document.body);
}
