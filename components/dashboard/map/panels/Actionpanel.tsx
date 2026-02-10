// components/dashboard/map/panels/ActionPanel.tsx — Human-in-the-loop action approvals
'use client';
import React from 'react';
import { AlertTriangle, CheckCircle2, XCircle, Clock, Shield } from 'lucide-react';
import { useNerveCenter } from '../Datamap';
import { relTime } from '../shared/constants';
import styles from '../DataMap.module.css';

export default function ActionPanel() {
  const { pipelineData } = useNerveCenter();
  // For now derive "actions" from pipeline failures and anomalies
  // In production this would come from a dedicated actions API
  const pending = pipelineData.filter(e => e.status === 'failed' || e.metadata?.perception?.toLowerCase().includes('anomal')).slice(0, 10);

  return (
    <div style={{ padding: 12, height: '100%', overflow: 'auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
        <Shield size={12} color="var(--primary)" />
        <span style={{ fontSize: 11, fontWeight: 650 }}>Judgment Calls</span>
        <span className={`${styles.p} ${styles.pMute}`}>{pending.length}</span>
      </div>
      {pending.length === 0 && <div style={{ textAlign: 'center', padding: 20, fontSize: 11, color: 'var(--text-color-secondary)' }}><CheckCircle2 size={20} style={{ opacity: 0.2, marginBottom: 6 }} /><br />No pending actions. System operating autonomously.</div>}
      {pending.map(e => (
        <div key={e.id} style={{ border: '1px solid var(--border-color-light)', borderRadius: 6, padding: '8px 10px', marginBottom: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
            {e.status === 'failed' ? <XCircle size={11} color="#ef4444" /> : <AlertTriangle size={11} color="#f59e0b" />}
            <span style={{ fontSize: 10, fontWeight: 600 }}>{e.metadata?.perception || `Signal ${e.signal_id.slice(0, 8)}`}</span>
          </div>
          {e.metadata?.error && <div style={{ fontSize: 9, color: '#ef4444', marginBottom: 4 }}>{e.metadata.error}</div>}
          <div style={{ display: 'flex', gap: 4 }}>
            <button className={`${styles.p} ${styles.pOk}`} style={{ cursor: 'pointer', border: 'none' }}>✓ Retry</button>
            <button className={`${styles.p} ${styles.pErr}`} style={{ cursor: 'pointer', border: 'none' }}>✕ Dismiss</button>
            <span style={{ fontSize: 8, color: 'var(--text-color-secondary)', marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 2 }}><Clock size={7} />{relTime(e.started_at)}</span>
          </div>
        </div>
      ))}
      <div style={{ marginTop: 12, padding: 8, background: 'var(--input-bg-color)', borderRadius: 6, fontSize: 9, color: 'var(--text-color-secondary)', lineHeight: 1.5 }}>
        <strong>Action Tiers:</strong> T0=Auto · T1=Inform · T2=Suggest · T3=Require approval
      </div>
    </div>
  );
}