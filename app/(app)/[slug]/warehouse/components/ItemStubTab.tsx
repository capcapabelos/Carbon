// app/(app)/[slug]/warehouse/components/ItemStubTab.tsx
// Generic "Coming soon" panel — reused for every stub tab that exists in
// the legacy app today (Catalog/Schema Permissions+Details, Item
// Permissions/Insights/Quality). A real, present, accessible tile (not a
// disabled control) announcing a not-yet-built capability — same
// reasoning as AppLauncherCard's coming-soon Tile elsewhere in this app.
'use client';

import { Tile } from '@carbon/react';
import { Time } from '@carbon/icons-react';
import styles from '../warehouse.module.css';

interface ItemStubTabProps {
  title?: string;
  description?: string;
}

export default function ItemStubTab({
  title = 'Coming soon',
  description = 'This section isn’t built yet.',
}: ItemStubTabProps) {
  return (
    <Tile className={styles.stubTile}>
      <Time size={24} aria-hidden="true" className={styles.stubIcon} />
      <p className={styles.stubTitle}>{title}</p>
      <p className={styles.stubDesc}>{description}</p>
    </Tile>
  );
}
