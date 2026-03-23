// components/dashboard/canvas/NodePropertiesPanel/components/ExpressionEditor.tsx
// ============================================================================
// Expression Editor — the "fx" input that replaces a fixed field
// Shows a dark expression input + live result preview
// ============================================================================

'use client';

import React, { useState, useMemo, useCallback } from 'react';
import { Pencil } from 'lucide-react';
import { FxIcon } from './FxIcon';
import styles from './ExpressionEditor.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface ExpressionEditorProps {
  /** Current expression string (e.g. "={{ $json.email }}") */
  value: string;
  /** Called when expression changes */
  onChange: (value: string) => void;
  /** Input data from previous node for preview resolution */
  inputData?: any;
  /** Placeholder text */
  placeholder?: string;
  readOnly?: boolean;
  darkMode?: boolean;
  /** Whether to show as single-line or multi-line */
  multiline?: boolean;
  /** Callback to open the full expression modal */
  onOpenModal?: () => void;
}

// ============================================================================
// EXPRESSION RESOLVER — uses the shared resolver from lib/expressions/
// ============================================================================

import {
  resolveExpression as resolveExpr,
  buildContext,
} from '@/lib/expressions/resolver';

function resolveExpression(expr: string, inputData: any): { result: string; error?: string } {
  if (!expr) return { result: '[empty]' };

  const ctx = buildContext(inputData);
  const resolved = resolveExpr(expr, ctx);

  if (resolved.error) return { result: `[error: ${resolved.error}]`, error: resolved.error };

  const val = resolved.value;
  if (val === null || val === undefined) return { result: '[empty]' };
  if (typeof val === 'object') return { result: JSON.stringify(val, null, 2) };
  return { result: String(val) };
}

// ============================================================================
// COMPONENT
// ============================================================================

export function ExpressionEditor({
  value,
  onChange,
  inputData,
  placeholder = 'e.g. {{ $json.fieldName }}',
  readOnly = false,
  darkMode = false,
  multiline = false,
  onOpenModal,
}: ExpressionEditorProps) {
  // The expression string — strip leading = for display
  const displayValue = useMemo(() => {
    if (!value) return '';
    return value.startsWith('=') ? value.slice(1) : value;
  }, [value]);

  // Live preview
  const preview = useMemo(
    () => resolveExpression(value || '', inputData),
    [value, inputData]
  );

  const handleChange = useCallback((newVal: string) => {
    // Always store with = prefix (n8n convention for expressions)
    const stored = newVal.startsWith('=') ? newVal : `=${newVal}`;
    onChange(stored);
  }, [onChange]);

  // Current item index for multi-item preview
  const [previewItem, setPreviewItem] = useState(0);

  return (
    <div className={`${styles.container} ${darkMode ? styles.dark : ''}`}>
      {/* Expression Input */}
      <div className={styles.inputRow}>
        <span className={styles.fxBadge}><FxIcon size={14} /></span>
        {multiline ? (
          <textarea
            className={styles.expressionInput}
            value={displayValue}
            onChange={(e) => handleChange(e.target.value)}
            placeholder={placeholder}
            disabled={readOnly}
            rows={3}
            spellCheck={false}
          />
        ) : (
          <input
            type="text"
            className={styles.expressionInput}
            value={displayValue}
            onChange={(e) => handleChange(e.target.value)}
            placeholder={placeholder}
            disabled={readOnly}
            spellCheck={false}
          />
        )}
        {onOpenModal && (
          <button
            className={styles.openModalBtn}
            onClick={onOpenModal}
            title="Open expression editor"
            type="button"
          >
            <Pencil size={13} />
          </button>
        )}
      </div>

      {/* Result Preview */}
      <div className={styles.previewRow}>
        <span className={styles.previewLabel}>Result</span>
        <span className={styles.previewItemBadge}>
          Item {previewItem}
        </span>
        <span className={`${styles.previewValue} ${preview.error ? styles.previewError : ''}`}>
          {preview.result || '[empty]'}
        </span>
      </div>

      {/* Tip */}
      {!inputData && (
        <p className={styles.tip}>
          <strong>Tip:</strong> Execute previous nodes to use input data
        </p>
      )}
    </div>
  );
}

// ============================================================================
// EXPORTS
// ============================================================================

export { resolveExpression };
export default ExpressionEditor;
