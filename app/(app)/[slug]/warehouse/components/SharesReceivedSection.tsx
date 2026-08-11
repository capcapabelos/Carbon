// app/(app)/[slug]/warehouse/components/SharesReceivedSection.tsx
// Read-only list of inbound EDC data shares (dataspace_transfers,
// direction='in'), shown below the tree. Same colored-status-dot idiom as
// ItemHistoryTab's transaction ledger, so the two "status dot" treatments
// in the app stay visually identical.
'use client';

import type { Share } from '../types';
import styles from '../warehouse.module.css';

const STATE_DOT_CLASS: Record<string, string> = {
  active: styles.statusDotGreen,
  pending: styles.statusDotCyan,
  failed: styles.statusDotRed,
  completed: styles.statusDotGreen,
};

interface SharesReceivedSectionProps {
  shares: Share[];
}

export default function SharesReceivedSection({ shares }: SharesReceivedSectionProps) {
  if (shares.length === 0) return null;

  return (
    <div className={styles.sharesSection}>
      <span className={styles.sharesTitle}>Shares received</span>
      <ul className={styles.sharesList}>
        {shares.map((share) => (
          <li key={share.id} className={styles.sharesItem}>
            <span className={STATE_DOT_CLASS[share.state] ?? styles.statusDotGray} />
            <span className={styles.sharesLabel} title={share.asset_id}>
              {share.counterparty}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
