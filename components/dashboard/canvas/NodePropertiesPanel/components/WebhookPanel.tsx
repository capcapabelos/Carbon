'use client';

import React, { useCallback, useMemo, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Copy,
  Check,
  Radio,
  Square,
} from 'lucide-react';
import type { Node } from 'reactflow';
import styles from './WebhookPanel.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface WebhookPanelProps {
  node: Node;
  webhookPath: string;
  httpMethod: string;
  darkMode?: boolean;
  isListening?: boolean;
  onStartListening: () => void;
  onStopListening: () => void;
}

export interface WebhookEvent {
  timestamp: number;
  method: string;
  headers: Record<string, string>;
  query: Record<string, string>;
  body: any;
  ip?: string;
}

// ============================================================================
// HELPERS
// ============================================================================

function getBaseUrl(): string {
  if (typeof window !== 'undefined') {
    return window.location.origin;
  }
  return process.env.NEXT_PUBLIC_APP_URL || 'https://localhost:3000';
}

export function getWebhookUrl(path: string, mode: 'test' | 'production'): string {
  const base = getBaseUrl();
  const prefix = mode === 'test' ? 'webhook-test' : 'webhook';
  return `${base}/api/${prefix}/${path}`;
}

// ============================================================================
// COMPONENT — Left panel: exclusively for Listen for test event
// ============================================================================

export function WebhookPanel({
  node,
  webhookPath,
  httpMethod,
  darkMode = false,
  isListening = false,
  onStartListening,
  onStopListening,
}: WebhookPanelProps) {
  const [copied, setCopied] = useState(false);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const testUrl = useMemo(
    () => getWebhookUrl(webhookPath, 'test'),
    [webhookPath]
  );

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(testUrl);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = testUrl;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    copyTimeoutRef.current = setTimeout(() => setCopied(false), 2000);
  }, [testUrl]);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    };
  }, []);

  // ============ Listening Mode ============
  if (isListening) {
    return (
      <div className={`${styles.container} ${darkMode ? styles.dark : ''}`}>
        <div className={styles.listeningView}>
          {/* Pulsing rings */}
          <motion.div
            className={styles.pulseRing}
            animate={{
              scale: [1, 1.6, 1],
              opacity: [0.5, 0, 0.5],
            }}
            transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
          />
          <motion.div
            className={styles.pulseRingInner}
            animate={{
              scale: [1, 1.3, 1],
              opacity: [0.4, 0, 0.4],
            }}
            transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut', delay: 0.3 }}
          />
          <motion.div
            className={styles.listeningIconWrapper}
            animate={{ scale: [1, 1.05, 1] }}
            transition={{ duration: 1.5, repeat: Infinity }}
          >
            <Radio size={48} className={styles.listeningIcon} />
          </motion.div>

          <h3 className={styles.listeningTitle}>Listening for test event</h3>
          <p className={styles.listeningSubtitle}>
            Make a {httpMethod} request to:
          </p>

          {/* URL display */}
          <div className={styles.urlDisplayBox}>
            <code className={styles.urlCode}>{testUrl}</code>
            <button
              className={styles.copyBtnSmall}
              onClick={handleCopy}
              title="Copy URL"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </div>

          {/* Stop button */}
          <button className={styles.stopBtn} onClick={onStopListening}>
            <Square size={14} />
            <span>Stop Listening</span>
          </button>
        </div>
      </div>
    );
  }

  // ============ Default View — Not Listening ============
  return (
    <div className={`${styles.container} ${darkMode ? styles.dark : ''}`}>
      <div className={styles.idleView}>
        <div className={styles.idleIconWrapper}>
          <Radio size={40} className={styles.idleIcon} />
        </div>

        <h3 className={styles.idleTitle}>Pull in events from Webhook</h3>
        <p className={styles.idleSubtitle}>
          Click below to start listening for incoming HTTP requests on your test URL.
        </p>

        <button className={styles.listenBtn} onClick={onStartListening}>
          <Radio size={16} />
          <span>Listen for test event</span>
        </button>

        <p className={styles.productionHint}>
          Once you've finished building your workflow, run it without having to
          click this button by using the production webhook URL.
        </p>
      </div>
    </div>
  );
}

export default WebhookPanel;
