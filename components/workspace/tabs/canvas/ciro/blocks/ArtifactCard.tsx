// blocks/ArtifactCard.tsx — Artifact renderer
// Renders structured results from Ciro's actions.
// Each artifact type gets its own compact visualization.
'use client';

import React from 'react';
import type { ArtifactData } from '../hooks/useCiroMind';
import styles from './blocks.module.css';

interface ArtifactCardProps {
  artifact: ArtifactData;
}

const IconActivity = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
  </svg>
);

const IconLayers = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <polygon points="12 2 2 7 12 12 22 7 12 2" />
    <polyline points="2 17 12 22 22 17" />
    <polyline points="2 12 12 17 22 12" />
  </svg>
);

export default function ArtifactCard({ artifact }: ArtifactCardProps) {
  switch (artifact.type) {
    case 'health_report':
      return <HealthReport data={artifact.data} />;
    case 'enrichment_result':
      return <EnrichmentResult title={artifact.title} data={artifact.data} />;
    case 'transformation_result':
      return <TransformResult title={artifact.title} data={artifact.data} />;
    case 'workflow_result':
      return <WorkflowResult title={artifact.title} data={artifact.data} />;
    default:
      return null;
  }
}

// ── Health Report ──

function HealthReport({ data }: { data: any }) {
  const entities = data?.entities || [];
  if (entities.length === 0) return null;

  return (
    <div className={styles.artifact}>
      <div className={styles.artifactHeader}>
        <IconActivity />
        <span>Workspace Health</span>
      </div>
      <div className={styles.artifactBody}>
        {entities.map((e: any) => {
          const pct = Math.round((e.health || 0) * 100);
          const color = pct >= 90 ? 'var(--ciro-success)'
            : pct >= 70 ? 'var(--ciro-warning)' : 'var(--ciro-danger)';
          return (
            <div key={e.name} className={styles.healthRow}>
              <span className={styles.healthName}>{e.name}</span>
              <div className={styles.healthBar}>
                <div className={styles.healthBarFill}
                  style={{ width: `${pct}%`, background: color }} />
              </div>
              <span className={styles.healthPct} style={{ color }}>{pct}%</span>
              {e.objects != null && (
                <span className={styles.healthCount}>
                  {e.objects.toLocaleString()}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Enrichment Result ──

function EnrichmentResult({ title, data }: { title: string; data: any }) {
  if (!data) return null;
  return (
    <div className={styles.artifact}>
      <div className={styles.artifactHeader}>
        <IconLayers />
        <span>{title}</span>
      </div>
      <div className={styles.artifactBody}>
        <StatRow label="Records enriched" value={`${data.enriched || 0}/${data.totalRecords || 0}`} />
        {data.written != null && <StatRow label="Written back" value={data.written} />}
        {data.failed > 0 && <StatRow label="Failed" value={data.failed} warn />}
      </div>
    </div>
  );
}

// ── Transform Result ──

function TransformResult({ title, data }: { title: string; data: any }) {
  if (!data) return null;
  return (
    <div className={styles.artifact}>
      <div className={styles.artifactHeader}>
        <IconLayers />
        <span>{title}</span>
      </div>
      <div className={styles.artifactBody}>
        <StatRow label="Processed" value={`${data.totalProcessed || 0}/${data.totalSelected || 0}`} />
        <StatRow label="Batches" value={data.batchesExecuted || 0} />
        {data.batchErrors > 0 && <StatRow label="Batch errors" value={data.batchErrors} warn />}
        {data.rollbackCypher && <StatRow label="Rollback" value="available" />}
      </div>
    </div>
  );
}

// ── Workflow Result ──

function WorkflowResult({ title, data }: { title: string; data: any }) {
  if (!data) return null;
  return (
    <div className={styles.artifact}>
      <div className={styles.artifactHeader}>
        <IconLayers />
        <span>{title}</span>
      </div>
      <div className={styles.artifactBody}>
        <StatRow label="Nodes executed" value={`${data.nodesSucceeded || 0}/${data.nodesExecuted || 0}`} />
        {data.pipelineDurationMs != null && (
          <StatRow label="Duration" value={`${data.pipelineDurationMs}ms`} />
        )}
        {data.pipelineSummary && (
          <div style={{
            fontSize: 11, color: 'var(--ciro-text-3)', padding: '4px 4px 2px',
            lineHeight: 1.4, fontFamily: 'monospace',
          }}>
            {data.pipelineSummary}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Shared stat row ──

function StatRow({ label, value, warn }: { label: string; value: any; warn?: boolean }) {
  return (
    <div className={styles.resultStat}>
      <span className={styles.resultStatLabel}>{label}</span>
      <span className={styles.resultStatValue} style={warn ? { color: 'var(--ciro-warning)' } : undefined}>
        {String(value)}
      </span>
    </div>
  );
}