// components/workspace/tabs/projects/FileContextMenu.tsx
/**
 * Right-click context menu for project files. Renders through the SAME
 * component as the Pipeline Builder node menu (PipelineNodeContextMenu)
 * so the chrome — corners, spacing, hover, submenu flyouts — is identical,
 * and every icon comes from the shared IconColorPicker (renderIconByName).
 *
 * Two shapes:
 *   'file' (default) → the full Foundry menu for any folder / item inside
 *      a project (Open, Actions▸, Rename, Move…, Copy link, Copy RID,
 *      Request additional access, Edit requirements…, Share…, Pin,
 *      Change status▸, Move to trash).
 *   'project' → the trimmed menu for project rows in FilesTab.
 *
 * Actions▸ and Change status▸ ship as UI (a "Coming soon" flyout) until
 * their backends land; the other new items dispatch through onAction.
 */

'use client';

import React from 'react';
import PipelineNodeContextMenu, { type PipelineContextMenuItem } from '@/components/workspace/tabs/pipelines/PipelineNodeContextMenu';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import menuStyles from '@/components/workspace/tabs/pipelines/pipelineNodeContextMenu.module.css';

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
  | 'trash'
  | 'share'
  | 'editRequirements';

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
   * 'file' (default) → full file/folder menu.
   * 'project' → trimmed menu for project rows in FilesTab (Open, Rename,
   * Copy link, Copy RID, Delete). Pin/Move/Tags don't apply at the
   * project level (a project lives in a Space, not a folder).
   */
  kind?: 'file' | 'project';
}

// Stub flyout shared by Actions▸ and Change status▸ — uses the pipeline
// menu's own flyout row styles so it reads as one of its submenus.
function ComingSoonFlyout() {
  return (
    <div className={menuStyles.colorRow} style={{ cursor: 'default', opacity: 0.6 }}>
      <span className={menuStyles.colorName}>Coming soon</span>
    </div>
  );
}

const divider = (id: string): PipelineContextMenuItem => ({ id, label: '', divider: true });

export function fileMenuItems(file: ContextMenuFile): PipelineContextMenuItem[] {
  return [
    { id: 'open', label: 'Open', iconName: 'document-open' },
    divider('d1'),
    { id: 'rename', label: 'Rename', iconName: 'text-highlight' },
    { id: 'move', label: 'Move…', iconName: 'circle-arrow-right' },
    { id: 'copyLink', label: 'Copy link', iconName: 'link' },
    { id: 'copyRID', label: 'Copy RID', iconName: 'duplicate' },
    divider('d2'),
    { id: 'editRequirements', label: 'Edit requirements…', iconName: 'lock' },
    { id: 'share', label: 'Share…', iconName: 'people' },
    divider('d3'),
    {
      id: file.pinned ? 'unpin' : 'pin',
      label: file.pinned ? 'Unpin from project' : 'Pin in project',
      iconName: 'pin',
    },
    { id: 'changeStatus', label: 'Change status', iconName: 'tick-circle', submenu: true, renderSubmenu: () => <ComingSoonFlyout /> },
    divider('d4'),
    { id: 'trash', label: 'Move to trash…', iconName: 'trash', danger: true },
  ];
}

function projectMenuItems(): PipelineContextMenuItem[] {
  return [
    { id: 'open', label: 'Open', iconName: 'document-open' },
    { id: 'rename', label: 'Rename', iconName: 'text-highlight' },
    { id: 'copyLink', label: 'Copy link', iconName: 'link' },
    { id: 'copyRID', label: 'Copy RID', iconName: 'duplicate' },
    divider('p1'),
    { id: 'trash', label: 'Delete', iconName: 'trash', danger: true },
  ];
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function FileContextMenu({ x, y, file, onAction, onClose, kind = 'file' }: FileContextMenuProps) {
  const items = kind === 'project' ? projectMenuItems() : fileMenuItems(file);

  return (
    <PipelineNodeContextMenu
      open
      position={{ x, y }}
      items={items}
      onAction={(id) => { onClose(); onAction(id as ContextAction, file); }}
      onClose={onClose}
    />
  );
}
