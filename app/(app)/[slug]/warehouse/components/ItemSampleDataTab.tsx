// app/(app)/[slug]/warehouse/components/ItemSampleDataTab.tsx
// "Sample Data" tab — a real fetch (GET /api/dataspace/item/sample),
// PyIceberg-backed for the `iceberg` substrate or a Postgres JSONB
// fallback for legacy `pg` rows. Not a mock: this is live data.
'use client';

import { DataTableSkeleton, Tag, ActionableNotification } from '@carbon/react';
import { useWarehouseSample, DEFAULT_SAMPLE_LIMIT } from '../hooks/useWarehouseSample';
import styles from '../warehouse.module.css';

const SUBSTRATE_LABEL: Record<string, string> = {
  iceberg: 'Iceberg · Lakekeeper → R2',
  pg: 'Postgres',
};

function fmtCell(v: unknown): string {
  if (v == null) return '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

interface ItemSampleDataTabProps {
  datasetId: string;
  fqn: string;
}

export default function ItemSampleDataTab({ datasetId, fqn }: ItemSampleDataTabProps) {
  const { data, isLoading, isError, error, query } = useWarehouseSample(datasetId, DEFAULT_SAMPLE_LIMIT, true);

  const rows = data?.rows ?? [];
  const columns = data?.schema?.length ? data.schema.map((c) => c.name) : rows[0] ? Object.keys(rows[0]) : [];

  return (
    <div>
      <div className={styles.sqlPreviewBox}>
        <span className={styles.sqlKeyword}>SELECT</span> * <span className={styles.sqlKeyword}>FROM</span> {fqn}{' '}
        <span className={styles.sqlKeyword}>LIMIT</span> {DEFAULT_SAMPLE_LIMIT}
      </div>

      <div className={styles.sampleHeaderRow}>
        <span className={styles.sectionLabel}>Sample data</span>
        {data?.source && <Tag type="gray" size="sm">{SUBSTRATE_LABEL[data.source] ?? data.source}</Tag>}
      </div>

      {isError && (
        <ActionableNotification
          inline
          kind="error"
          lowContrast
          title="Couldn't load sample data"
          subtitle={error?.message}
          actionButtonLabel="Retry"
          onActionButtonClick={() => query.refetch()}
          hideCloseButton
        />
      )}

      {isLoading && <DataTableSkeleton headers={[{ key: 'a', header: '' }, { key: 'b', header: '' }, { key: 'c', header: '' }]} rowCount={6} showToolbar={false} />}

      {!isLoading && !isError && rows.length === 0 && <p className={styles.emptyHint}>No rows to preview.</p>}

      {!isLoading && rows.length > 0 && (
        <div className={styles.plainTableWrap}>
          <table className={styles.plainTable}>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {columns.map((c) => (
                    <td key={c} className={styles.plainTableMuted}>
                      {fmtCell((row as Record<string, unknown>)[c])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
