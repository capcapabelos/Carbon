// components/dashboard/map/views/AuditLog.tsx — Full system audit trail
'use client';
import React, { useMemo } from 'react';
import { CheckCircle2, XCircle, Clock, Brain, Zap, ScrollText } from 'lucide-react';
import { useNerveCenter } from '../Datamap';
import { STATUS_COLORS, relTime } from '../shared/constants';
import styles from '../DataMap.module.css';

export default function AuditLog() {
  const { pipelineData, openPanel } = useNerveCenter();
  const sorted = useMemo(() => [...pipelineData].sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime()), [pipelineData]);

  if (sorted.length === 0) return <div className={styles.empty}><ScrollText size={28} style={{ opacity: 0.15 }} /><p>No audit trail yet. Cortex actions will be logged here.</p></div>;

  return (
    <div className={styles.vContainer}>
      <div className={styles.vHeader}><span className={styles.vTitle}>Audit Log</span><span className={`${styles.p} ${styles.pMute}`}>{sorted.length} entries</span></div>
      <div className={styles.vBody}>
        <table className={styles.dt}>
          <thead><tr><th>Status</th><th>Signal</th><th>Layer</th><th>Reasoning</th><th>Actions</th><th>Duration</th><th>Time</th></tr></thead>
          <tbody>
            {sorted.map(e => {
              const acts = e.metadata?.actions || [];
              const dur = e.completed_at ? new Date(e.completed_at).getTime() - new Date(e.started_at).getTime() : null;
              return (
                <tr key={e.id} onClick={() => openPanel('reasoning', e)}>
                  <td>{e.status === 'completed' ? <CheckCircle2 size={12} color="#10b981" /> : e.status === 'failed' ? <XCircle size={12} color="#ef4444" /> : <Clock size={12} color="#f59e0b" />}</td>
                  <td><span className={styles.mono}>{e.signal_id.slice(0, 10)}…</span></td>
                  <td><span className={styles.p} style={{ background: `${STATUS_COLORS[e.layer] || '#6b7280'}15`, color: STATUS_COLORS[e.layer] || '#6b7280' }}>{e.layer}</span></td>
                  <td style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 10 }}>{e.metadata?.perception || '—'}</td>
                  <td><span className={styles.mono}>{acts.filter((a: any) => a.ok).length}/{acts.length}</span></td>
                  <td><span className={styles.mono}>{dur ? `${dur}ms` : '…'}</span></td>
                  <td style={{ fontSize: 10, color: 'var(--text-color-secondary)' }}>{relTime(e.started_at)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}