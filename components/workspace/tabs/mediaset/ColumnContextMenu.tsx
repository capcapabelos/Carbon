'use client';

// components/workspace/tabs/mediaset/ColumnContextMenu.tsx
// Right-click / "column options" menu for a column header — same Carbon
// `Menu` primitive as CellContextMenu.tsx. Foundry-parity items: Pin,
// Sort asc/desc, View cell content, Copy column name, Expand.

import { Menu, MenuItem, MenuItemDivider } from '@carbon/react';
import { PinFilled, SortAscending, SortDescending, Chat, Copy, Maximize } from '@carbon/icons-react';

export type ColumnMenuAction = 'pin' | 'sort-asc' | 'sort-desc' | 'view-content' | 'copy-name' | 'expand';

interface ColumnContextMenuProps {
  x: number;
  y: number;
  pinned?: boolean;
  onAction: (action: ColumnMenuAction) => void;
  onClose: () => void;
}

export default function ColumnContextMenu({ x, y, pinned, onAction, onClose }: ColumnContextMenuProps) {
  const fire = (action: ColumnMenuAction) => {
    onAction(action);
    onClose();
  };

  return (
    <Menu open x={x} y={y} onClose={onClose} label="Column actions">
      <MenuItem label={pinned ? 'Unpin column' : 'Pin column'} renderIcon={PinFilled} onClick={() => fire('pin')} />
      <MenuItemDivider />
      <MenuItem label="Sort ascending" renderIcon={SortAscending} onClick={() => fire('sort-asc')} />
      <MenuItem label="Sort descending" renderIcon={SortDescending} onClick={() => fire('sort-desc')} />
      <MenuItem label="View cell content" renderIcon={Chat} onClick={() => fire('view-content')} />
      <MenuItemDivider />
      <MenuItem label="Copy column name" renderIcon={Copy} onClick={() => fire('copy-name')} />
      <MenuItem label="Expand" renderIcon={Maximize} onClick={() => fire('expand')} />
    </Menu>
  );
}
