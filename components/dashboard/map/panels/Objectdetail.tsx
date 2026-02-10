// components/dashboard/map/panels/ObjectDetail.tsx — Object inspector panel
'use client';
import React from 'react';
import { Link2, Tag, Clock, User, Building2, Package } from 'lucide-react';
import { useNerveCenter } from '../Datamap';
import { objColor, relTime } from '../shared/constants';
import styles from '../DataMap.module.css';

const ICONS: Record<string, React.ReactNode> = { person: <User size={14} />, organization: <Building2 size={14} />, product: <Package size={14} /> };

export default function ObjectDetailPanel({ objectId }: { objectId: string }) {
  const { graphData, selectObject, openPanel } = useNerveCenter();
  const obj = graphData?.objects.find(o => o.id === objectId);
  const links = graphData?.links.filter(l => l.source_object_id === objectId || l.target_object_id === objectId) || [];
  if (!obj) return <div style={{ padding: 16, fontSize: 11, color: 'var(--text-color-secondary)' }}>Object not found</div>;
  const c = objColor(obj.type_id);

  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 12, height: '100%', overflow: 'auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ width: 28, height: 28, borderRadius: 7, display: 'flex', alignItems: 'center', justifyContent: 'center', background: `${c}15`, color: c }}>{ICONS[obj.type_id] || <Package size={14} />}</div>
        <div><div style={{ fontSize: 14, fontWeight: 650 }}>{obj.name}</div><div style={{ fontSize: 10, color: 'var(--text-color-secondary)' }}>{obj.type_id} · {obj.source_count} sources · <span className={styles.mono}>{Math.round(obj.confidence * 100)}%</span></div></div>
      </div>
      {obj.description && <div style={{ fontSize: 11, color: 'var(--text-color-secondary)', lineHeight: 1.5 }}>{obj.description}</div>}
      {/* Properties */}
      {Object.keys(obj.properties).length > 0 && <div>
        <div style={{ fontSize: 8, fontWeight: 650, color: 'var(--text-color-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 4 }}>Properties</div>
        {Object.entries(obj.properties).slice(0, 15).map(([k, v]) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', borderBottom: '1px solid var(--border-color-light)' }}>
            <span className={styles.mono} style={{ color: 'var(--text-color-secondary)' }}>{k}</span>
            <span className={styles.mono} style={{ maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{String(v)}</span>
          </div>
        ))}
      </div>}
      {/* Tags */}
      {obj.tags.length > 0 && <div>
        <div style={{ fontSize: 8, fontWeight: 650, color: 'var(--text-color-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 4 }}>Tags</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>{obj.tags.map((t, i) => <span key={i} className={`${styles.p} ${styles.pMute}`}><Tag size={7} />{t}</span>)}</div>
      </div>}
      {/* Links */}
      {links.length > 0 && <div>
        <div style={{ fontSize: 8, fontWeight: 650, color: 'var(--text-color-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 4 }}>Links ({links.length})</div>
        {links.slice(0, 12).map(l => {
          const otherId = l.source_object_id === objectId ? l.target_object_id : l.source_object_id;
          const otherName = l.source_object_id === objectId ? l.target_name : l.source_name;
          const other = graphData?.objects.find(o => o.id === otherId);
          return <div key={l.id} onClick={() => { selectObject(otherId); openPanel('object-detail', otherId); }} style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '3px 0', cursor: 'pointer' }}>
            <Link2 size={8} style={{ color: 'var(--text-color-secondary)' }} />
            <span style={{ fontSize: 10, fontWeight: 500, color: 'var(--primary)' }}>{otherName || other?.name || otherId.slice(0, 8)}</span>
            <span className={`${styles.p} ${styles.pMute}`} style={{ fontSize: 7, marginLeft: 'auto' }}>{l.relationship_type}</span>
          </div>;
        })}
      </div>}
      <div style={{ fontSize: 8, color: 'var(--text-color-secondary)', opacity: 0.4, marginTop: 'auto' }}><Clock size={8} /> Updated {relTime(obj.updated_at)} · ID {obj.id.slice(0, 12)}…</div>
    </div>
  );
}