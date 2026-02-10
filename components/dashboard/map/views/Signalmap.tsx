// components/dashboard/map/views/SignalMap.tsx
'use client';
import React, { useState, useCallback, useMemo, useEffect } from 'react';
import ReactFlow, { Background, MiniMap, useNodesState, useEdgesState, BackgroundVariant, type NodeMouseHandler } from 'reactflow';
import 'reactflow/dist/style.css';
import { Layers, BarChart3, Clock, FileText, Mail, Globe, ShoppingCart, MessageSquare, Database, Zap, Box } from 'lucide-react';
import { useNerveCenter } from '../Datamap';
import { catColor, serviceIcon, relTime, CATEGORY_COLORS } from '../shared/constants';
import type { SourceNode, Connection } from '../shared/types';
import styles from '../DataMap.module.css';

const CAT_LABELS: Record<string, string> = { DOCUMENT: 'Docs', EMAIL: 'Email', WEB: 'Web', ECOMMERCE: 'Shop', COMMUNICATION: 'Comm', DATABASE: 'DB', API: 'API', UNCATEGORIZED: 'Other' };

function SrcNode({ data }: { data: any }) {
  const s = data.source as SourceNode;
  const c = catColor(s.category);
  const si = serviceIcon(s.source_table);
  const name = s.source_table.replace(/^(notion_|drive_|box_|cloudflare_|hubspot_|figma_|oracle_|mysql_|postgresql_|supabase_|dynamodb_|sqlserver_|gmail_|shopify_|slack_|outlook_|meta_|discord_)/, '').replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
  return (
    <div style={{ width: 220, padding: 10, background: 'var(--card-bg-light)', border: `1.5px solid ${data.sel ? c : 'var(--border-color-light)'}`, borderRadius: 10, cursor: 'pointer', position: 'relative', overflow: 'hidden', boxShadow: data.sel ? `0 0 0 2px ${c}40` : '0 1px 4px rgba(0,0,0,0.04)', transition: 'all 0.15s' }}>
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, background: c, opacity: Math.min(1, s.avg_richness / 8) }} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 6 }}>
        <div style={{ width: 26, height: 26, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', background: `${c}12`, color: c, fontSize: 13, flexShrink: 0 }}>{si || '◆'}</div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 11, fontWeight: 620, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</div>
          <div style={{ fontSize: 8, opacity: 0.5, fontFamily: "'SF Mono', monospace" }}>{s.source_table}</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, fontSize: 9, color: 'var(--text-color-secondary)' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}><Layers size={9} />{s.signal_count}</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}><BarChart3 size={9} />{s.avg_richness}/10</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}><Clock size={9} />{relTime(s.last_updated)}</span>
      </div>
    </div>
  );
}

const nodeTypes = { src: SrcNode };

export default function SignalMap() {
  const { mapData, darkMode, openPanel } = useNerveCenter();
  const [nodes, setNodes, onNC] = useNodesState([]);
  const [edges, setEdges, onEC] = useEdgesState([]);
  const [selTable, setSelTable] = useState<string | null>(null);
  const [catFilter, setCatFilter] = useState<string | null>(null);

  const data = mapData;
  const cats = useMemo(() => data ? [...new Set(data.nodes.map(n => n.category))].sort() : [], [data]);

  useEffect(() => {
    if (!data) return;
    let f = data.nodes;
    if (catFilter) f = f.filter(n => n.category === catFilter);
    const cols = Math.max(3, Math.ceil(Math.sqrt(f.length)));
    setNodes(f.map((s, i) => ({
      id: s.source_table, type: 'src',
      position: { x: (i % cols) * 280 + Math.sin(i * 7.3) * 20 + 60, y: Math.floor(i / cols) * 180 + Math.cos(i * 5.1) * 12 + 60 },
      data: { source: s, sel: selTable === s.source_table },
    })));
    const ts = new Set(f.map(n => n.source_table));
    setEdges(data.connections.filter(c => ts.has(c.from) && ts.has(c.to)).map((c, i) => ({
      id: `e${i}`, source: c.from, target: c.to, animated: c.count > 2,
      style: { stroke: '#6366f125', strokeWidth: Math.min(2.5, 1 + c.count * 0.4) },
    })));
  }, [data, catFilter, selTable, setNodes, setEdges]);

  const onNodeClick: NodeMouseHandler = useCallback((_, n) => setSelTable(selTable === n.id ? null : n.id), [selTable]);

  if (!data || data.nodes.length === 0) return <div className={styles.empty}><p>No signals yet. Connect integrations to populate.</p></div>;

  return (
    <div className={styles.vContainer}>
      <div className={styles.vHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className={styles.vTitle}>Signal Map</span>
          <span className={`${styles.p} ${styles.pMute}`}>{data.total_sources} sources</span>
        </div>
        <div style={{ display: 'flex', gap: 3 }}>
          <button onClick={() => setCatFilter(null)} className={`${styles.p} ${!catFilter ? styles.pInfo : styles.pMute}`} style={{ cursor: 'pointer', border: 'none' }}>All</button>
          {cats.map(c => <button key={c} onClick={() => setCatFilter(catFilter === c ? null : c)} className={styles.p} style={{ cursor: 'pointer', border: 'none', background: catFilter === c ? `${catColor(c)}20` : undefined, color: catFilter === c ? catColor(c) : undefined }}>{CAT_LABELS[c] || c}</button>)}
        </div>
      </div>
      <div className={styles.vBody}>
        <ReactFlow nodes={nodes} edges={edges} onNodesChange={onNC} onEdgesChange={onEC} onNodeClick={onNodeClick} onPaneClick={() => setSelTable(null)}
          nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: 0.25 }} minZoom={0.12} maxZoom={3}
          proOptions={{ hideAttribution: true }} nodesDraggable nodesConnectable={false}>
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} color={darkMode ? '#222' : '#e5e5ea'} />
          <MiniMap zoomable pannable style={{ backgroundColor: darkMode ? '#141414' : '#fff', border: `1px solid ${darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)'}`, borderRadius: 6 }} />
        </ReactFlow>
      </div>
    </div>
  );
}