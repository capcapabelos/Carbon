// components/workspace/tabs/graphs/home/GraphQuery.tsx
// ═══════════════════════════════════════════════════════════════════
// Cypher query editor + NVL graph canvas for results.
// Dual mode: Cypher (manual) | AI (natural language → Cypher).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InteractiveNvlWrapper } from '@neo4j-nvl/react';
import type { default as NVLClass } from '@neo4j-nvl/base';
import type { Node as NvlNode, Relationship as NvlRelationship } from '@neo4j-nvl/base';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import m from './graphQuery.module.css';

// ── Types ───────────────────────────────────────────────────────

interface ResultNode {
  id: string;
  label: string;
  display: string;
  properties: Record<string, unknown>;
}

interface ResultEdge {
  id: string;
  label: string;
  sourceId: string;
  targetId: string;
}

interface QueryResult {
  nodes: ResultNode[];
  edges: ResultEdge[];
  hydrated?: boolean;
  error?: string;
}

interface Props {
  userId: string;
}

type Mode = 'cypher' | 'ai';

const LABEL_COLORS = [
  '#8ecda2', '#8b9dc3', '#f0a888', '#c8b0f0', '#f0d080',
  '#7ecce6', '#f0a0a8', '#c4d888', '#7ec8b8', '#e8a868',
];
const NODE_SIZE = 25;
const REL_COLOR = 'rgba(160, 170, 185, 0.45)';

const EXAMPLES = [
  'MATCH (n) RETURN n LIMIT 20',
  'MATCH (a)-[r]->(b) RETURN a, r, b LIMIT 20',
];

// ── Component ───────────────────────────────────────────────────

