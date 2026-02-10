// components/dashboard/map/panels/TerminalPanel.tsx — AI Terminal (Cortex direct interface)
'use client';
import React, { useState, useRef, useEffect } from 'react';
import { Send, Brain, Loader2 } from 'lucide-react';
import { useNerveCenter } from '../Datamap';
import styles from '../DataMap.module.css';

interface Msg { role: 'user' | 'ai' | 'system'; text: string; ts: string; }

export default function TerminalPanel() {
  const { graphData, pipelineHealth, refresh, setActiveView, openPanel } = useNerveCenter();
  const [msgs, setMsgs] = useState<Msg[]>([{ role: 'system', text: 'Cortex Terminal ready. Ask about your data, trigger analysis, or explore the graph.', ts: new Date().toISOString() }]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs]);

  const send = async () => {
    if (!input.trim() || loading) return;
    const q = input.trim();
    setInput('');
    setMsgs(m => [...m, { role: 'user', text: q, ts: new Date().toISOString() }]);
    setLoading(true);

    // Local command processing (no API call needed for navigation/info)
    const lq = q.toLowerCase();
    let response = '';

    if (lq.includes('status') || lq.includes('health')) {
      response = `Pipeline: ${pipelineHealth.activeJobs} active, ${pipelineHealth.completedToday} completed today, ${pipelineHealth.failedToday} failed. Avg processing: ${Math.round(pipelineHealth.avgProcessingMs)}ms.`;
    } else if (lq.includes('objects') || lq.includes('graph')) {
      const objs = graphData?.objects || [];
      const types = [...new Set(objs.map(o => o.type_id))];
      response = `Graph contains ${objs.length} objects across ${types.length} types: ${types.join(', ')}. ${graphData?.links.length || 0} links, ${graphData?.patterns.length || 0} active patterns.`;
    } else if (lq.includes('show') && lq.includes('vertex')) {
      setActiveView('vertex'); response = 'Switched to Vertex view.';
    } else if (lq.includes('show') && lq.includes('explorer')) {
      setActiveView('explorer'); response = 'Switched to Object Explorer.';
    } else if (lq.includes('show') && lq.includes('signal')) {
      setActiveView('signals'); response = 'Switched to Signal Map.';
    } else if (lq.includes('refresh')) {
      refresh(); response = 'Refreshing all data…';
    } else if (lq.includes('patterns') || lq.includes('anomal')) {
      const pats = graphData?.patterns || [];
      if (pats.length === 0) response = 'No active patterns detected yet.';
      else response = `${pats.length} active patterns:\n${pats.slice(0, 5).map(p => `• ${p.type}: ${p.description} (${Math.round(p.confidence * 100)}%)`).join('\n')}`;
    } else if (lq.includes('help')) {
      response = 'Available commands:\n• "status" — Pipeline health\n• "objects" — Graph summary\n• "patterns" — Active patterns\n• "show vertex/explorer/signals" — Switch view\n• "refresh" — Reload data\n• Ask any question about your data';
    } else {
      response = `I understand you're asking about "${q}". In full implementation, this would query the Cortex AI with your graph context. For now, try "help" for available commands.`;
    }

    setTimeout(() => {
      setMsgs(m => [...m, { role: 'ai', text: response, ts: new Date().toISOString() }]);
      setLoading(false);
    }, 300);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ flex: 1, overflow: 'auto', padding: 8 }}>
        {msgs.map((m, i) => (
          <div key={i} style={{ marginBottom: 8, display: 'flex', gap: 6 }}>
            {m.role === 'ai' && <Brain size={12} style={{ color: 'var(--primary)', flexShrink: 0, marginTop: 2 }} />}
            <div style={{
              fontSize: 10, lineHeight: 1.5, padding: '5px 8px', borderRadius: 6, maxWidth: '90%',
              background: m.role === 'user' ? 'rgba(var(--primary-rgb,0,122,255),0.1)' : m.role === 'system' ? 'var(--input-bg-color)' : 'transparent',
              color: m.role === 'system' ? 'var(--text-color-secondary)' : 'inherit',
              marginLeft: m.role === 'user' ? 'auto' : 0,
              whiteSpace: 'pre-wrap',
            }}>{m.text}</div>
          </div>
        ))}
        {loading && <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, color: 'var(--text-color-secondary)' }}><Loader2 size={10} className={styles.loadPulse} /> Thinking…</div>}
        <div ref={endRef} />
      </div>
      <div style={{ padding: '6px 8px', borderTop: '1px solid var(--border-color-light)', display: 'flex', gap: 4 }}>
        <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') send(); }}
          placeholder="Ask the Cortex…" style={{ flex: 1, border: '1px solid var(--border-color-light)', borderRadius: 5, padding: '4px 8px', fontSize: 10, background: 'var(--input-bg-color)', color: 'inherit', outline: 'none', fontFamily: 'inherit' }} />
        <button onClick={send} disabled={loading || !input.trim()} style={{ border: 'none', background: 'var(--primary,#007AFF)', color: '#fff', borderRadius: 5, width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', opacity: loading || !input.trim() ? 0.4 : 1 }}><Send size={11} /></button>
      </div>
    </div>
  );
}