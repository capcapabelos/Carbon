// components/dashboard/canvas/NodePropertiesPanel/components/ExpressionModal.tsx
// ============================================================================
// Full-screen Expression Editor Modal — n8n style
// 3 columns: Field Browser | Expression Editor | Result Preview
// ============================================================================

'use client';

import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import {
  X, Search, ChevronDown, ChevronRight,
  Type, Hash, ToggleLeft, List, Braces, FileText,
} from 'lucide-react';
import { resolveExpression } from './ExpressionEditor';
// Note: resolveExpression in ExpressionEditor now delegates to lib/expressions/resolver
import styles from './ExpressionModal.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface ExpressionModalProps {
  /** Current expression value */
  value: string;
  /** Save callback */
  onSave: (value: string) => void;
  /** Close modal */
  onClose: () => void;
  /** Input data from previous nodes (array of items) */
  inputData?: any[];
  /** Label of the source node */
  sourceNodeLabel?: string;
  darkMode?: boolean;
}

type PreviewMode = 'text' | 'html' | 'markdown';

// ============================================================================
// FIELD TYPE ICONS
// ============================================================================

function FieldTypeIcon({ type }: { type: string }) {
  const size = 12;
  switch (type) {
    case 'string': return <Type size={size} />;
    case 'number': return <Hash size={size} />;
    case 'boolean': return <ToggleLeft size={size} />;
    case 'array': return <List size={size} />;
    case 'object': return <Braces size={size} />;
    default: return <Type size={size} />;
  }
}

function getFieldType(value: any): string {
  if (value === null || value === undefined) return 'string';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') return 'object';
  return 'string';
}

// ============================================================================
// FIELD TREE — recursive field browser
// ============================================================================

const MAX_DEPTH = 8; // prevent infinite recursion

function FieldTree({
  data,
  path,
  onInsert,
  searchQuery,
  depth = 0,
  visited = new WeakSet(),
}: {
  data: Record<string, any>;
  path: string;
  onInsert: (expression: string) => void;
  searchQuery: string;
  depth?: number;
  visited?: WeakSet<object>;
}) {
  // Circular reference / depth guard
  if (depth > MAX_DEPTH) return <div className={styles.fieldMeta}>[max depth]</div>;
  if (typeof data === 'object' && data !== null && visited.has(data)) {
    return <div className={styles.fieldMeta}>[circular]</div>;
  }
  if (typeof data === 'object' && data !== null) visited.add(data);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const entries = Object.entries(data).filter(([key]) => {
    if (!searchQuery) return true;
    return key.toLowerCase().includes(searchQuery.toLowerCase());
  });

  return (
    <div className={styles.fieldTree}>
      {entries.map(([key, value]) => {
        const fieldPath = path ? `${path}.${key}` : key;
        const exprPath = path ? `$json.${fieldPath}` : `$json.${key}`;
        const type = getFieldType(value);
        const isExpandable = type === 'object' && value !== null;
        const isArray = type === 'array';
        const isOpen = expanded[fieldPath] ?? false;

        return (
          <div key={fieldPath} className={styles.fieldItem}>
            <button
              className={styles.fieldRow}
              onClick={() => {
                if (isExpandable) {
                  setExpanded(prev => ({ ...prev, [fieldPath]: !prev[fieldPath] }));
                } else {
                  onInsert(`{{ ${exprPath} }}`);
                }
              }}
              title={isExpandable ? 'Expand' : `Insert {{ ${exprPath} }}`}
            >
              {isExpandable ? (
                isOpen ? <ChevronDown size={10} /> : <ChevronRight size={10} />
              ) : (
                <span className={styles.fieldDot} />
              )}
              <span className={styles.fieldTypeIcon}>
                <FieldTypeIcon type={type} />
              </span>
              <span className={styles.fieldName}>{key}</span>
              {isArray && (
                <span className={styles.fieldMeta}>[{(value as any[]).length}]</span>
              )}
            </button>

            {isExpandable && isOpen && (
              <div className={styles.fieldNested}>
                <FieldTree
                  data={value}
                  path={fieldPath}
                  onInsert={onInsert}
                  searchQuery={searchQuery}
                  depth={depth + 1}
                  visited={visited}
                />
              </div>
            )}

            {isArray && isOpen && (value as any[]).slice(0, 20).map((item, idx) => {
              if (typeof item === 'object' && item !== null) {
                return (
                  <div key={idx} className={styles.fieldNested}>
                    <div className={styles.fieldArrayLabel}>{key}[{idx}]</div>
                    <FieldTree
                      data={item}
                      path={`${fieldPath}[${idx}]`}
                      onInsert={onInsert}
                      searchQuery={searchQuery}
                      depth={depth + 1}
                      visited={visited}
                    />
                  </div>
                );
              }
              return null;
            })}
          </div>
        );
      })}
    </div>
  );
}

// ============================================================================
// MAIN MODAL
// ============================================================================

