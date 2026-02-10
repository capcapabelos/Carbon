// components/dashboard/map/views/Contour.tsx — Visual cohort/funnel analysis
'use client';
import React, { useState, useMemo } from 'react';
import { Filter, ChevronRight, Plus, X, Sliders } from 'lucide-react';
import { useNerveCenter } from '../Datamap';
import { objColor } from '../shared/constants';
import styles from '../DataMap.module.css';

interface FilterStep { field: string; op: 'eq' | 'neq' | 'gt' | 'lt' | 'contains'; value: string; }

export default function Contour() {
  const { graphData, openPanel, selectObject } = useNerveCenter();
  const objects = graphData?.objects || [];
  const [filters, setFilters] = useState<FilterStep[]>([]);
  const fields = ['type_id', 'category', 'confidence', 'source_count', 'name'];

  const stages = useMemo(() => {
    const result: { label: string; count: number; pct: number }[] = [{ label: 'All objects', count: objects.length, pct: 100 }];
    let current = objects;
    for (const f of filters) {
      current = current.filter(o => {
        const val = f.field === 'name' ? o.name : f.field === 'type_id' ? o.type_id : f.field === 'category' ? (o.category || '') : f.field === 'confidence' ? o.confidence : o.source_count;
        if (f.op === 'eq') return String(val) === f.value;
        if (f.op === 'neq') return String(val) !== f.value;
        if (f.op === 'gt') return Number(val) > Number(f.value);
        if (f.op === 'lt') return Number(val) < Number(f.value);
        if (f.op === 'contains') return String(val).toLowerCase().includes(f.value.toLowerCase());
        return true;
      });
      result.push({ label: `${f.field} ${f.op} ${f.value}`, count: current.length, pct: objects.length > 0 ? Math.round((current.length / objects.length) * 100) : 0 });
    }
    return { stages: result, finalSet: current };
  }, [objects, filters]);

  const addFilter = () => setFilters([...filters, { field: 'type_id', op: 'eq', value: '' }]);
  const removeFilter = (i: number) => setFilters(filters.filter((_, j) => j !== i));
  const updateFilter = (i: number, upd: Partial<FilterStep>) => setFilters(filters.map((f, j) => j === i ? { ...f, ...upd } : f));

  if (objects.length === 0) return <div className={styles.empty}><p>No objects to analyze</p></div>;

  return (
    <div className={styles.vContainer}>
      <div className={styles.vHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className={styles.vTitle}>Contour — Cohort Analysis</span><span className={`${styles.p} ${styles.pMute}`}>{stages.finalSet.length}/{objects.length}</span></div>
        <button onClick={addFilter} className={`${styles.p} ${styles.pInfo}`} style={{ cursor: 'pointer', border: 'none', display: 'flex', alignItems: 'center', gap: 3 }}><Plus size={9} />Add filter</button>
      </div>
      <div style={{ flex: 1, overflow: 'auto', padding: 12 }}>
        {/* Filter steps */}
        {filters.map((f, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, padding: '6px 8px', border: '1px solid var(--border-color-light)', borderRadius: 6 }}>
            <Sliders size={11} style={{ color: 'var(--text-color-secondary)', flexShrink: 0 }} />
            <select value={f.field} onChange={e => updateFilter(i, { field: e.target.value })} style={{ fontSize: 10, background: 'var(--input-bg-color)', border: '1px solid var(--border-color-light)', borderRadius: 4, padding: '2px 4px', color: 'inherit', fontFamily: 'inherit' }}>
              {fields.map(fl => <option key={fl} value={fl}>{fl}</option>)}
            </select>
            <select value={f.op} onChange={e => updateFilter(i, { op: e.target.value as any })} style={{ fontSize: 10, background: 'var(--input-bg-color)', border: '1px solid var(--border-color-light)', borderRadius: 4, padding: '2px 4px', color: 'inherit' }}>
              <option value="eq">=</option><option value="neq">≠</option><option value="gt">&gt;</option><option value="lt">&lt;</option><option value="contains">∋</option>
            </select>
            <input value={f.value} onChange={e => updateFilter(i, { value: e.target.value })} placeholder="value" style={{ fontSize: 10, background: 'var(--input-bg-color)', border: '1px solid var(--border-color-light)', borderRadius: 4, padding: '2px 6px', color: 'inherit', width: 80, outline: 'none', fontFamily: 'inherit' }} />
            <button onClick={() => removeFilter(i)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--text-color-secondary)' }}><X size={11} /></button>
          </div>
        ))}
        {/* Funnel */}
        <div style={{ marginTop: 12 }}>
          {stages.stages.map((s, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              {i > 0 && <ChevronRight size={10} style={{ color: 'var(--text-color-secondary)' }} />}
              <div style={{ flex: 1 }}>
                <div style={{ height: 24, borderRadius: 4, background: 'var(--input-bg-color)', position: 'relative', overflow: 'hidden' }}>
                  <div style={{ height: '100%', width: `${s.pct}%`, background: i === 0 ? 'var(--primary,#007AFF)' : `hsl(${200 + i * 30},70%,50%)`, borderRadius: 4, opacity: 0.3, transition: 'width 0.3s' }} />
                  <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', padding: '0 8px', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 9, fontWeight: 550 }}>{s.label}</span>
                    <span style={{ fontSize: 9, fontWeight: 650 }}>{s.count} ({s.pct}%)</span>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
        {/* Result set */}
        {filters.length > 0 && stages.finalSet.length > 0 && (
          <div style={{ marginTop: 12, borderTop: '1px solid var(--border-color-light)', paddingTop: 8 }}>
            <div style={{ fontSize: 9, fontWeight: 650, color: 'var(--text-color-secondary)', textTransform: 'uppercase', marginBottom: 6 }}>Result set ({stages.finalSet.length})</div>
            {stages.finalSet.slice(0, 20).map(o => (
              <div key={o.id} onClick={() => { selectObject(o.id); openPanel('object-detail', o.id); }} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 0', cursor: 'pointer', fontSize: 10 }}>
                <div style={{ width: 6, height: 6, borderRadius: 2, background: objColor(o.type_id), flexShrink: 0 }} />
                <span style={{ fontWeight: 500 }}>{o.name}</span>
                <span className={styles.mono} style={{ color: 'var(--text-color-secondary)', marginLeft: 'auto' }}>{o.type_id}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}