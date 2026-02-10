// components/dashboard/map/views/ObjectExplorer.tsx
'use client';
import React, { useState, useMemo } from 'react';
import { Search, User, Building2, Package, MapPin, Calendar, FileText, CreditCard, FolderKanban, Link2, Tag } from 'lucide-react';
import { useNerveCenter } from '../Datamap';
import { objColor, relTime, trunc } from '../shared/constants';
import styles from '../DataMap.module.css';

const ICONS: Record<string, React.ReactNode> = { person: <User size={12} />, organization: <Building2 size={12} />, product: <Package size={12} />, location: <MapPin size={12} />, event: <Calendar size={12} />, document: <FileText size={12} />, transaction: <CreditCard size={12} />, project: <FolderKanban size={12} /> };
type SF = 'name' | 'type_id' | 'confidence' | 'source_count' | 'updated_at';

export default function ObjectExplorer() {
  const { graphData, openPanel, selectedObjectId, selectObject } = useNerveCenter();
  const [tf, setTf] = useState<string | null>(null);
  const [sf, setSf] = useState<SF>('updated_at');
  const [sd, setSd] = useState<'asc' | 'desc'>('desc');
  const [q, setQ] = useState('');

  const objects = graphData?.objects || [];
  const links = graphData?.links || [];
  const types = useMemo(() => [...new Set(objects.map(o => o.type_id))].sort(), [objects]);
  const lc = useMemo(() => { const m = new Map<string, number>(); links.forEach(l => { m.set(l.source_object_id, (m.get(l.source_object_id) || 0) + 1); m.set(l.target_object_id, (m.get(l.target_object_id) || 0) + 1); }); return m; }, [links]);

  const filtered = useMemo(() => {
    let r = objects;
    if (q) { const lq = q.toLowerCase(); r = r.filter(o => o.name.toLowerCase().includes(lq) || o.type_id.includes(lq) || o.tags.some(t => t.toLowerCase().includes(lq))); }
    if (tf) r = r.filter(o => o.type_id === tf);
    return r.sort((a, b) => { let c = 0; if (sf === 'name') c = a.name.localeCompare(b.name); else if (sf === 'type_id') c = a.type_id.localeCompare(b.type_id); else if (sf === 'confidence') c = a.confidence - b.confidence; else if (sf === 'source_count') c = a.source_count - b.source_count; else c = new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime(); return sd === 'desc' ? -c : c; });
  }, [objects, q, tf, sf, sd]);

  const sort = (f: SF) => { if (sf === f) setSd(d => d === 'asc' ? 'desc' : 'asc'); else { setSf(f); setSd('desc'); } };

  if (objects.length === 0) return <div className={styles.empty}><p>No objects yet. Process signals through the Cortex.</p></div>;

  return (
    <div className={styles.vContainer}>
      <div className={styles.vHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className={styles.vTitle}>Object Explorer</span>
          <span className={`${styles.p} ${styles.pMute}`}>{filtered.length}/{objects.length}</span>
        </div>
        <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, height: 24, padding: '0 7px', background: 'var(--input-bg-color)', border: '1px solid var(--border-color-light)', borderRadius: 5 }}>
            <Search size={10} style={{ opacity: 0.4 }} />
            <input type="text" placeholder="Filter…" value={q} onChange={e => setQ(e.target.value)} style={{ border: 'none', background: 'transparent', outline: 'none', fontSize: 10, color: 'inherit', width: 80, fontFamily: 'inherit' }} />
          </div>
          <div style={{ display: 'flex', gap: 2 }}>
            <button onClick={() => setTf(null)} className={`${styles.p} ${!tf ? styles.pInfo : styles.pMute}`} style={{ cursor: 'pointer', border: 'none', fontSize: 8 }}>All</button>
            {types.map(t => <button key={t} onClick={() => setTf(tf === t ? null : t)} className={styles.p} style={{ cursor: 'pointer', border: 'none', fontSize: 8, background: tf === t ? `${objColor(t)}20` : undefined, color: tf === t ? objColor(t) : undefined }}>{t}</button>)}
          </div>
        </div>
      </div>
      <div className={styles.vBody}>
        <table className={styles.dt}>
          <thead><tr>
            <th onClick={() => sort('name')}>Name {sf === 'name' && (sd === 'asc' ? '↑' : '↓')}</th>
            <th onClick={() => sort('type_id')}>Type</th>
            <th>Links</th>
            <th>Tags</th>
            <th onClick={() => sort('confidence')}>Conf</th>
            <th onClick={() => sort('source_count')}>Src</th>
            <th onClick={() => sort('updated_at')}>Updated</th>
          </tr></thead>
          <tbody>
            {filtered.map(o => { const c = objColor(o.type_id); return (
              <tr key={o.id} onClick={() => { selectObject(o.id); openPanel('object-detail', o.id); }}
                style={{ background: selectedObjectId === o.id ? 'var(--input-bg-color)' : undefined }}>
                <td><div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <div style={{ width: 18, height: 18, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', background: `${c}12`, color: c }}>{ICONS[o.type_id] || <Package size={10} />}</div>
                  <span style={{ fontWeight: 550, fontSize: 11 }}>{trunc(o.name, 30)}</span>
                </div></td>
                <td><span className={styles.p} style={{ background: `${c}12`, color: c }}>{o.type_id}</span></td>
                <td>{lc.get(o.id) ? <span style={{ display: 'flex', alignItems: 'center', gap: 2, fontSize: 10, color: 'var(--text-color-secondary)' }}><Link2 size={8} />{lc.get(o.id)}</span> : <span style={{ opacity: 0.2 }}>—</span>}</td>
                <td><div style={{ display: 'flex', gap: 2 }}>{o.tags.slice(0, 2).map((t, i) => <span key={i} className={`${styles.p} ${styles.pMute}`} style={{ fontSize: 7 }}>{t}</span>)}{o.tags.length > 2 && <span style={{ fontSize: 7, opacity: 0.5 }}>+{o.tags.length - 2}</span>}</div></td>
                <td><span className={styles.mono} style={{ color: o.confidence > 0.8 ? '#10b981' : o.confidence > 0.5 ? '#f59e0b' : '#ef4444' }}>{Math.round(o.confidence * 100)}%</span></td>
                <td><span className={styles.mono}>{o.source_count}</span></td>
                <td><span style={{ fontSize: 10, color: 'var(--text-color-secondary)' }}>{relTime(o.updated_at)}</span></td>
              </tr>
            ); })}
          </tbody>
        </table>
      </div>
    </div>
  );
}