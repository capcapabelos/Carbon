'use client';

// components/workspace/shared/TabContextMenu.tsx
// ═══════════════════════════════════════════════════════════════════
// Shared right-click context menu for editor TABS — used by the SQL/Python
// file view and the ETL editor (whose tabs can be .py or .sql too). The exact
// visual style is the pipeline-builder artifact menu: it renders through the
// generic PipelineNodeContextMenu so hover/dividers/flyouts/positioning match.
//
// Close-* items are pure tab operations (always available). The file items
// (reveal / clone / copy / rename / move / trash) require a persisted
// project_files row — `isPersisted=false` (ETL in-memory tabs) disables them.
// ═══════════════════════════════════════════════════════════════════

import React from 'react';
import PipelineNodeContextMenu, { type PipelineContextMenuItem } from '@/components/workspace/tabs/pipelines/PipelineNodeContextMenu';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import menuStyles from '@/components/workspace/tabs/pipelines/pipelineNodeContextMenu.module.css';

export interface TabMenuHandlers {
  onCloseTab: () => void;
  onCloseRight: () => void;
  onCloseLeft: () => void;
  onCloseOthers: () => void;
  onCloseAll: () => void;
  onClone?: () => void;
  onCopyUrl?: () => void;
  onCopyPath?: () => void;
  onRename?: () => void;
  onMove?: () => void;
  onTrash?: () => void;
}

interface Props extends TabMenuHandlers {
  open: boolean;
  position: { x: number; y: number };
  onClose: () => void;
  /** This tab's index among its siblings + the total, to gate the directional
   *  "close to the right/left/others" items. */
  index: number;
  total: number;
  /** A persisted project_files tab (enables the file actions). */
  isPersisted: boolean;
}

function CopySubmenu({ onCopyUrl, onCopyPath, onClose }: { onCopyUrl?: () => void; onCopyPath?: () => void; onClose: () => void }) {
  return (
    <>
      <button type="button" className={menuStyles.colorRow} onClick={() => { onCopyUrl?.(); onClose(); }}>
        <span className={menuStyles.icon}>{renderIconByName('link', 16, 'currentColor')}</span>
        <span className={menuStyles.colorName}>Copy URL</span>
      </button>
      <button type="button" className={menuStyles.colorRow} onClick={() => { onCopyPath?.(); onClose(); }}>
        <span className={menuStyles.icon}>{renderIconByName('folder-close', 16, 'currentColor')}</span>
        <span className={menuStyles.colorName}>Copy path</span>
      </button>
    </>
  );
}

export default function TabContextMenu(props: Props) {
  const { open, position, onClose, index, total, isPersisted } = props;

  const items: PipelineContextMenuItem[] = [
    { id: 'close', label: 'Close', iconName: 'cross' },
    { id: 'close-right', label: 'Close all to the right', iconName: 'chevron-right', disabled: index >= total - 1 },
    { id: 'close-left', label: 'Close all to the left', iconName: 'chevron-left', disabled: index <= 0 },
    { id: 'close-others', label: 'Close all others', iconName: 'exclude-row', disabled: total <= 1 },
    { id: 'close-all', label: 'Close all', iconName: 'delete' },
    { id: 'dv1', label: '', divider: true },
    { id: 'clone', label: 'Clone…', iconName: 'duplicate', disabled: !isPersisted || !props.onClone },
    {
      id: 'copy', label: 'Copy URL/path', iconName: 'clipboard', submenu: true, flyoutWidth: 190,
      disabled: !isPersisted,
      renderSubmenu: () => <CopySubmenu onCopyUrl={props.onCopyUrl} onCopyPath={props.onCopyPath} onClose={onClose} />,
    },
    { id: 'rename', label: 'Rename…', iconName: 'text-highlight', disabled: !isPersisted || !props.onRename },
    { id: 'move', label: 'Move…', iconName: 'move', disabled: !isPersisted || !props.onMove },
    { id: 'trash', label: 'Move to trash', iconName: 'trash', danger: true, disabled: !isPersisted || !props.onTrash },
  ];

  const dispatch = (id: string) => {
    switch (id) {
      case 'close': props.onCloseTab(); break;
      case 'close-right': props.onCloseRight(); break;
      case 'close-left': props.onCloseLeft(); break;
      case 'close-others': props.onCloseOthers(); break;
      case 'close-all': props.onCloseAll(); break;
      case 'clone': props.onClone?.(); break;
      case 'rename': props.onRename?.(); break;
      case 'move': props.onMove?.(); break;
      case 'trash': props.onTrash?.(); break;
    }
    onClose();
  };

  return (
    <PipelineNodeContextMenu open={open} position={position} items={items} onAction={dispatch} onClose={onClose} backdrop />
  );
}
