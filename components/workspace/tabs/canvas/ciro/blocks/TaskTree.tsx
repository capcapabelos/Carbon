// blocks/TaskTree.tsx — Step execution tree
// Shows the action steps Ciro executed, like Claude's task view.
// Each step has: status icon, label, type tag, duration.
'use client';

import React, { useState } from 'react';
import type { TaskStep } from '../hooks/useCiroMind';
import styles from './blocks.module.css';

interface TaskTreeProps {
  tasks: TaskStep[];
}

// Step type → color + label
const TYPE_CONFIG: Record<string, { color: string; label: string }> = {
  cypher_read: { color: '#60a5fa', label: 'Query' },
  cypher_write: { color: '#f59e0b', label: 'Mutation' },
  llm_reasoning: { color: '#a78bfa', label: 'Reasoning' },
  llm_artifact: { color: '#c084fc', label: 'Artifact' },
  perception: { color: '#2dd4bf', label: 'Perception' },
  external_enrichment: { color: '#34d399', label: 'Enrichment' },
  data_transformation: { color: '#fb923c', label: 'Transform' },
  workflow_trigger: { color: '#818cf8', label: 'Workflow' },
  external: { color: '#94a3b8', label: 'External' },
};

const IconCheck = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="3" strokeLinecap="round">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const IconX = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="3" strokeLinecap="round">
    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

const IconShield = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
  </svg>
);

const IconLoader = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2">
    <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
  </svg>
);

const ChevronDown = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

export default function TaskTree({ tasks }: TaskTreeProps) {
  const [collapsed, setCollapsed] = useState(false);

  if (!tasks || tasks.length === 0) return null;

  const complete = tasks.filter(t => t.status === 'complete').length;
  const allDone = tasks.every(t => t.status === 'complete' || t.status === 'skipped');
  const hasFailed = tasks.some(t => t.status === 'failed');

  return (
    <div className={styles.taskTree}>
      <button className={styles.taskHeader} onClick={() => setCollapsed(!collapsed)}>
        {allDone ? (
          <span style={{ color: hasFailed ? 'var(--ciro-warning)' : 'var(--ciro-success)' }}>
            {hasFailed ? <IconX /> : <IconCheck />}
          </span>
        ) : (
          <span className={styles.spin} style={{ color: 'var(--ciro-blue)' }}>
            <IconLoader />
          </span>
        )}
        <span>{allDone ? (hasFailed ? 'Completed with errors' : 'Completed') : 'Working'}</span>
        <span className={styles.taskHeaderCount}>{complete}/{tasks.length} steps</span>
        <span className={`${styles.taskHeaderChevron} ${!collapsed ? styles.taskHeaderChevronOpen : ''}`}>
          <ChevronDown />
        </span>
      </button>

      {!collapsed && (
        <div className={styles.taskSteps}>
          {tasks.map((task, i) => {
            const cfg = TYPE_CONFIG[task.type] || { color: '#94a3b8', label: task.type };
            const isPending = task.status === 'pending';
            const isBlocked = task.status === 'blocked';
            const isRunning = task.status === 'running';
            const isComplete = task.status === 'complete';
            const isFailed = task.status === 'failed';
            const isLast = i === tasks.length - 1;

            const iconClass = isComplete ? styles.taskStepIconComplete
              : isBlocked ? styles.taskStepIconBlocked
              : isFailed ? styles.taskStepIconFailed
              : isRunning ? styles.taskStepIconRunning
              : styles.taskStepIconPending;

            return (
              <div key={task.id}
                className={`${styles.taskStep} ${isPending ? styles.taskStepPending : ''}`}>
                {!isLast && <div className={styles.taskStepLine} />}
                <div className={`${styles.taskStepIcon} ${iconClass}`}>
                  {isComplete && <IconCheck />}
                  {isFailed && <IconX />}
                  {isBlocked && <IconShield />}
                  {isRunning && <span className={styles.spin}><IconLoader /></span>}
                  {isPending && (
                    <span style={{
                      width: 4, height: 4, borderRadius: 2,
                      background: 'rgba(255,255,255,0.15)',
                    }} />
                  )}
                </div>
                <div className={styles.taskStepBody}>
                  <div className={styles.taskStepLabel}>{task.label}</div>
                  <div className={styles.taskStepMeta}>
                    <span className={styles.taskStepTag} style={{
                      background: `${cfg.color}15`,
                      color: cfg.color,
                      border: `1px solid ${cfg.color}25`,
                    }}>
                      {cfg.label}
                    </span>
                    {task.duration != null && isComplete && (
                      <span className={styles.taskStepDuration}>{task.duration}ms</span>
                    )}
                    {isBlocked && (
                      <span style={{ fontSize: 10, color: 'var(--ciro-warning)', fontWeight: 500 }}>
                        Requires approval
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}