export function ExpressionModal({
  value,
  onSave,
  onClose,
  inputData = [],
  sourceNodeLabel = 'Previous node',
  darkMode = false,
}: ExpressionModalProps) {
  // Strip = prefix for editing
  const [expr, setExpr] = useState(() => {
    if (!value) return '';
    return value.startsWith('=') ? value.slice(1) : value;
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [previewMode, setPreviewMode] = useState<PreviewMode>('text');
  const [currentItem, setCurrentItem] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Current item data for preview
  const itemData = useMemo(() => {
    if (inputData.length === 0) return null;
    const idx = Math.min(currentItem, inputData.length - 1);
    return inputData[idx] || null;
  }, [inputData, currentItem]);

  // Resolve expression
  const preview = useMemo(
    () => resolveExpression(`=${expr}`, itemData),
    [expr, itemData]
  );

  // Insert expression at cursor
  const insertAtCursor = useCallback((text: string) => {
    const ta = textareaRef.current;
    if (!ta) {
      setExpr(prev => prev + text);
      return;
    }
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const before = expr.slice(0, start);
    const after = expr.slice(end);
    setExpr(before + text + after);
    // Restore cursor position after React re-render
    requestAnimationFrame(() => {
      ta.selectionStart = ta.selectionEnd = start + text.length;
      ta.focus();
    });
  }, [expr]);

  // Save & close
  const handleSave = useCallback(() => {
    onSave(expr ? `=${expr}` : '=');
    onClose();
  }, [expr, onSave, onClose]);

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

  // First item's fields for the browser
  const browserData = useMemo(() => {
    if (!itemData || typeof itemData !== 'object') return {};
    return itemData;
  }, [itemData]);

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
          <h3 className={styles.headerTitle}>Edit Expression</h3>
          <p className={styles.headerHint}>
            Anything inside {'{{ }}'} is JavaScript.
          </p>
          <button className={styles.closeBtn} onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* Body — 3 columns */}
        <div className={styles.body}>

          {/* LEFT: Field Browser */}
          <div className={styles.columnLeft}>
            <div className={styles.searchBox}>
              <Search size={14} className={styles.searchIcon} />
              <input
                type="text"
                className={styles.searchInput}
                placeholder="Search previous nodes' fields"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div className={styles.fieldBrowser}>
              {inputData.length > 0 ? (
                <details open>
                  <summary className={styles.sourceNodeHeader}>
                    <ChevronDown size={12} />
                    <span className={styles.sourceNodeName}>{sourceNodeLabel}</span>
                    <span className={styles.previewBadge}>Preview</span>
                  </summary>
                  <p className={styles.fieldBrowserHint}>
                    Click a field to insert it into the expression.
                  </p>
                  <FieldTree
                    data={browserData}
                    path=""
                    onInsert={insertAtCursor}
                    searchQuery={searchQuery}
                  />
                </details>
              ) : (
                <div className={styles.noPrevData}>
                  <p>No input data available.</p>
                  <p className={styles.noPrevDataHint}>Execute previous nodes to browse their fields.</p>
                </div>
              )}
            </div>
          </div>

          {/* CENTER: Expression Editor */}
          <div className={styles.columnCenter}>
            <div className={styles.editorLabel}>Expression</div>
            <textarea
              ref={textareaRef}
              className={styles.editorTextarea}
              value={expr}
              onChange={(e) => setExpr(e.target.value)}
              placeholder='{{ $json.fieldName }}'
              spellCheck={false}
              autoFocus
            />
          </div>

          {/* RIGHT: Result Preview */}
          <div className={styles.columnRight}>
            <div className={styles.resultHeader}>
              <span className={styles.resultTitle}>Result</span>
              <div className={styles.itemNav}>
                <span className={styles.itemLabel}>Item</span>
                <button
                  className={styles.itemBtn}
                  disabled={currentItem <= 0}
                  onClick={() => setCurrentItem(i => Math.max(0, i - 1))}
                >
                  &lt;
                </button>
                <span className={styles.itemCurrent}>{currentItem}</span>
                <button
                  className={styles.itemBtn}
                  disabled={currentItem >= inputData.length - 1}
                  onClick={() => setCurrentItem(i => Math.min(inputData.length - 1, i + 1))}
                >
                  &gt;
                </button>
              </div>
              <div className={styles.previewModeToggle}>
                {(['text', 'html', 'markdown'] as PreviewMode[]).map(m => (
                  <button
                    key={m}
                    className={`${styles.previewModeBtn} ${previewMode === m ? styles.previewModeActive : ''}`}
                    onClick={() => setPreviewMode(m)}
                  >
                    {m.charAt(0).toUpperCase() + m.slice(1)}
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.resultBody}>
              {previewMode === 'html' ? (
                <div
                  className={styles.resultContent}
                  dangerouslySetInnerHTML={{ __html: preview.result || '[empty]' }}
                />
              ) : (
                <pre className={`${styles.resultContent} ${preview.error ? styles.resultError : ''}`}>
                  {preview.result || '[empty]'}
                </pre>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className={styles.footer}>
          <button className={styles.cancelBtn} onClick={onClose}>Cancel</button>
          <button className={styles.saveBtn} onClick={handleSave}>Save Expression</button>
        </div>
      </motion.div>
    </div>
  );

  if (!mounted) return null;
  return createPortal(modalContent, document.body);
}

export default ExpressionModal;
