// blocks/ReportArtifact.tsx — Generated report or summary
// Shows when Ciro generates text via llm_artifact step.
// Expandable, copyable — the user can grab the content.
'use client';

import React, { useState, useCallback } from 'react';
import styles from './blocks.module.css';

interface ReportArtifactProps {
  title: string;
  content: string;
  format?: 'text' | 'markdown';
}

export default function ReportArtifact({ title, content, format }: ReportArtifactProps) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const isLong = content.length > 400;
  const displayContent = !expanded && isLong
    ? content.slice(0, 400) + '…' : content;

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard fail */ }
  }, [content]);

  return (
    <div className={styles.report}>
      <div className={styles.reportHeader}>
        <span className={styles.reportIcon}>📄</span>
        <span className={styles.reportTitle}>{title}</span>
        <button className={styles.reportCopyBtn} onClick={handleCopy}>
          {copied ? '✓ Copied' : 'Copy'}
        </button>
      </div>
      <div className={styles.reportContent}>
        {displayContent}
      </div>
      {isLong && (
        <button
          className={styles.reportExpandBtn}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show less' : 'Show full report'}
        </button>
      )}
    </div>
  );
}