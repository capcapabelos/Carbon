// app/(app)/[slug]/warehouse/components/ItemHistoryTab.tsx
// "History" tab — the dataset_transactions ledger. Same colored-dot idiom
// as SharesReceivedSection so the two "status dot" treatments stay
// visually identical across the app.
'use client';

import type { DatasetTransaction } from '../types';
import { fmtBytes, fmtDate, fmtNum } from './shared';
import styles from '../warehouse.module.css';

const STATUS_DOT_CLASS: Record<string, string> = {
  committed: styles.statusDotGreen,
  aborted: styles.statusDotRed,
};

interface ItemHistoryTabProps {
  history: DatasetTransaction[];
}

export default function ItemHistoryTab({ history }: ItemHistoryTabProps) {
  if (history.length === 0) {
    return <p className={styles.emptyHint}>No transactions in the ledger.</p>;
  }

  return (
    <div className={styles.histList}>
      {history.map((h) => (
        <div key={h.id} className={styles.histRow}>
          <span className={STATUS_DOT_CLASS[h.status] ?? styles.statusDotAmber} />
          <span className={styles.histType}>{h.type}</span>
          <span className={styles.histMeta}>{fmtNum(h.row_count)} rows</span>
          <span className={styles.histMeta}>{fmtBytes(h.size_bytes)}</span>
          <span className={styles.histMetaEnd}>{fmtDate(h.committed_at || h.created_at)}</span>
        </div>
      ))}
    </div>
  );
}