export default function GraphQuery({ userId }: Props) {
  const [mode, setMode] = useState<Mode>('cypher');
  const [cypher, setCypher] = useState('');
  const [result, setResult] = useState<QueryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const nvlRef = useRef<NVLClass | null>(null);

  // AI mode state
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);
  const [aiConfidence, setAiConfidence] = useState<string | null>(null);
  const [generatedCypher, setGeneratedCypher] = useState<string | null>(null);

  // Color per label
  const labelColorRef = useRef(new Map<string, string>());
  const colorForLabel = (label: string) => {
    if (!labelColorRef.current.has(label)) {
      labelColorRef.current.set(label, LABEL_COLORS[labelColorRef.current.size % LABEL_COLORS.length]);
    }
    return labelColorRef.current.get(label)!;
  };

  // ── Run Cypher ─────────────────────────────────────────────────

  const runCypher = useCallback(async (cypherText: string) => {
    if (!cypherText.trim()) return;
    setLoading(true);
    setResult(null);
    setElapsed(null);
    const t0 = performance.now();
    try {
      const res = await fetch('/api/graphs/explorer/cypher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, cypher: cypherText.trim() }),
      });
      const data = await res.json();
      setElapsed(Math.round(performance.now() - t0));
      setResult(data);
    } catch (err: any) {
      setElapsed(Math.round(performance.now() - t0));
      setResult({ nodes: [], edges: [], error: err?.message ?? 'Network error' });
    } finally {
      setLoading(false);
    }
  }, [userId]);

  // ── AI: text → Cypher → run ────────────────────────────────────

  const handleAiGenerate = useCallback(async () => {
    const q = cypher.trim();
    if (!q || loading) return;
    setLoading(true);
    setAiExplanation(null);
    setAiConfidence(null);
    setGeneratedCypher(null);
    setResult(null);

    try {
      const res = await fetch('/api/graphs/explorer/text2cypher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, question: q }),
      });
      const data = await res.json();

      if (data.error) {
        setResult({ nodes: [], edges: [], error: data.error });
        setLoading(false);
        return;
      }

      setGeneratedCypher(data.cypher);
      setAiExplanation(data.explanation || null);
      setAiConfidence(data.confidence || null);

      // Switch to Cypher mode with the generated query so user can edit/re-run
      setCypher(data.cypher);
      setMode('cypher');
      setLoading(false);
    } catch (err: any) {
      setResult({ nodes: [], edges: [], error: err?.message ?? 'Network error' });
      setLoading(false);
    }
  }, [cypher, loading, userId, runCypher]);

  // ── Unified run ────────────────────────────────────────────────

  const handleRun = useCallback(() => {
    if (mode === 'ai') handleAiGenerate();
    else runCypher(cypher);
  }, [mode, handleAiGenerate, runCypher, cypher]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); handleRun(); }
  }, [handleRun]);

  const switchMode = useCallback((newMode: Mode) => {
    if (newMode === mode) return;
    setMode(newMode);
    setCypher('');
    setResult(null);
    setAiExplanation(null);
    setAiConfidence(null);
    setGeneratedCypher(null);
    setTimeout(() => textareaRef.current?.focus(), 50);
  }, [mode]);

  const pickExample = useCallback((q: string) => {
    setCypher(q);
    setResult(null);
    setTimeout(() => textareaRef.current?.focus(), 50);
  }, []);

  // ── NVL data ───────────────────────────────────────────────────

  const hasGraph = result && !result.error && (result.nodes.length > 0 || result.edges.length > 0);

  const nvlNodes: NvlNode[] = useMemo(() => {
    if (!result?.nodes) return [];
    return result.nodes.map((n) => ({
      id: n.id, size: NODE_SIZE, color: colorForLabel(n.label), caption: n.display || n.label,
    } as NvlNode));
  }, [result?.nodes]);

  const nvlRels: NvlRelationship[] = useMemo(() => {
    if (!result?.edges || !result?.nodes) return [];
    const nodeIds = new Set(result.nodes.map((n) => n.id));
    return result.edges
      .filter((e) => nodeIds.has(e.sourceId) && nodeIds.has(e.targetId))
      .map((e) => ({
        id: e.id, from: e.sourceId, to: e.targetId, caption: e.label, color: REL_COLOR, width: 1,
      } as NvlRelationship));
  }, [result?.edges, result?.nodes]);

  useEffect(() => {
    if (nvlNodes.length > 0) {
      setTimeout(() => { try { nvlRef.current?.fit(nvlNodes.map((n) => n.id)); } catch {} }, 400);
    }
  }, [nvlNodes]);

  // ── Render ─────────────────────────────────────────────────────

  return (
    <div className={m.root}>
      {/* ── Header with mode switch ── */}
      <div className={m.header}>
        <div className={m.modeSwitch}>
          <button
            type="button"
            className={`${m.modeBtn} ${mode === 'cypher' ? m.modeBtnActive : ''}`}
            onClick={() => switchMode('cypher')}
          >
            {renderIconByName('code', 12, 'currentColor')} Cypher
          </button>
          <button
            type="button"
            className={`${m.modeBtn} ${mode === 'ai' ? m.modeBtnActive : ''}`}
            onClick={() => switchMode('ai')}
          >
            {renderIconByName('lightning', 12, 'currentColor')} AI
          </button>
        </div>
        <span className={m.badge}>Kuzu</span>
      </div>

      {/* ── Editor ── */}
      <div className={m.editorWrap}>
        <div className={m.editorToolbar}>
          <span className={m.editorLabel}>
            {mode === 'ai' ? 'Ask in natural language' : 'Cypher'}
          </span>
          {cypher.trim() && (
            <button type="button" className={m.clearBtn} onClick={() => { setCypher(''); setResult(null); setGeneratedCypher(null); setAiExplanation(null); }}>
              Clear
            </button>
          )}
          <button type="button" className={m.runBtn} disabled={!cypher.trim() || loading} onClick={handleRun}>
            {loading ? <span className={m.spinner} /> : (
              <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
                <path d="M4 2.5v11l9-5.5L4 2.5z" />
              </svg>
            )}
            {mode === 'ai' ? 'Generate & Run' : 'Run'}
          </button>
        </div>
        <textarea
          ref={textareaRef}
          className={m.textarea}
          value={cypher}
          onChange={(e) => setCypher(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={mode === 'ai'
            ? 'Show me all animals connected to carnivore diets…'
            : 'MATCH (a:Animal)-[r]->(b) RETURN a, r, b LIMIT 20'
          }
          spellCheck={false}
        />
      </div>

      {/* ── AI explanation + generated Cypher ── */}
      {generatedCypher && (
        <div className={m.aiBar}>
          <div className={m.aiBarTop}>
            {renderIconByName('lightning', 12, '#b48ae0')}
            <span className={m.aiBarExplanation}>{aiExplanation}</span>
            {aiConfidence && (
              <span className={`${m.aiBarConfidence} ${m[`aiConf_${aiConfidence}`] ?? ''}`}>
                {aiConfidence}
              </span>
            )}
          </div>
          <code className={m.aiBarCypher}>{generatedCypher}</code>
        </div>
      )}

      {/* ── Error ── */}
      {result?.error && <div className={m.error}>{result.error}</div>}

      {/* ── Results meta bar ── */}
      {hasGraph && (
        <div className={m.resultsMeta}>
          <span className={`${m.resultsMetaBadge} ${m.resultsMetaNodes}`}>
            {result.nodes.length} nodes
          </span>
          <span className={`${m.resultsMetaBadge} ${m.resultsMetaEdges}`}>
            {result.edges.length} edges
          </span>
          {elapsed != null && (
            <span className={`${m.resultsMetaBadge} ${m.resultsMetaTime}`}>
              {elapsed}ms
            </span>
          )}
        </div>
      )}

      {/* ── NVL graph canvas ── */}
      {hasGraph && (
        <div className={m.canvasWrap}>
          <div className={m.canvasInner} onContextMenu={(e) => e.preventDefault()}>
            <InteractiveNvlWrapper
              ref={nvlRef}
              nodes={nvlNodes}
              rels={nvlRels}
              layout="forceDirected"
              nvlOptions={{
                initialZoom: 0.8, minZoom: 0.05, maxZoom: 4,
                allowDynamicMinZoom: true,
                renderer: nvlNodes.length > 200 ? 'webgl' : 'canvas',
                disableTelemetry: true, relationshipThreshold: 0.55,
              }}
              mouseEventCallbacks={{
                onPan: true, onZoom: true,
                onDrag: (nodes: NvlNode[]) => { for (const n of nodes) n.pinned = true; },
              }}
              nvlCallbacks={{ onLayoutDone: () => {} }}
            />
          </div>
        </div>
      )}

      {/* ── No results ── */}
      {result && !result.error && result.nodes.length === 0 && result.edges.length === 0 && (
        <div className={m.empty}><span className={m.emptyText}>No results</span></div>
      )}

      {/* ── Empty state ── */}
      {!result && !loading && (
        <div className={m.empty}>
          <span className={m.emptyText}>
            {mode === 'ai' ? 'Ask a question about your graph' : 'Write a Cypher query'}
          </span>
          <span className={m.emptyHint}>
            {mode === 'ai'
              ? 'Describe what you want to find in natural language. AI translates it to Cypher and runs it.'
              : 'Query your graph data using Cypher. Ctrl+Enter to run.'}
          </span>
          {mode === 'cypher' && (
            <div className={m.emptyExamples}>
              {EXAMPLES.map((q) => (
                <button key={q} type="button" className={m.exampleBtn} onClick={() => pickExample(q)}>
                  {q}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
