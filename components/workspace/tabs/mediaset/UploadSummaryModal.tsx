// components/workspace/tabs/mediaset/UploadSummaryModal.tsx
// "Upload file" summary (Foundry parity) — shown after importing files into a
// media set. A Files-submitted / Uploaded / Failed tally plus a per-file row
// with its outcome. Schema-rejected files surface here as "File does not match
// the given schema".

'use client';

import React from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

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

const overlay: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(17,20,24,.45)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
};
const card: React.CSSProperties = {
  width: 600, maxWidth: 'calc(100vw - 32px)', background: 'var(--ws-bg-elevated)',
  border: '1px solid var(--ws-border)', borderRadius: 4, boxShadow: '0 12px 40px rgba(0,0,0,.28)',
  display: 'flex', flexDirection: 'column', fontFamily: 'inherit',
};
const header: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 9, padding: '12px 16px',
  borderBottom: '1px solid var(--ws-border-subtle)',
};
const titleText: React.CSSProperties = { fontSize: 15, fontWeight: 600, color: 'var(--ws-text)', flex: 1 };
const closeBtn: React.CSSProperties = {
  width: 26, height: 26, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  border: 'none', background: 'none', color: 'var(--ws-text-tertiary)', cursor: 'pointer', borderRadius: 3,
};
const body: React.CSSProperties = { padding: 16, background: 'var(--ws-bg)' };
const summaryLabel: React.CSSProperties = { fontSize: 12.5, fontWeight: 600, color: 'var(--ws-text-secondary)', margin: '0 0 8px' };

const statRow: React.CSSProperties = {
  display: 'flex', border: '1px solid var(--ws-border)', borderRadius: 6,
  background: 'var(--ws-bg-elevated)', overflow: 'hidden',
};
const statCell: React.CSSProperties = { flex: 1, padding: '12px 16px' };
const statLabel: React.CSSProperties = { fontSize: 12.5, color: 'var(--ws-text-tertiary)', marginBottom: 6 };

const fileList: React.CSSProperties = {
  marginTop: 14, border: '1px solid var(--ws-border)', borderRadius: 6,
  background: 'var(--ws-bg-elevated)', overflow: 'hidden',
};
const fileRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 9, padding: '11px 14px',
};
const fileName: React.CSSProperties = {
  fontSize: 13, color: 'var(--ws-text)', whiteSpace: 'nowrap',
  overflow: 'hidden', textOverflow: 'ellipsis',
};
const reasonText: React.CSSProperties = { fontSize: 12.5, color: '#CF3F38', whiteSpace: 'nowrap', flexShrink: 0 };
const sizeText: React.CSSProperties = { fontSize: 12.5, color: 'var(--ws-text-tertiary)', whiteSpace: 'nowrap', flexShrink: 0 };

const footer: React.CSSProperties = {
  display: 'flex', justifyContent: 'flex-end', padding: '10px 16px',
  borderTop: '1px solid var(--ws-border-subtle)', background: 'var(--ws-bg-elevated)',
  borderBottomLeftRadius: 4, borderBottomRightRadius: 4,
};
const closeFooterBtn: React.CSSProperties = {
  padding: '7px 18px', fontSize: 13, fontWeight: 600, color: 'var(--ws-text)',
  background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border-strong)', borderRadius: 3, cursor: 'pointer',
};

function Stat({ label, value, danger, last }: { label: string; value: number; danger?: boolean; last?: boolean }) {
  return (
    <div style={{ ...statCell, borderRight: last ? 'none' : '1px solid var(--ws-border-subtle)' }}>
      <div style={statLabel}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 600, color: danger ? '#CF3F38' : 'var(--ws-text)' }}>{value}</div>
    </div>
  );
}

export default function UploadSummaryModal({
  results, submitted, uploaded, failed, onClose,
}: {
  results: UploadFileResult[];
  submitted: number;
  uploaded: number;
  failed: number;
  onClose: () => void;
}) {
  return createPortal(
    <div style={overlay} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={card} role="dialog" aria-modal="true" aria-label="Upload file">
        <div style={header}>
          {renderIconByName('cloud-upload', 16, 'var(--ws-text-secondary)')}
          <span style={titleText}>Upload file</span>
          <button style={closeBtn} onClick={onClose} aria-label="Close">
            {renderIconByName('cross', 15, 'currentColor')}
          </button>
        </div>

        <div style={body}>
          <div style={summaryLabel}>Summary</div>
          <div style={statRow}>
            <Stat label="Files submitted" value={submitted} />
            <Stat label="Uploaded" value={uploaded} />
            <Stat label="Failed" value={failed} danger={failed > 0} last />
          </div>

          <div style={fileList}>
            {results.map((r, i) => (
              <div key={`${r.name}-${i}`} style={{ ...fileRow, borderTop: i === 0 ? 'none' : '1px solid var(--ws-border-subtle)' }}>
                {r.status === 'failed'
                  ? renderIconByName('error', 18, '#CF3F38')
                  : renderIconByName('tick-circle', 18, '#2D8659')}
                {renderIconByName('document', 16, 'var(--ws-text-tertiary)')}
                <span style={{ ...fileName, flex: 1 }}>{r.name}</span>
                {r.status === 'failed' && r.reason && <span style={reasonText}>{r.reason}</span>}
                <span style={sizeText}>{humanSize(r.bytes)}</span>
              </div>
            ))}
          </div>
        </div>

        <div style={footer}>
          <button style={closeFooterBtn} onClick={onClose}>Close</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
