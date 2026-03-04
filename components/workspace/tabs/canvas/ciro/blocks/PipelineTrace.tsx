// blocks/PipelineTrace.tsx — Workflow pipeline visualization
// Shows when workflow_trigger completes with node-level results.
// Horizontal chain of nodes with status, duration, data flow.
'use client';

import React from 'react';
import styles from './blocks.module.css';

export interface PipelineNode {
  name: string;
  strategy: 'twin' | 'llm' | 'external';
  status: 'success' | 'failed' | 'skipped';
  durationMs?: number;
  outputKeys?: string[];
}

interface PipelineTraceProps {
  workflowName: string;
  nodes: PipelineNode[];
  totalDurationMs?: number;
}

const STRATEGY_COLOR: Record<string, string> = {
  twin: '#60a5fa',
  llm: '#a78bfa',
  external: '#fb923c',
};

export default function PipelineTrace({
  workflowName, nodes, totalDurationMs,
}: PipelineTraceProps) {
  if (!nodes || nodes.length === 0) return null;

  const succeeded = nodes.filter(n => n.status === 'success').length;

  return (
    <div className={styles.pipeline}>
      <div className={styles.pipelineHeader}>
        <span className={styles.pipelineIcon}>⚡</span>
        <span className={styles.pipelineTitle}>{workflowName}</span>
        <span className={styles.pipelineMeta}>
          {succeeded}/{nodes.length} nodes
          {totalDurationMs != null && ` · ${totalDurationMs}ms`}
        </span>
      </div>
      <div className={styles.pipelineChain}>
        {nodes.map((node, i) => {
          const color = STRATEGY_COLOR[node.strategy] || '#94a3b8';
          return (
            <React.Fragment key={i}>
              {i > 0 && <div className={styles.pipelineArrow}>→</div>}
              <div className={`${styles.pipelineNode} ${
                node.status === 'failed' ? styles.pipelineNodeFailed
                  : node.status === 'skipped' ? styles.pipelineNodeSkipped : ''
              }`}>
                <div className={styles.pipelineNodeDot} style={{
                  background: node.status === 'success' ? color
                    : node.status === 'failed' ? 'var(--ciro-danger)'
                    : 'var(--ciro-text-4)',
                }} />
                <div className={styles.pipelineNodeName}>{node.name}</div>
                <div className={styles.pipelineNodeMeta}>
                  <span style={{ color }}>{node.strategy}</span>
                  {node.durationMs != null && (
                    <span>{node.durationMs}ms</span>
                  )}
                </div>
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}