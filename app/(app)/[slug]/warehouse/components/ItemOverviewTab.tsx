// app/(app)/[slug]/warehouse/components/ItemOverviewTab.tsx
// "Overview" tab — editable description + the column grid.
'use client';

import type { ItemSchemaColumn } from '../types';
import { EditableDescription } from './shared';
import ColumnsTable from './ColumnsTable';
import styles from '../warehouse.module.css';

interface ItemOverviewTabProps {
  description: string | null;
  onSaveDescription: (v: string | null) => Promise<void>;
  columns: ItemSchemaColumn[];
}

export default function ItemOverviewTab({ description, onSaveDescription, columns }: ItemOverviewTabProps) {
  return (
    <>
      <p className={styles.sectionLabel}>Description</p>
      <EditableDescription value={description} onSave={onSaveDescription} />
      <p className={styles.sectionLabel}>Schema</p>
      <ColumnsTable columns={columns} />
    </>
  );
}
