// app/(app)/[slug]/warehouse/components/CreateMenu.tsx
// The "New" menu — same 8 items as legacy WarehouseTab.tsx's CREATE_MENU.
// Only Upload files / Create a catalog / Create a schema are wired; the
// other 5 stay inert `disabled` MenuItems until their phase (matches
// legacy's `soon: true` placeholders exactly, not dropped).
'use client';

import { MenuButton, MenuItem, MenuItemDivider } from '@carbon/react';
import { CloudUpload, Db2Database, DataViewAlt, Network_1, Box, Locked, Connect, Application } from '@carbon/icons-react';

interface CreateMenuProps {
  onUpload: () => void;
  onCreateCatalog: () => void;
  onCreateSchema: () => void;
}

export default function CreateMenu({ onUpload, onCreateCatalog, onCreateSchema }: CreateMenuProps) {
  return (
    <MenuButton label="New" kind="primary" size="sm">
      <MenuItem label="Upload files" renderIcon={CloudUpload} onClick={onUpload} />
      <MenuItem label="Create a catalog" renderIcon={Db2Database} onClick={onCreateCatalog} />
      <MenuItem label="Create a schema" renderIcon={DataViewAlt} onClick={onCreateSchema} />
      <MenuItemDivider />
      <MenuItem label="Create an external location" renderIcon={Network_1} disabled />
      <MenuItem label="Create a volume" renderIcon={Box} disabled />
      <MenuItem label="Create a credential" renderIcon={Locked} disabled />
      <MenuItem label="Create a connection" renderIcon={Connect} disabled />
      <MenuItem label="Create a service" renderIcon={Application} disabled />
    </MenuButton>
  );
}
