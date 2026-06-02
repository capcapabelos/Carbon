'use client';

// components/workspace/tabs/pipelines/PipelineExplainMenu.tsx
// ═══════════════════════════════════════════════════════════════════
// "Explain" (AIP) menu — floats below the toolbar while active. The
// target of the explanation is the LIVE canvas selection: the menu
// stays open while the user clicks around, so the selected node(s)
// (and the "Explain N node(s)" count) rotate as they pick a different
// artifact. Changing the selection re-arms the menu (clears any prior
// explanation).
//
// "Explain N node(s)" streams a plain-language explanation from
// POST /api/pipelines/<id>/explain (SSE) and writes it in progressively
// — focused on the selected artifact and its role among its neighbors.
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useState } from 'react';
import { X, Lightbulb, Clipboard, MousePointer2 } from 'lucide-react';
import styles from './pipelineExplainMenu.module.css';

interface Props {
  pipelineId: string;
  /** Live ids of selected canvas nodes — drives the action + re-arm. */
  selectedNodeIds: string[];
  onClose: () => void;
}

export default function PipelineExplainMenu({ pipelineId, selectedNodeIds, onClose }: Props) {
  const selectedCount = selectedNodeIds.length;
  const selKey = selectedNodeIds.join('|');
  const nodeLabel = selectedCount === 1 ? '1 node' : `${selectedCount} nodes`;

  const [explanation, setExplanation] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Re-arm when the selection changes — a prior explanation is stale
  // the moment the target rotates.
  useEffect(() => {
    setExplanation('');
    setError(null);
    setLoading(false);
    setCopied(false);
  }, [selKey]);

  const handleExplain = async () => {
    if (selectedCount === 0 || loading) return;
    setError(null);
    setExplanation('');
    setCopied(false);
    setLoading(true);
    try {
      const r = await fetch(`/api/pipelines/${pipelineId}/explain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodeIds: selectedNodeIds }),
      });
      if (!r.ok || !r.body) {
        const b = await r.json().catch(() => ({}));
        throw new Error(b?.message || `Explain failed (HTTP ${r.status})`);
      }
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let streamErr: string | null = null;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const chunks = buf.split('\n\n');
        buf = chunks.pop() ?? '';
        for (const chunk of chunks) {
          const line = chunk.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          let evt: any;
          try { evt = JSON.parse(line.slice(6)); } catch { continue; }
          if (evt.type === 'text') setExplanation((prev) => prev + evt.delta);
          else if (evt.type === 'error') streamErr = evt.message ?? 'Explain failed';
        }
      }
      if (streamErr) setError(streamErr);
    } catch (e: any) {
      setError(e?.message ?? 'Explain failed');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = () => {
    if (!explanation) return;
    navigator.clipboard?.writeText(explanation).then(
      () => { setCopied(true); setTimeout(() => setCopied(false), 1500); },
      () => {},
    );
  };

  const showResult = loading || !!explanation || !!error;

  return (
    <div className={styles.root} role="dialog" aria-label="Explain">
      <div className={styles.header}>
        <p className={styles.headerText}>
          Hold ctrl and click on a node to add or remove it from your selection.
        </p>
        <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Close">
          <X size={14} />
        </button>
      </div>

      {showResult ? (
        <div className={styles.result}>
          {error ? (
            <p className={styles.resultError}>{error}</p>
          ) : (
            <p className={styles.resultText}>
              {explanation}
              {loading && <span className={styles.caret} />}
            </p>
          )}
        </div>
      ) : (
        <div className={styles.dropZone}>
          <span className={styles.dropIcon}><MousePointer2 size={16} /></span>
          <p className={styles.dropTitle}>Select one or more nodes to get started</p>
          <p className={styles.dropHint}>
            Your selection must be connected, contain at least one transform node, and converge to a single output.
          </p>
        </div>
      )}

      <div className={styles.footer}>
        <button type="button" className={styles.accessLink}>What can the AI assistant access?</button>
        <div className={styles.footerActions}>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label="Copy explanation"
            onClick={handleCopy}
            disabled={!explanation}
            title={copied ? 'Copied' : 'Copy explanation'}
          >
            <Clipboard size={14} />
          </button>
          <button
            type="button"
            className={styles.explainBtn}
            disabled={selectedCount === 0 || loading}
            onClick={handleExplain}
          >
            <Lightbulb size={13} />
            {loading ? 'Explaining…' : `Explain ${nodeLabel}`}
          </button>
        </div>
      </div>
    </div>
  );
}
