// components/dashboard/map/views/Gaia.tsx — Geospatial (placeholder that shows location objects)
'use client';
import React from 'react';
import { MapPin, Globe } from 'lucide-react';
import { useNerveCenter } from '../Datamap';
import { objColor } from '../shared/constants';
import styles from '../DataMap.module.css';

export default function Gaia() {
  const { graphData, openPanel, selectObject } = useNerveCenter();
  const locations = (graphData?.objects || []).filter(o => o.type_id === 'location' || o.properties?.latitude || o.properties?.address);
  if (locations.length === 0) return (
    <div className={styles.empty}><Globe size={32} style={{ opacity: 0.15 }} /><p>No geospatial data yet. Objects with location properties will appear on the map here.</p></div>
  );
  return (
    <div className={styles.vContainer}>
      <div className={styles.vHeader}><span className={styles.vTitle}>GAIA — Geospatial</span><span className={`${styles.p} ${styles.pMute}`}>{locations.length} locations</span></div>
      <div style={{ flex: 1, overflow: 'auto', padding: 12 }}>
        <div style={{ padding: 16, background: 'var(--input-bg-color)', borderRadius: 8, marginBottom: 12, textAlign: 'center', fontSize: 11, color: 'var(--text-color-secondary)' }}>
          <Globe size={20} style={{ opacity: 0.3, marginBottom: 6 }} /><br />Map visualization will render here when a mapping library (Mapbox/Leaflet) is integrated.<br />Below are your location-tagged objects.
        </div>
        {locations.map(o => (
          <div key={o.id} onClick={() => { selectObject(o.id); openPanel('object-detail', o.id); }} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderBottom: '1px solid var(--border-color-light)', cursor: 'pointer' }}>
            <MapPin size={12} color={objColor(o.type_id)} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 11, fontWeight: 550 }}>{o.name}</div>
              <div style={{ fontSize: 9, color: 'var(--text-color-secondary)' }}>{o.properties?.address || o.properties?.city || o.description || o.type_id}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}