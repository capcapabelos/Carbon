// components/workspace-carbon/files/FileContextMenu.tsx
// Menu de click derecho para filas de FilesTab (carpetas e items por igual —
// el legacy tampoco distinguia, ver components/workspace/tabs/projects/
// FileContextMenu.tsx#fileMenuItems). Redecorado en Carbon: Menu + MenuItem
// nativos de @carbon/react (el mismo primitivo pensado para esto, con x/y de
// posicionamiento) en vez del div-a-mano + PipelineNodeContextMenu del
// original. Recorte deliberado del set legacy (Open, Rename, Move, Copy
// link, Copy RID, Edit requirements, Share, Pin, Change status, Trash) a los
// 7 que siguen vivos: Open, Rename, Move, Copy link, Share, Add to
// favorites, Move to trash — se caen Copy RID/Edit requirements/Change
// status, que en el legacy ya eran huecos o stubs "Coming soon".
//
// Las acciones son visuales por ahora (sin rename/move/trash real todavia)
// — mismo criterio que el resto de botones fantasma de esta migracion
// (CarbonSqlEditor, QueryHistoryView) hasta que se pida cablearlas.
'use client';

import { Menu, MenuItem, MenuItemDivider } from '@carbon/react';
import {
  Launch, Edit, FolderMoveTo, Link, Share, Star, TrashCan,
} from '@carbon/icons-react';
import type { FileEntry } from './FilesTab';

interface FileContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  entry: FileEntry | null;
  onClose: () => void;
  onOpen?: (entry: FileEntry) => void;
  onRename?: (entry: FileEntry) => void;
  onMove?: (entry: FileEntry) => void;
  onCopyLink?: (entry: FileEntry) => void;
  onShare?: (entry: FileEntry) => void;
  onAddToFavorites?: (entry: FileEntry) => void;
  onMoveToTrash?: (entry: FileEntry) => void;
}

export default function FileContextMenu({
  open, x, y, entry, onClose,
  onOpen, onRename, onMove, onCopyLink, onShare, onAddToFavorites, onMoveToTrash,
}: FileContextMenuProps) {
  const run = (handler?: (entry: FileEntry) => void) => () => {
    if (entry) handler?.(entry);
    onClose();
  };

  return (
    <Menu label={entry ? `${entry.name} actions` : 'File actions'} open={open} x={x} y={y} onClose={onClose}>
      <MenuItem label="Open" renderIcon={Launch} onClick={run(onOpen)} />
      <MenuItemDivider />
      <MenuItem label="Rename" renderIcon={Edit} onClick={run(onRename)} />
      <MenuItem label="Move…" renderIcon={FolderMoveTo} onClick={run(onMove)} />
      <MenuItem label="Copy link" renderIcon={Link} onClick={run(onCopyLink)} />
      <MenuItemDivider />
      <MenuItem label="Share…" renderIcon={Share} onClick={run(onShare)} />
      <MenuItem label="Add to favorites" renderIcon={Star} onClick={run(onAddToFavorites)} />
      <MenuItemDivider />
      <MenuItem label="Move to trash…" renderIcon={TrashCan} kind="danger" onClick={run(onMoveToTrash)} />
    </Menu>
  );
}
