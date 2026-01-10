'use client';

import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle2, XCircle, Loader2, Terminal } from 'lucide-react';
import styles from '@/styles/modals/WorkflowConsole.module.css';

interface WorkflowConsoleProps {
  rawText: string;
  isStreaming: boolean;
  darkMode: boolean;
}

export default function WorkflowConsole({ rawText, isStreaming, darkMode }: WorkflowConsoleProps) {
  const [logs, setLogs] = useState<any[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!rawText) return;
    const lines = rawText.split('\n').filter(line => line.trim() !== '');
    const parsedLogs = lines.map((line, index) => {
      let type = 'info';
      let cleanText = line.replace(/\*\*/g, '').trim();

      if (cleanText.includes('❌') || cleanText.includes('Error') || cleanText.includes('Fallo')) type = 'error';
      else if (cleanText.includes('✅') || cleanText.includes('logrado') || cleanText.includes('Misión cumplida')) type = 'success';
      else if (cleanText.includes('Iniciando') || cleanText.includes('🎬')) type = 'system';
      else if (cleanText.includes('buscando') || cleanText.includes('Ejecutando')) type = 'processing';

      return {
        id: `log-${index}`,
        text: cleanText.replace(/[❌✅🎬⚙️✨🚨]/g, '').trim(),
        type,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      };
    });
    setLogs(parsedLogs);
  }, [rawText]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [logs]);

  const getIcon = (type: string) => {
    switch (type) {
      case 'success': return <CheckCircle2 size={16} className="text-emerald-400" />;
      case 'error': return <XCircle size={16} className="text-red-400" />;
      case 'processing': return <Loader2 size={16} className="text-blue-400 animate-spin" />;
      case 'system': return <Terminal size={16} className="text-amber-400" />;
      default: return <div className="w-1 h-4 bg-gray-500/40 rounded-full" />;
    }
  };

  const getLogClass = (type: string) => {
    switch (type) {
      case 'success': return styles.logSuccess;
      case 'error': return styles.logError;
      case 'system': return styles.logSystem;
      case 'processing': return styles.logProcessing;
      default: return styles.logInfo;
    }
  };

  return (
    <div className={`${styles.consoleContainer} ${darkMode ? styles.dark : styles.light}`}>
      <div className={styles.header}>
        <div className={styles.controls}>
          <div className={`${styles.dot} ${styles.red}`} />
          <div className={`${styles.dot} ${styles.amber}`} />
          <div className={`${styles.dot} ${styles.emerald}`} />
          <span className={styles.headerTitle}>Ciro Response</span>
        </div>
        {isStreaming && (
          <div className={styles.badgeLive}>
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500"></span>
            </span>
            <span className={styles.liveText}>LIVE EXECUTION</span>
          </div>
        )}
      </div>

      <div ref={scrollRef} className={styles.body}>
        <AnimatePresence initial={false}>
          {logs.map((log) => (
            <motion.div
              key={log.id}
              initial={{ opacity: 0, x: -5 }}
              animate={{ opacity: 1, x: 0 }}
              className={`${styles.logLine} ${getLogClass(log.type)}`}
            >
              <div className={styles.iconWrapper}>{getIcon(log.type)}</div>
              <div className={styles.textContainer}>{log.text}</div>
              <span className={styles.timestamp}>{log.timestamp}</span>
            </motion.div>
          ))}
        </AnimatePresence>
        {isStreaming && <span className={styles.cursor} />}
      </div>
    </div>
  );
}