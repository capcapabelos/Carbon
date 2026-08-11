// app/(app)/[slug]/warehouse/components/ItemDetailsTab.tsx
// "Details" tab — the technical KV grid (FQN, namespace, substrate,
// snapshot, freshness, rows, size, updated). Also the one deliberate
// addition beyond a 1:1 port: `governance.tags`/`.classification`/
// `.provenance` are shown read-only here when present — they're already
// in the wire contract (DatasetDescriptor.governance) and simply
// unrendered anywhere in the app today.
'use client';

import { Tag } from '@carbon/react';
import type { DatasetDescriptor, WarehouseItemRow } from '../types';
import { fmtBytes, fmtDate, fmtNum } from './shared';
import styles from '../warehouse.module.css';

const SUBSTRATE_LABEL: Record<string, string> = {
  iceberg: 'Iceberg · Lakekeeper → R2',
  pg: 'Postgres',
};

interface ItemDetailsTabProps {
  item: WarehouseItemRow;
  descriptor: DatasetDescriptor;
  fqn: string;
}

export default function ItemDetailsTab({ item, descriptor, fqn }: ItemDetailsTabProps) {
  const gov = descriptor.governance;
  const prov = gov?.provenance;

  return (
    <dl className={styles.detailsGrid}>
      <dt className={styles.detailsLabel}>Full name (Warehouse)</dt>
      <dd className={`${styles.detailsValue} ${styles.mono}`}>{fqn}</dd>

      <dt className={styles.detailsLabel}>Namespace (physical)</dt>
      <dd className={`${styles.detailsValue} ${styles.mono}`}>{descriptor.namespace}</dd>

      <dt className={styles.detailsLabel}>Dataset ID</dt>
      <dd className={`${styles.detailsValue} ${styles.mono}`}>{descriptor.datasetId}</dd>

      <dt className={styles.detailsLabel}>Data source</dt>
      <dd className={styles.detailsValue}>{SUBSTRATE_LABEL[descriptor.freshness.source] ?? '—'}</dd>

      <dt className={styles.detailsLabel}>Snapshot ID</dt>
      <dd className={`${styles.detailsValue} ${styles.mono}`}>
        {descriptor.freshness.snapshotId != null ? String(descriptor.freshness.snapshotId) : '—'}
      </dd>

      <dt className={styles.detailsLabel}>Freshness</dt>
      <dd className={styles.detailsValue}>
        {descriptor.freshness.policy} · {descriptor.freshness.caughtUp ? 'caught-up' : 'lagging'} · {descriptor.freshness.reason}
      </dd>

      <dt className={styles.detailsLabel}>Rows</dt>
      <dd className={styles.detailsValue}>{fmtNum(item.row_count)}</dd>

      <dt className={styles.detailsLabel}>Size</dt>
      <dd className={styles.detailsValue}>{fmtBytes(item.size_bytes)}</dd>

      <dt className={styles.detailsLabel}>Updated</dt>
      <dd className={styles.detailsValue}>{fmtDate(item.updated_at)}</dd>

      {gov?.classification && (
        <>
          <dt className={styles.detailsLabel}>Classification</dt>
          <dd className={styles.detailsValue}>{gov.classification}</dd>
        </>
      )}

      {!!gov?.tags?.length && (
        <>
          <dt className={styles.detailsLabel}>Tags</dt>
          <dd className={styles.detailsValue}>
            <span className={styles.detailsTagRow}>
              {gov.tags.map((tag) => (
                <Tag key={tag} type="gray" size="sm">
                  {tag}
                </Tag>
              ))}
            </span>
          </dd>
        </>
      )}

      {prov?.origin && (
        <>
          <dt className={styles.detailsLabel}>Provenance</dt>
          <dd className={styles.detailsValue}>
            {prov.origin}
            {prov.counterparty ? ` · ${prov.counterparty}` : ''}
          </dd>
        </>
      )}
    </dl>
  );
}
