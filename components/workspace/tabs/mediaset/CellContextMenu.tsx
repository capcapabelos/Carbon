'use client';

// components/workspace/tabs/mediaset/CellContextMenu.tsx
// Right-click menu for a cell of the dataset grid — Carbon's native `Menu`
// primitive (same one used by app/(app)/[slug]/warehouse's
// TreeContextMenu.tsx), open/x/y/onClose positioned at the click.
// Foundry-parity items: Include only / Exclude / View cell content / Copy.

import { Menu, MenuItem, MenuItemDivider } from '@carbon/react';
import { FilterEdit, FilterRemove, Chat, Copy } from '@carbon/icons-react';

interface CellContextMenuProps {
  x: number;
  y: number;
  value: unknown;
  onIncludeOnly: () => void;
  onExclude: () => void;
  onViewContent: () => void;
  onCopy: () => void;
  onClose: () => void;
}

function truncate(v: unknown, n = 20): string {
  const s = v == null ? '' : String(v);
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n)}…` : flat;
}

export default function CellContextMenu({ x, y, value, onIncludeOnly, onExclude, onViewContent, onCopy, onClose }: CellContextMenuProps) {
  const label = truncate(value);

  return (
    <Menu open x={x} y={y} onClose={onClose} label="Cell actions">
      <MenuItem label={`Include only "${label}"`} renderIcon={FilterEdit} onClick={onIncludeOnly} />
      <MenuItem label={`Exclude "${label}"`} renderIcon={FilterRemove} onClick={onExclude} />
      <MenuItemDivider />
      <MenuItem label="View cell content" renderIcon={Chat} onClick={onViewContent} />
      <MenuItemDivider />
      <MenuItem label="Copy" renderIcon={Copy} onClick={onCopy} />
    </Menu>
  );
}
