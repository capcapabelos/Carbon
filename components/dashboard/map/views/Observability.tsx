// components/dashboard/map/views/Observability.tsx
'use client';
import React, { useState, useMemo } from 'react';
import { Brain, CheckCircle2, XCircle, Clock, Zap, ChevronDown, ChevronRight, Activity } from 'lucide-react';
import { useNerveCenter } from '../Datamap';
import { STATUS_COLORS, relTime } from '../shared/constants';
import styles from '../DataMap.module.css';

export default function Observability() {
  const { pipelineData, pipelineHealth, openPanel } = useNerveCenter();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [sf, setSf] = useState<string | null>(null);

  const execs = pipelineData;
  const filtered = useMemo(() => {
    let r = execs; if (sf) r = r.filter(e => e.status === sf);
    return r.sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());
  }, [execs, sf]);

  const statusCounts = useMemo(() => { const m: Record<string, number> = {}; execs.forEach(e => m[e.status] = (m[e.status] || 0) + 1); return m; }, [execs]);
  const capStats = useMemo(() => {
    const m = new Map<string, { n: number; ms: number; ok: number }>();
    execs.forEach(e => (e.metadata?.actions || []).forEach((a: any) => { const s = m.get(a.cap) || { n: 0, ms: 0, ok: 0 }; s.n++; s.ms += a.ms || 0; if (a.ok) s.ok++; m.set(a.cap, s); }));
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [execs]);

  return (
    <div className={styles.vContainer}>
      <div className={styles.vHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className={styles.vTitle}>Cortex Observability</span>
          <span className={`${styles.p} ${styles.pMute}`}>{execs.length} traces</span>
        </div>
      </div>
      <div style={{ flex: 1, overflow: 'auto' }}>
        {/* Health */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: 6, padding: '8px 10px', borderBottom: '1px solid var(--border-color-light)' }}>
          <HCard icon={<Activity size={13} />} label="Active" val={String(pipelineHealth.activeJobs)} color={pipelineHealth.activeJobs > 0 ? '#f59e0b' : '#10b981'} />
          <HCard icon={<CheckCircle2 size={13} />} label="Done" val={String(pipelineHealth.completedToday)} color="#10b981" />
          <HCard icon={<XCircle size={13} />} label="Failed" val={String(pipelineHealth.failedToday)} color={pipelineHealth.failedToday > 0 ? '#ef4444' : '#6b7280'} />
          <HCard icon={<Clock size={13} />} label="Avg" val={`${Math.round(pipelineHealth.avgProcessingMs)}ms`} color="#3b82f6" />
        </div>
        {/* Cap perf */}
        {capStats.length > 0 && (
          <div style={{ padding: '8px 10px', borderBottom: '1px solid var(--border-color-light)' }}>
            <div style={{ fontSize: 9, fontWeight: 650, color: 'var(--text-color-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 6 }}>Capabilities</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {capStats.slice(0, 10).map(([cap, s]) => { const rate = s.n > 0 ? s.ok / s.n : 0; return (
                <div key={cap} style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid var(--border-color-light)', background: 'var(--input-bg-color)', minWidth: 100 }}>
                  <div style={{ fontSize: 9, fontWeight: 620, marginBottom: 1 }}>{cap}</div>
                  <div style={{ display: 'flex', gap: 6, fontSize: 8, color: 'var(--text-color-secondary)' }}>
                    <span>×{s.n}</span>
                    <span style={{ color: rate > 0.9 ? '#10b981' : rate > 0.7 ? '#f59e0b' : '#ef4444' }}>{Math.round(rate * 100)}%</span>
                    <span>{s.n > 0 ? Math.round(s.ms / s.n) : 0}ms</span>
                  </div>
                  <div style={{ height: 2, background: 'var(--border-color-light)', borderRadius: 1, marginTop: 3 }}><div style={{ height: '100%', width: `${rate * 100}%`, background: rate > 0.9 ? '#10b981' : '#f59e0b', borderRadius: 1 }} /></div>
                </div>
              ); })}
            </div>
          </div>
        )}
        {/* Filters */}
        <div style={{ display: 'flex', gap: 3, padding: '6px 10px', borderBottom: '1px solid var(--border-color-light)' }}>
          <button onClick={() => setSf(null)} className={`${styles.p} ${!sf ? styles.pInfo : styles.pMute}`} style={{ cursor: 'pointer', border: 'none' }}>All</button>
          {Object.entries(statusCounts).map(([s, n]) => <button key={s} onClick={() => setSf(sf === s ? null : s)} className={styles.p} style={{ cursor: 'pointer', border: 'none', background: sf === s ? `${STATUS_COLORS[s] || '#6b7280'}20` : undefined, color: sf === s ? STATUS_COLORS[s] : undefined }}>{s} ({n})</button>)}
        </div>
        {/* Traces */}
        <div style={{ padding: '4px 6px' }}>
          {filtered.map(ex => {
            const open = expanded === ex.id;
            const acts = ex.metadata?.actions || [];
            const ok = acts.filter((a: any) => a.ok).length;
            const dur = ex.completed_at ? new Date(ex.completed_at).getTime() - new Date(ex.started_at).getTime() : null;
            return (
              <div key={ex.id} style={{ borderRadius: 6, border: '1px solid var(--border-color-light)', marginBottom: 3, overflow: 'hidden' }}>
                <div onClick={() => setExpanded(open ? null : ex.id)} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', cursor: 'pointer' }}>
                  {ex.status === 'completed' ? <CheckCircle2 size={12} color="#10b981" /> : ex.status === 'failed' ? <XCircle size={12} color="#ef4444" /> : <Clock size={12} color="#f59e0b" />}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 10, fontWeight: 550, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ex.metadata?.perception || `Signal ${ex.signal_id.slice(0, 8)}…`}</div>
                    <div style={{ fontSize: 8, color: 'var(--text-color-secondary)', display: 'flex', gap: 6 }}>
                      {acts.length > 0 && <span>{ok}/{acts.length} actions</span>}
                      {dur && <span>{dur}ms</span>}
                      <span>{relTime(ex.started_at)}</span>
                    </div>
                  </div>
                  {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                </div>
                {open && (
                  <div style={{ padding: '0 8px 8px', borderTop: '1px solid var(--border-color-light)' }}>
                    {ex.metadata?.perception && <ReasonBlock icon={<Brain size={8} />} label="Perception" text={ex.metadata.perception} />}
                    {ex.metadata?.reaction && <ReasonBlock icon={<Zap size={8} />} label="Reaction" text={ex.metadata.reaction} />}
                    {acts.length > 0 && <div style={{ marginTop: 6 }}><div style={{ fontSize: 8, fontWeight: 650, color: 'var(--text-color-secondary)', textTransform: 'uppercase', marginBottom: 4 }}>Actions</div>
                      {acts.map((a: any, i: number) => <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '2px 0', borderBottom: i < acts.length - 1 ? '1px solid var(--border-color-light)' : 'none' }}>
                        {a.ok ? <CheckCircle2 size={9} color="#10b981" /> : <XCircle size={9} color="#ef4444" />}
                        <span className={styles.mono} style={{ fontWeight: 550 }}>{a.cap}</span>
                        <span className={styles.mono} style={{ color: 'var(--text-color-secondary)', marginLeft: 'auto' }}>{a.ms}ms</span>
                      </div>)}
                    </div>}
                    <button onClick={() => openPanel('reasoning', ex)} style={{ marginTop: 6, fontSize: 9, color: 'var(--primary)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600 }}>View full reasoning →</button>
                  </div>
                )}
              </div>
            );
          })}
          {filtered.length === 0 && <div className={styles.empty}><p>No pipeline traces yet</p></div>}
        </div>
      </div>
    </div>
  );
}

function HCard({ icon, label, val, color }: { icon: React.ReactNode; label: string; val: string; color: string }) {
  return <div style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border-color-light)', background: 'var(--input-bg-color)', display: 'flex', alignItems: 'center', gap: 8 }}>
    <div style={{ color }}>{icon}</div>
    <div><div style={{ fontSize: 15, fontWeight: 700, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em' }}>{val}</div><div style={{ fontSize: 8, color: 'var(--text-color-secondary)', fontWeight: 550 }}>{label}</div></div>
  </div>;
}

function ReasonBlock({ icon, label, text }: { icon: React.ReactNode; label: string; text: string }) {
  return <div style={{ margin: '6px 0' }}>
    <div style={{ fontSize: 8, fontWeight: 650, color: 'var(--text-color-secondary)', textTransform: 'uppercase', marginBottom: 3, display: 'flex', alignItems: 'center', gap: 3 }}>{icon}{label}</div>
    <div style={{ fontSize: 9, background: 'var(--input-bg-color)', padding: '5px 7px', borderRadius: 5, lineHeight: 1.5 }}>{text}</div>
  </div>;
}