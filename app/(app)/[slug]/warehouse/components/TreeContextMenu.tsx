// app/(app)/[slug]/warehouse/components/TreeContextMenu.tsx
// Right-click menu for a tree node — Carbon's own `Menu` primitive
// (open/x/y/onClose), the real context-menu component this design system
// ships (see also @carbon/react's `useContextMenu`, not used here since
// each node already hands us its exact target on right-click; no need for
// the hook's generic-container listener + DOM target resolution).
'use client';

import { Menu, MenuItem } from '@carbon/react';
import type { TreeTarget } from '../types';

export interface TreeContextMenuState {
  x: number;
  y: number;
  target: TreeTarget;
}

interface TreeContextMenuProps {
  state: TreeContextMenuState | null;
  isFavorite: boolean;
  onClose: () => void;
  onRename: () => void;
  onCopyPath: () => void;
  onToggleFavorite: () => void;
}

export default function TreeContextMenu({
  state,
  isFavorite,
  onClose,
  onRename,
  onCopyPath,
  onToggleFavorite,
}: TreeContextMenuProps) {
  if (!state) return null;
  const { target } = state;
  const kindLabel = target.kind === 'catalog' ? 'database' : target.kind === 'schema' ? 'schema' : 'item';

  return (
    <Menu open x={state.x} y={state.y} onClose={onClose} label={`${kindLabel} actions`}>
      {/* Only catalog/schema are renameable — a dataset/volume/unstructured
          item lives at a coordinate (workspace_id, schema_id, name)
          referenced from outside (SQL, pipelines, notebooks); renaming it
          is a re-addressing migration, not a plain UPDATE. Matches the
          API's own restriction on PATCH /api/dataspace/datasets/:id. */}
      <MenuItem label="Rename" disabled={target.kind === 'item'} onClick={onRename} />
      <MenuItem label={`Copy ${kindLabel} path`} onClick={onCopyPath} />
      <MenuItem label={isFavorite ? 'Remove from favorites' : 'Add to favorites'} onClick={onToggleFavorite} />
    </Menu>
  );
}
