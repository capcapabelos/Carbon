'use client';

// components/workspace/tabs/mediaset/UploadSummaryModal.tsx
// "Upload file" summary (Foundry parity) — shown after importing files into
// a media set. Files-submitted / Uploaded / Failed tally + a per-file row
// with its outcome. Schema-rejected files surface here with their reason.

import { Modal, Tag } from '@carbon/react';
import { CheckmarkFilled, ErrorFilled, Document } from '@carbon/icons-react';
import styles from './dataAssetView.module.css';

export interface UploadFileResult {
  name: string;
  status: 'uploaded' | 'failed';
  reason?: string;
  bytes: number;
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)}KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)}MB`;
  return `${(mb / 1024).toFixed(1)}GB`;
}

interface UploadSummaryModalProps {
  results: UploadFileResult[];
  submitted: number;
  uploaded: number;
  failed: number;
  onClose: () => void;
}

export default function UploadSummaryModal({ results, submitted, uploaded, failed, onClose }: UploadSummaryModalProps) {
  return (
    <Modal open modalHeading="Upload file" passiveModal onRequestClose={onClose} size="sm">
      <div className={styles.uploadStatRow}>
        <div className={styles.uploadStatCell}>
          <div className={styles.uploadStatLabel}>Files submitted</div>
          <div className={styles.uploadStatValue}>{submitted}</div>
        </div>
        <div className={styles.uploadStatCell}>
          <div className={styles.uploadStatLabel}>Uploaded</div>
          <div className={styles.uploadStatValue}>{uploaded}</div>
        </div>
        <div className={styles.uploadStatCell}>
          <div className={styles.uploadStatLabel}>Failed</div>
          <div className={`${styles.uploadStatValue} ${failed > 0 ? styles.uploadStatDanger : ''}`}>{failed}</div>
        </div>
      </div>

      <div className={styles.uploadFileList}>
        {results.map((r, i) => (
          <div key={`${r.name}-${i}`} className={styles.uploadFileRow}>
            {r.status === 'failed' ? <ErrorFilled size={16} className={styles.uploadIconError} /> : <CheckmarkFilled size={16} className={styles.uploadIconOk} />}
            <Document size={14} className={styles.uploadIconDoc} />
            <span className={styles.uploadFileName}>{r.name}</span>
            {r.status === 'failed' && r.reason && (
              <Tag type="red" size="sm">
                {r.reason}
              </Tag>
            )}
            <span className={styles.uploadFileSize}>{humanSize(r.bytes)}</span>
          </div>
        ))}
      </div>
    </Modal>
  );
}
