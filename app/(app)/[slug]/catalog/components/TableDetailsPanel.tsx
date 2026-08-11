// app/(app)/[slug]/catalog/components/TableDetailsPanel.tsx
// "Details" tab — plain field/value metadata. A definition list, not a
// Carbon component: no precedent component fits "label: value" pairs
// better than the honest semantic element for it.
'use client';

import { Tag } from '@carbon/react';
import type { CatalogTable } from '../types';
import { GOVERNANCE_LABEL, GOVERNANCE_TAG_TYPE } from './tagTypes';
import { formatBytes, formatDate, formatRowCount } from '../catalogOps';
import styles from '../catalog.module.css';

interface TableDetailsPanelProps {
  table: CatalogTable;
  databaseName: string;
  schemaName: string;
}

export default function TableDetailsPanel({ table, databaseName, schemaName }: TableDetailsPanelProps) {
  return (
    <dl className={styles.detailsGrid}>
      <dt className={styles.detailsLabel}>Description</dt>
      <dd className={styles.detailsValue}>{table.description}</dd>

      <dt className={styles.detailsLabel}>Owner</dt>
      <dd className={styles.detailsValue}>{table.owner}</dd>

      <dt className={styles.detailsLabel}>Location</dt>
      <dd className={styles.detailsValue}>
        {databaseName} / {schemaName} / {table.name}
      </dd>

      <dt className={styles.detailsLabel}>Row count</dt>
      <dd className={styles.detailsValue}>{formatRowCount(table.rowCount)}</dd>

      <dt className={styles.detailsLabel}>Size</dt>
      <dd className={styles.detailsValue}>{formatBytes(table.sizeBytes)}</dd>

      <dt className={styles.detailsLabel}>Last updated</dt>
      <dd className={styles.detailsValue}>{formatDate(table.updatedAt)}</dd>

      <dt className={styles.detailsLabel}>Governance status</dt>
      <dd className={styles.detailsValue}>
        <Tag type={GOVERNANCE_TAG_TYPE[table.governanceStatus]} size="sm">
          {GOVERNANCE_LABEL[table.governanceStatus]}
        </Tag>
      </dd>

      <dt className={styles.detailsLabel}>Tags</dt>
      <dd className={styles.detailsValue}>
        {table.tags.length === 0 ? (
          <span className={styles.detailsMuted}>No tags</span>
        ) : (
          <span className={styles.detailsTagRow}>
            {table.tags.map((tag) => (
              <Tag key={tag} type="gray" size="sm">
                {tag}
              </Tag>
            ))}
          </span>
        )}
      </dd>
    </dl>
  );
}
