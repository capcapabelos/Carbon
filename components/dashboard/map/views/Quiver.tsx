// components/dashboard/map/views/Quiver.tsx
'use client';
import React, { useMemo } from 'react';
import { TrendingUp, TrendingDown, Minus, Activity, Calendar } from 'lucide-react';
import { useNerveCenter } from '../Datamap';
import { objColor } from '../shared/constants';
import styles from '../DataMap.module.css';

export default function Quiver() {
  const { graphData } = useNerveCenter();
  const objects = graphData?.objects || [];
  const timeline = useMemo(() => {
    const m = new Map<string, { date: string; created: number; updated: number }>();
    objects.forEach(o => { const d = o.created_at.split('T')[0]; if (!m.has(d)) m.set(d, { date: d, created: 0, updated: 0 }); m.get(d)!.created++; const u = o.updated_at.split('T')[0]; if (u !== d) { if (!m.has(u)) m.set(u, { date: u, created: 0, updated: 0 }); m.get(u)!.updated++; } });
    return [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [objects]);
  const types = useMemo(() => [...new Set(objects.map(o => o.type_id))].sort(), [objects]);
  const mx = Math.max(...timeline.map(d => d.created + d.updated), 1);
  const trend = timeline.length >= 2 ? timeline[timeline.length - 1].created - timeline[timeline.length - 2].created : 0;
  if (objects.length === 0) return <div className={styles.empty}><p>No time-series data yet</p></div>;
  return (
    <div className={styles.vContainer}>
      <div className={styles.vHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className={styles.vTitle}>Quiver</span><span className={`${styles.p} ${styles.pMute}`}>{timeline.length} days</span></div>
        <div>{trend > 0 && <span className={`${styles.p} ${styles.pOk}`}><TrendingUp size={9} />+{trend}</span>}{trend < 0 && <span className={`${styles.p} ${styles.pErr}`}><TrendingDown size={9} />{trend}</span>}{trend === 0 && <span className={`${styles.p} ${styles.pMute}`}><Minus size={9} />Stable</span>}</div>
      </div>
      <div style={{ flex: 1, overflow: 'auto', padding: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: 6, marginBottom: 16 }}>
          {[['Objects', objects.length], ['Types', types.length], ['Days', timeline.length]].map(([l, v]) => (
            <div key={String(l)} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border-color-light)', background: 'var(--input-bg-color)' }}>
              <div style={{ fontSize: 8, fontWeight: 650, color: 'var(--text-color-secondary)', textTransform: 'uppercase', marginBottom: 3 }}>{l}</div>
              <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.03em' }}>{v}</div>
            </div>
          ))}
        </div>
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 9, fontWeight: 650, color: 'var(--text-color-secondary)', textTransform: 'uppercase', marginBottom: 8 }}>Activity</div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 60 }}>
            {timeline.slice(-30).map(d => { const t = d.created + d.updated; return <div key={d.date} style={{ flex: 1, height: Math.max(3, (t / mx) * 55), borderRadius: 2, background: 'var(--primary,#007AFF)', opacity: 0.2 + (t / mx) * 0.8 }} title={`${d.date}: ${d.created}c ${d.updated}u`} />; })}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 9, fontWeight: 650, color: 'var(--text-color-secondary)', textTransform: 'uppercase', marginBottom: 8 }}>Distribution</div>
          {types.map(t => { const n = objects.filter(o => o.type_id === t).length; const pct = objects.length > 0 ? (n / objects.length) * 100 : 0; const c = objColor(t); return (
            <div key={t} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span style={{ fontSize: 10, fontWeight: 550, width: 70 }}>{t}</span>
              <div style={{ flex: 1, height: 5, background: 'var(--input-bg-color)', borderRadius: 3 }}><div style={{ height: '100%', width: `${pct}%`, background: c, borderRadius: 3 }} /></div>
              <span style={{ fontSize: 9, width: 30, textAlign: 'right', color: 'var(--text-color-secondary)', fontFamily: 'monospace' }}>{n}</span>
            </div>
          ); })}
        </div>
      </div>
    </div>
  );
}