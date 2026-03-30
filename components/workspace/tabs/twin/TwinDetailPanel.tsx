// components/workspace/tabs/twin/TwinDetailPanel.tsx
// Shared detail panel for inspecting Neo4j nodes.
// Used by TwinTab (main graph) and TwinNodeBrowser (preview).
'use client';

import React, { useState, useEffect } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { getDefaultLabelColor, getRelColor } from './hooks/useTwinGraph';
import type { TwinGraphNode, TwinGraphEdge, NodeLabelStyle, RelTypeStyle } from './hooks/useTwinGraph';
import styles from './twin.module.css';

interface DetailPanelProps {
  nodeId: string | null;
  dataMap: Map<string, TwinGraphNode>;
  onClose: () => void;
  labelStyles?: Map<string, NodeLabelStyle>;
}

export default function TwinDetailPanel({ nodeId, dataMap, onClose, labelStyles }: DetailPanelProps) {
  const [neoProps, setNeoProps] = useState<Record<string, any> | null>(null);
  const [neoRels, setNeoRels] = useState<{ direction: string; type: string; displayName: string; targetName: string; color: string }[]>([]);
  const [open, setOpen] = useState<Record<string, boolean>>({ identity: true, properties: true, linkTypes: true, relationships: true, system: false });
  const toggle = (key: string) => setOpen(prev => ({ ...prev, [key]: !prev[key] }));

  useEffect(() => {
    if (!nodeId) { setNeoProps(null); setNeoRels([]); return; }
    let cancelled = false;
    (async () => {
      try {
        // Detect ID format: Neo4j elementId (e.g. "4:abc:123") vs custom (UUID, obj:UUID)
        const isElementId = /^\d+:[0-9a-f-]+:\d+$/.test(nodeId);
        const rawId = nodeId.startsWith('obj:') ? nodeId.slice(4) : nodeId;

        // Build WHERE clause that works for both ID formats.
        // Always reference $userId to prevent the endpoint from auto-injecting
        // a userId filter on all node variables (which breaks cross-label matches).
        const whereClause = isElementId
          ? `elementId(n) = $eid AND ($userId IS NOT NULL)`
          : `n.id = $nid AND (n.userId = $userId OR n.id = $userId)`;
        const params: Record<string, any> = isElementId
          ? { eid: nodeId }
          : { nid: rawId };

        // Fetch node properties
        const propRes = await fetch('/api/model/twin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'cypher-query',
            query: `MATCH (n) WHERE ${whereClause} RETURN n`,
            params,
          }),
        });
        if (cancelled) return;
        if (propRes.ok) {
          const propData = await propRes.json();
          const graphNodes = propData.graphData?.nodes || [];
          if (graphNodes.length > 0) {
            const props = { ...graphNodes[0].properties };
            delete props.userId;
            if (props.propertiesJson && typeof props.propertiesJson === 'string') {
              try { Object.assign(props, JSON.parse(props.propertiesJson)); } catch {}
              delete props.propertiesJson;
            }
            setNeoProps(props);
          }
        }
        // Fetch relationships with displayName for real labels
        const relRes = await fetch('/api/model/twin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'cypher-query',
            query: `MATCH (n)-[r]-(other)
                    WHERE ${whereClause}
                    RETURN type(r) AS relType,
                           CASE WHEN r.displayName IS NOT NULL AND r.displayName <> ''
                                THEN r.displayName
                                WHEN r.name IS NOT NULL AND r.name <> ''
                                THEN r.name
                                WHEN r.linkTypeName IS NOT NULL AND r.linkTypeName <> ''
                                THEN r.linkTypeName
                                ELSE type(r) END AS displayName,
                           CASE WHEN startNode(r) = n THEN '\u2192' ELSE '\u2190' END AS direction,
                           coalesce(other.name, labels(other)[0]) AS targetName`,
            params,
          }),
        });
        if (cancelled) return;
        if (relRes.ok) {
          const relData = await relRes.json();
          setNeoRels((relData.rows || []).map((r: any) => ({
            direction: r.direction || '\u2192',
            type: r.relType || 'UNKNOWN',
            displayName: r.displayName || r.relType || 'UNKNOWN',
            targetName: r.targetName || '?',
            color: getRelColor(r.relType || ''),
          })));
        }
      } catch {
        if (!cancelled) { setNeoProps(null); setNeoRels([]); }
      }
    })();
    return () => { cancelled = true; };
  }, [nodeId]);

  if (!nodeId) return null;
  const raw = dataMap.get(nodeId); if (!raw) return null;
  const { displayName, label } = raw;
  const color = raw.properties?.color || labelStyles?.get(label)?.color || getDefaultLabelColor(label);
  const properties = neoProps || raw.properties;

  // Classify
  const isInstance = label === 'Object';
  const IDENTITY_KEYS = new Set(['name', 'pluralName', 'description', 'icon', 'color', 'primaryKeyColumn', 'titleColumn', 'status']);
  const INSTANCE_SYSTEM_KEYS = new Set(['id', 'objectTypeId', 'primaryKey', 'confidence', 'location']);
  const identity: [string, any][] = [];
  const schema: [string, any][] = [];
  const linkDefs: [string, any][] = [];
  const system: [string, any][] = [];

  for (const [k, v] of Object.entries(properties || {})) {
    if (k.startsWith('_') || k === 'userId' || v === null || v === undefined) continue;
    if (k.startsWith('prop_')) schema.push([k.slice(5), v]);
    else if (k.startsWith('link_')) linkDefs.push([k.slice(5), v]);
    else if (IDENTITY_KEYS.has(k)) identity.push([k, v]);
    else if (isInstance && !INSTANCE_SYSTEM_KEYS.has(k)) schema.push([k, v]);
    else system.push([k, v]);
  }

  const fmt = (v: any) => {
    if (typeof v === 'boolean') return String(v);
    if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString() : v.toFixed(4);
    if (typeof v === 'object') try { return JSON.stringify(v, null, 2); } catch { return String(v); }
    return String(v);
  };

  return (
    <div className={styles.detailPanel}>
      <div className={styles.detailHeader}>
        <div className={styles.detailDot} style={{ backgroundColor: color }} />
        <div className={styles.detailTitle}>{displayName}</div>
        <span className={styles.detailLabel} style={{ backgroundColor: `${color}20`, color, border: `1px solid ${color}40` }}>:{label}</span>
        <button className={styles.detailClose} onClick={onClose}>&times;</button>
      </div>
      <div className={styles.detailBody}>
        {identity.length > 0 && (
          <div className={styles.detailSection}>
            <button onClick={() => toggle('identity')} style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ transform: open.identity ? 'rotate(90deg)' : 'none', transition: 'transform 0.12s' }}><path d="M3 1l4 4-4 4" /></svg>
              <span className={styles.detailSectionTitle}>Identity ({identity.length})</span>
            </button>
            {open.identity && identity.map(([k, v]) => (
              <div className={styles.detailPropRow} key={k}>
                <span className={styles.detailPropKey}>{k}</span>
                <span className={styles.detailPropValue}>{fmt(v)}</span>
              </div>
            ))}
          </div>
        )}
        {schema.length > 0 && (
          <div className={styles.detailSection}>
            <button onClick={() => toggle('properties')} style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ transform: open.properties ? 'rotate(90deg)' : 'none', transition: 'transform 0.12s' }}><path d="M3 1l4 4-4 4" /></svg>
              <span className={styles.detailSectionTitle}>Properties ({schema.length})</span>
            </button>
            {open.properties && schema.map(([k, v]) => {
              const str = String(v);
              const isPK = str.includes('(PK)');
              const isTitle = str.includes('(Title)');
              const cleanValue = str.replace(' (PK)', '').replace(' (Title)', '');
              return (
                <div className={styles.detailPropRow} key={k}>
                  <span className={styles.detailPropKey} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {k}
                    {isPK && renderIconByName('key', 12, '#d4a017')}
                    {isTitle && renderIconByName('tag', 12, '#2d72d2')}
                  </span>
                  <span className={styles.detailPropValue}>{cleanValue}</span>
                </div>
              );
            })}
          </div>
        )}
        {linkDefs.length > 0 && (
          <div className={styles.detailSection}>
            <button onClick={() => toggle('linkTypes')} style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ transform: open.linkTypes ? 'rotate(90deg)' : 'none', transition: 'transform 0.12s' }}><path d="M3 1l4 4-4 4" /></svg>
              <span className={styles.detailSectionTitle}>Link Types ({linkDefs.length})</span>
            </button>
            {open.linkTypes && linkDefs.map(([k, v]) => (
              <div className={styles.detailPropRow} key={k}>
                <span className={styles.detailPropKey}>{k}</span>
                <span className={styles.detailPropValue}>{fmt(v)}</span>
              </div>
            ))}
          </div>
        )}
        {neoRels.length > 0 && (
          <div className={styles.detailSection}>
            <button onClick={() => toggle('relationships')} style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ transform: open.relationships ? 'rotate(90deg)' : 'none', transition: 'transform 0.12s' }}><path d="M3 1l4 4-4 4" /></svg>
              <span className={styles.detailSectionTitle}>Relationships ({neoRels.length})</span>
            </button>
            {open.relationships && neoRels.map((r, i) => (
              <div className={styles.detailEdge} key={i}>
                <span className={styles.detailEdgeDirection}>{r.direction}</span>
                <span className={styles.detailEdgeType} style={{ backgroundColor: `${r.color}18`, color: r.color, border: `1px solid ${r.color}30` }}>{r.displayName}</span>
                <span className={styles.detailEdgeTarget}>{r.targetName}</span>
              </div>
            ))}
          </div>
        )}
        {system.length > 0 && (
          <div className={styles.detailSection}>
            <button onClick={() => toggle('system')} style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit', opacity: 0.5 }}>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ transform: open.system ? 'rotate(90deg)' : 'none', transition: 'transform 0.12s' }}><path d="M3 1l4 4-4 4" /></svg>
              <span className={styles.detailSectionTitle} style={{ opacity: 1 }}>System ({system.length})</span>
            </button>
            {open.system && system.map(([k, v]) => (
              <div className={styles.detailPropRow} key={k}>
                <span className={styles.detailPropKey} style={{ opacity: 0.5 }}>{k}</span>
                <span className={styles.detailPropValue} style={{ opacity: 0.5, fontSize: 11 }}>{fmt(v)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
