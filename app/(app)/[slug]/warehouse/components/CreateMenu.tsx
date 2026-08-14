// app/(app)/[slug]/warehouse/components/CreateMenu.tsx
// The "New" menu. Upload files / Create a database / Create a schema /
// Create a volume / Create a data connection are wired — the still-inert
// items (Create an external location / a credential / a service) were
// dropped rather than kept as disabled placeholders. "Create a volume"
// reuses the same media-set destination picker as WarehouseHome's own "New
// Media Set" affordance — a volume IS a media set here (see
// lib/datasets/warehouse-kind.ts). "Create a data connection" deep-links
// into the real New Source wizard
// (components/sources-carbon/newsource/SourceSetupWizard.tsx) via
// /integraciones?view=new-source — same first step, not a new flow.
'use client';

import { MenuButton, MenuItem } from '@carbon/react';
import { CloudUpload, Db2Database, DataViewAlt, Box, Connect } from '@carbon/icons-react';

interface CreateMenuProps {
  onUpload: () => void;
  onCreateCatalog: () => void;
  onCreateSchema: () => void;
  onCreateVolume: () => void;
  onCreateDataConnection: () => void;
}

export default function CreateMenu({ onUpload, onCreateCatalog, onCreateSchema, onCreateVolume, onCreateDataConnection }: CreateMenuProps) {
  return (
    <MenuButton label="New" kind="primary" size="sm">
      <MenuItem label="Database" renderIcon={CloudUpload} onClick={onUpload} />
      <MenuItem label="" renderIcon={Db2Database} onClick={onCreateCatalog} />
      <MenuItem label="Schema" renderIcon={DataViewAlt} onClick={onCreateSchema} />
      <MenuItem label="Volume" renderIcon={Box} onClick={onCreateVolume} />
      <MenuItem label="" renderIcon={Connect} onClick={onCreateDataConnection} />
    </MenuButton>
  );
}
