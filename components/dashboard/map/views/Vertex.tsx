// components/dashboard/map/views/Vertex.tsx
'use client';
import React, { useState, useMemo, useEffect } from 'react';
import ReactFlow, { Background, MiniMap, useNodesState, useEdgesState, BackgroundVariant, type NodeMouseHandler } from 'reactflow';
import 'reactflow/dist/style.css';
import { User, Building2, Package, MapPin, Calendar, FileText, CreditCard, FolderKanban, Link2 } from 'lucide-react';
import { useNerveCenter } from '../Datamap';
import { objColor, trunc } from '../shared/constants';
import type { ObjectData, ObjectLink } from '../shared/types';
import styles from '../DataMap.module.css';

const ICONS: Record<string, React.ReactNode> = { person: <User size={13} />, organization: <Building2 size={13} />, product: <Package size={13} />, location: <MapPin size={13} />, event: <Calendar size={13} />, document: <FileText size={13} />, transaction: <CreditCard size={13} />, project: <FolderKanban size={13} /> };

function ObjNode({ data }: { data: any }) {
  const o = data.obj as ObjectData;
  const c = objColor(o.type_id);
  return (
    <div style={{ width: 150, padding: 8, background: 'var(--card-bg-light)', border: `1.5px solid ${data.sel ? c : 'var(--border-color-light)'}`, borderRadius: 8, cursor: 'pointer', boxShadow: data.sel ? `0 0 0 2px ${c}35` : '0 1px 3px rgba(0,0,0,0.04)', transition: 'all 0.12s' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 3 }}>
        <div style={{ width: 20, height: 20, borderRadius: 5, display: 'flex', alignItems: 'center', justifyContent: 'center', background: `${c}12`, color: c }}>{ICONS[o.type_id] || <Package size={11} />}</div>
        <span style={{ fontSize: 10, fontWeight: 620, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{trunc(o.name, 18)}</span>
      </div>
      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
        <span style={{ fontSize: 7, fontWeight: 600, padding: '0 4px', borderRadius: 3, background: `${c}10`, color: c }}>{o.type_id}</span>
        {data.lc > 0 && <span style={{ fontSize: 7, color: 'var(--text-color-secondary)', display: 'flex', alignItems: 'center', gap: 1 }}><Link2 size={6} />{data.lc}</span>}
      </div>
    </div>
  );
}

const nodeTypes = { obj: ObjNode };

export default function Vertex() {
  const { graphData, darkMode, openPanel, selectedObjectId, selectObject } = useNerveCenter();
  const [nodes, setNodes, onNC] = useNodesState([]);
  const [edges, setEdges, onEC] = useEdgesState([]);
  const [tf, setTf] = useState<string | null>(null);

  const objects = graphData?.objects || [];
  const links = graphData?.links || [];
  const types = useMemo(() => [...new Set(objects.map(o => o.type_id))].sort(), [objects]);

  useEffect(() => {
    let objs = tf ? objects.filter(o => o.type_id === tf) : objects;
    if (objs.length > 80) objs = objs.slice(0, 80);
    const set = new Set(objs.map(o => o.id));
    const lcMap = new Map<string, number>();
    links.forEach(l => { if (set.has(l.source_object_id)) lcMap.set(l.source_object_id, (lcMap.get(l.source_object_id) || 0) + 1); if (set.has(l.target_object_id)) lcMap.set(l.target_object_id, (lcMap.get(l.target_object_id) || 0) + 1); });
    const r = Math.max(250, objs.length * 18);
    setNodes(objs.map((o, i) => {
      const a = (i / objs.length) * Math.PI * 2;
      const mr = Math.max(...lcMap.values(), 1);
      const cr = r * (1 - (lcMap.get(o.id) || 0) / (mr + 1) * 0.35);
      return { id: o.id, type: 'obj', position: { x: Math.cos(a) * cr + r + 80, y: Math.sin(a) * cr + r + 80 }, data: { obj: o, sel: selectedObjectId === o.id, lc: lcMap.get(o.id) || 0 } };
    }));
    setEdges(links.filter(l => set.has(l.source_object_id) && set.has(l.target_object_id)).map((l, i) => ({
      id: `e${i}`, source: l.source_object_id, target: l.target_object_id,
      animated: l.strength > 0.7, style: { stroke: `rgba(99,102,241,${0.12 + l.strength * 0.3})`, strokeWidth: Math.max(1, l.strength * 2) },
    })));
  }, [objects, links, tf, selectedObjectId, setNodes, setEdges]);

  const onClick: NodeMouseHandler = (_, n) => { selectObject(n.id); openPanel('object-detail', n.id); };

  if (objects.length === 0) return <div className={styles.empty}><p>No graph data yet.</p></div>;

  return (
    <div className={styles.vContainer}>
      <div className={styles.vHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className={styles.vTitle}>Vertex — Knowledge Graph</span>
          <span className={`${styles.p} ${styles.pMute}`}>{objects.length} obj · {links.length} links</span>
        </div>
        <div style={{ display: 'flex', gap: 2 }}>
          <button onClick={() => setTf(null)} className={`${styles.p} ${!tf ? styles.pInfo : styles.pMute}`} style={{ cursor: 'pointer', border: 'none' }}>All</button>
          {types.map(t => <button key={t} onClick={() => setTf(tf === t ? null : t)} className={styles.p} style={{ cursor: 'pointer', border: 'none', background: tf === t ? `${objColor(t)}20` : undefined, color: tf === t ? objColor(t) : undefined }}>{t}</button>)}
        </div>
      </div>
      <div className={styles.vBody}>
        <ReactFlow nodes={nodes} edges={edges} onNodesChange={onNC} onEdgesChange={onEC} onNodeClick={onClick} onPaneClick={() => selectObject(null)}
          nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: 0.15 }} minZoom={0.08} maxZoom={4} proOptions={{ hideAttribution: true }} nodesDraggable nodesConnectable={false}>
          <Background variant={BackgroundVariant.Dots} gap={22} size={1} color={darkMode ? '#222' : '#e5e5ea'} />
          <MiniMap zoomable pannable style={{ backgroundColor: darkMode ? '#141414' : '#fff', border: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)'}`, borderRadius: 6 }} />
        </ReactFlow>
      </div>
    </div>
  );
}