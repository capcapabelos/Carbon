// components/dashboard/map/panels/ReasoningChain.tsx — Cortex reasoning visualization
'use client';
import React from 'react';
import { Brain, Zap, CheckCircle2, XCircle, ArrowDown } from 'lucide-react';
import type { PipelineExecution } from '../shared/types';
import styles from '../DataMap.module.css';

export default function ReasoningPanel({ execution }: { execution: PipelineExecution }) {
  const acts = execution.metadata?.actions || [];
  const dur = execution.completed_at ? new Date(execution.completed_at).getTime() - new Date(execution.started_at).getTime() : null;
  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10, height: '100%', overflow: 'auto' }}>
      <div style={{ fontSize: 12, fontWeight: 650 }}>Reasoning Chain</div>
      <div style={{ fontSize: 9, color: 'var(--text-color-secondary)' }}>Signal: <span className={styles.mono}>{execution.signal_id}</span></div>
      {dur && <div style={{ fontSize: 9, color: 'var(--text-color-secondary)' }}>Total: {dur}ms · Status: {execution.status}</div>}

      {/* Perception */}
      {execution.metadata?.perception && <Step icon={<Brain size={10} />} label="PERCEPTION" color="#3b82f6" text={execution.metadata.perception} />}
      {execution.metadata?.perception && execution.metadata?.reaction && <div style={{ display: 'flex', justifyContent: 'center' }}><ArrowDown size={12} color="var(--text-color-secondary)" /></div>}
      {/* Reaction */}
      {execution.metadata?.reaction && <Step icon={<Zap size={10} />} label="REACTION" color="#f59e0b" text={execution.metadata.reaction} />}
      {/* Actions */}
      {acts.length > 0 && <>
        <div style={{ display: 'flex', justifyContent: 'center' }}><ArrowDown size={12} color="var(--text-color-secondary)" /></div>
        <div style={{ border: '1px solid var(--border-color-light)', borderRadius: 6, overflow: 'hidden' }}>
          <div style={{ padding: '5px 8px', background: 'var(--input-bg-color)', fontSize: 8, fontWeight: 650, color: 'var(--text-color-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>EXECUTION ({acts.filter((a: any) => a.ok).length}/{acts.length} OK)</div>
          {acts.map((a: any, i: number) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px', borderBottom: i < acts.length - 1 ? '1px solid var(--border-color-light)' : 'none' }}>
              {a.ok ? <CheckCircle2 size={10} color="#10b981" /> : <XCircle size={10} color="#ef4444" />}
              <span className={styles.mono} style={{ fontWeight: 600, flex: 1 }}>{a.cap}</span>
              <span className={styles.mono} style={{ color: 'var(--text-color-secondary)' }}>{a.ms}ms</span>
            </div>
          ))}
        </div>
      </>}
      {execution.metadata?.error && <div style={{ padding: '6px 8px', borderRadius: 5, background: 'rgba(239,68,68,0.08)', color: '#ef4444', fontSize: 10 }}>{execution.metadata.error}</div>}
    </div>
  );
}

function Step({ icon, label, color, text }: { icon: React.ReactNode; label: string; color: string; text: string }) {
  return <div style={{ border: `1px solid ${color}30`, borderRadius: 6, overflow: 'hidden' }}>
    <div style={{ padding: '4px 8px', background: `${color}08`, fontSize: 8, fontWeight: 650, color, textTransform: 'uppercase', letterSpacing: '0.04em', display: 'flex', alignItems: 'center', gap: 4 }}>{icon}{label}</div>
    <div style={{ padding: '6px 8px', fontSize: 10, lineHeight: 1.6 }}>{text}</div>
  </div>;
}