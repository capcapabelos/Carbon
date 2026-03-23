// components/dashboard/canvas/NodePropertiesPanel/components/CodeEditorModal.tsx
// ============================================================================
// Full-screen Code Editor Modal — n8n style
// Line numbers + monospace + dark theme + Code/Ask AI tabs
// ============================================================================

'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import styles from './CodeEditorModal.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface CodeEditorModalProps {
  title?: string;
  value: string;
  onSave: (value: string) => void;
  onClose: () => void;
  language?: 'javascript' | 'python';
  darkMode?: boolean;
}

// ============================================================================
// LINE NUMBERS — renders alongside textarea
// ============================================================================

function LineNumbers({ count }: { count: number }) {
  return (
    <div className={styles.lineNumbers} aria-hidden="true">
      {Array.from({ length: Math.max(count, 8) }, (_, i) => (
        <div key={i + 1} className={styles.lineNumber}>
          {i + 1}
        </div>
      ))}
    </div>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export function CodeEditorModal({
  title = 'Edit JavaScript',
  value,
  onSave,
  onClose,
  language = 'javascript',
  darkMode = false,
}: CodeEditorModalProps) {
  const [code, setCode] = useState(value);
  const [activeTab, setActiveTab] = useState<'code' | 'ai'>('code');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const lineCount = code.split('\n').length;

  // Sync scroll between line numbers and textarea
  const lineNumbersRef = useRef<HTMLDivElement>(null);
  const handleScroll = useCallback(() => {
    if (textareaRef.current && lineNumbersRef.current) {
      lineNumbersRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  }, []);

  // Tab handling for indentation
  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const ta = textareaRef.current;
      if (!ta) return;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const newCode = code.slice(0, start) + '  ' + code.slice(end);
      setCode(newCode);
      requestAnimationFrame(() => {
        ta.selectionStart = ta.selectionEnd = start + 2;
      });
    }
  }, [code]);

  // Save & close
  const handleSave = useCallback(() => {
    onSave(code);
    onClose();
  }, [code, onSave, onClose]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, handleSave]);

  // Portal
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); return () => setMounted(false); }, []);

  const modalContent = (
    <div className={styles.overlay}>
      <motion.div
        className={`${styles.modal} ${darkMode ? styles.dark : ''}`}
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        transition={{ duration: 0.15 }}
      >
        {/* Header */}
        <div className={styles.header}>
          <h3 className={styles.headerTitle}>{title}</h3>
          <button className={styles.closeBtn} onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* Tabs */}
        <div className={styles.tabs}>
          <button
            className={`${styles.tab} ${activeTab === 'code' ? styles.tabActive : ''}`}
            onClick={() => setActiveTab('code')}
          >
            Code
          </button>
          <button
            className={`${styles.tab} ${styles.tabAi} ${activeTab === 'ai' ? styles.tabActive : ''}`}
            onClick={() => setActiveTab('ai')}
          >
            <span className={styles.aiSparkle}>&#10024;</span> Ask AI
          </button>
        </div>

        {/* Editor Body */}
        <div className={styles.editorBody}>
          {activeTab === 'code' ? (
            <div className={styles.editorWrapper}>
              <div className={styles.lineNumbersWrapper} ref={lineNumbersRef}>
                <LineNumbers count={lineCount} />
              </div>
              <textarea
                ref={textareaRef}
                className={styles.codeTextarea}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onScroll={handleScroll}
                onKeyDown={handleKeyDown}
                spellCheck={false}
                autoFocus
                placeholder="// Write your code here..."
              />
            </div>
          ) : (
            <div className={styles.aiPlaceholder}>
              <p>AI code assistant coming soon.</p>
              <p className={styles.aiHint}>
                Describe what you want the code to do and AI will generate it.
              </p>
            </div>
          )}
        </div>

        {/* Hint bar */}
        <div className={styles.hintBar}>
          Type <code>$</code> for a list of special vars/methods. Debug by using{' '}
          <code>console.log()</code> statements and viewing their output in the browser console.
        </div>

        {/* Footer */}
        <div className={styles.footer}>
          <button className={styles.cancelBtn} onClick={onClose}>Cancel</button>
          <button className={styles.saveBtn} onClick={handleSave}>Save Code</button>
        </div>
      </motion.div>
    </div>
  );

  if (!mounted) return null;
  return createPortal(modalContent, document.body);
}

export default CodeEditorModal;
