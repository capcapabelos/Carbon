// ═══════════════════════════════════════════════════════════════════
// ExpressionEditor.tsx
//
// Fase 5.7 — Editor Monaco especializado en expresiones JSONata.
//
// Feel: se integra como una "textarea industrial" dentro del mapping
// picker existente. Mismo border-radius, mismas paletas que el resto
// de inputs. El caller controla el valor; nosotros surfaceamos:
//   · Syntax highlighting JSONata
//   · Autocomplete (namespaces + fields + $built-ins)
//   · Validación live (debounced 200ms) contra lib/transformations/compiler
//   · Status bar inline: "✓ valid · inferred: number · 12 nodes"
//                       "✗ expected ')' at position 23"
//
// Props
// ─────
//   value, onChange          - control estándar
//   scope                    - input | output | condition (para warnings)
//   namespaces?              - hint para autocomplete + type inference
//   targetType?              - soft warning si inferred ≠ target
//   height?                  - default 120
//   placeholder?             - mostrado cuando value === ''
//   onValidationChange?      - callback (status, inferredType) → tsx externa
//   readOnly?                - modo solo-lectura
//
// Lazy-loaded por el caller (dynamic import en Next.js) — así
// jsonata + Monaco no entran en el bundle hasta que un user realmente
// edita una expresión.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Editor, { type Monaco, type OnMount } from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import { useDarkMode } from '@/context/DarkModeContext';
import { compile } from '@/lib/transformations';
import type {
  ExpressionScope,
  InferredType,
  SourceSchema,
} from '@/lib/transformations';
import {
  registerJsonataLanguage,
  registerJsonataCompletionProvider,
  JSONATA_LANGUAGE_ID,
  type JsonataSchemaProvider,
} from '@/lib/transformations/monaco-jsonata';
import { renderIconByName } from '../../objecttype/IconColorPicker';

// ────────────────────────────────────────────────────────────────────
// TYPES
// ────────────────────────────────────────────────────────────────────

interface ValidationStatus {
  state:        'idle' | 'valid' | 'broken';
  error?:       string;
  inferredType?: InferredType;
  complexity?:   number;
  warnings?:    string[];
}

export interface ExpressionEditorProps {
  value:       string;
  onChange:    (next: string) => void;
  scope:       ExpressionScope;
  namespaces?: Record<string, Record<string, InferredType>>;
  targetType?: InferredType;
  height?:     number;
  placeholder?: string;
  readOnly?:   boolean;
  onValidationChange?: (status: ValidationStatus) => void;
  /** Fase 8.5.d/8.7 — mapping source axis. Controls autocomplete defaults:
   *  ontological (default) exposes `$upstream`; stepped exposes `$step`;
   *  node (governed) falls back to ontological namespaces — the editor
   *  is not reached from governed contracts at runtime (the mapping
   *  section is hidden entirely), so the fallback is defensive only. */
  mappingSource?: 'ontological' | 'stepped' | 'node';
}

// ────────────────────────────────────────────────────────────────────
// COMPONENT
// ────────────────────────────────────────────────────────────────────

export default function ExpressionEditor({
  value,
  onChange,
  scope,
  namespaces,
  targetType,
  height      = 120,
  placeholder = 'e.g. $sum(upstream.items.price)',
  readOnly    = false,
  onValidationChange,
  mappingSource = 'ontological',
}: ExpressionEditorProps) {
  const { darkMode } = useDarkMode();
  const editorRef    = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const monacoRef    = useRef<Monaco | null>(null);
  const completionRef = useRef<{ dispose: () => void } | null>(null);
  const validateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [status, setStatus] = useState<ValidationStatus>({ state: 'idle' });

  // ── Schema provider estable entre renders ──
  const schemaProvider: JsonataSchemaProvider = useMemo(() => {
    const ns = namespaces ?? {};
    return {
      listNamespaces() {
        return Object.keys(ns).length > 0
          ? Object.keys(ns)
          : defaultNamespacesForScope(scope, mappingSource);
      },
      listFields(namespace: string) {
        const fields = ns[namespace];
        if (!fields) return [];
        return Object.entries(fields).map(([name, type]) => ({ name, type }));
      },
    };
  }, [namespaces, scope, mappingSource]);

  // ── Validación debounced ──
  const scheduleValidate = useCallback((expr: string) => {
    if (validateTimer.current) clearTimeout(validateTimer.current);
    validateTimer.current = setTimeout(() => {
      const trimmed = expr.trim();
      if (!trimmed) {
        const s: ValidationStatus = { state: 'idle' };
        setStatus(s);
        onValidationChange?.(s);
        setMarkers([]);
        return;
      }

      const sourceSchema: SourceSchema | undefined = namespaces
        ? { namespaces, targetType }
        : targetType
          ? { namespaces: {}, targetType }
          : undefined;

      const result = compile({ expression: trimmed, scope, sourceSchema });

      if (result.status === 'broken') {
        const s: ValidationStatus = { state: 'broken', error: result.error };
        setStatus(s);
        onValidationChange?.(s);
        setMarkers([{ message: result.error ?? 'parse error' }]);
      } else {
        const s: ValidationStatus = {
          state:        'valid',
          inferredType: result.inferredType,
          complexity:   result.complexity,
          warnings:     result.warnings,
        };
        setStatus(s);
        onValidationChange?.(s);
        setMarkers([]);
      }
    }, 200);
  }, [namespaces, targetType, scope, onValidationChange]);

  // ── Monaco markers ──
  const setMarkers = useCallback((errors: Array<{ message: string; line?: number; col?: number }>) => {
    if (!editorRef.current || !monacoRef.current) return;
    const model = editorRef.current.getModel();
    if (!model) return;
    monacoRef.current.editor.setModelMarkers(model, 'jsonata', errors.map(e => ({
      startLineNumber: e.line ?? 1,
      endLineNumber:   e.line ?? model.getLineCount(),
      startColumn:     e.col ?? 1,
      endColumn:       model.getLineMaxColumn(model.getLineCount()),
      severity:        monacoRef.current!.MarkerSeverity.Error,
      message:         e.message,
    })));
  }, []);

  // ── Mount ──
  const handleMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    registerJsonataLanguage(monaco);
    completionRef.current = registerJsonataCompletionProvider(monaco, schemaProvider);
    // Primera validación si value no está vacío.
    if (value) scheduleValidate(value);
  }, [schemaProvider, scheduleValidate, value]);

  // Re-register completion si cambia schema (no recreamos editor).
  useEffect(() => {
    if (!monacoRef.current) return;
    if (completionRef.current) completionRef.current.dispose();
    completionRef.current = registerJsonataCompletionProvider(monacoRef.current, schemaProvider);
    return () => {
      if (completionRef.current) {
        completionRef.current.dispose();
        completionRef.current = null;
      }
    };
  }, [schemaProvider]);

  // Cleanup
  useEffect(() => {
    return () => {
      if (validateTimer.current) clearTimeout(validateTimer.current);
      if (completionRef.current) completionRef.current.dispose();
    };
  }, []);

  // ────────────────────────────────────────────────────────────────
  // RENDER
  // ────────────────────────────────────────────────────────────────

  const statusIcon   = iconForStatus(status.state);
  const statusColor  = colorForStatus(status.state);
  const isEmpty      = !value || !value.trim();

  return (
    <div style={styles.wrap}>
      {/* Editor container */}
      <div style={styles.editorBox}>
        <div style={styles.sigilStrip}>
          <span style={styles.sigil}>ƒ</span>
          <span style={styles.sigilLabel}>JSONata · {scope}</span>
        </div>

        <div style={{ position: 'relative', height }}>
          {isEmpty && (
            <div style={styles.placeholder}>
              {placeholder}
            </div>
          )}
          <Editor
            height={height}
            language={JSONATA_LANGUAGE_ID}
            theme={darkMode ? 'storely-jsonata-dark' : 'storely-jsonata-light'}
            value={value}
            onChange={(v) => {
              const next = v ?? '';
              onChange(next);
              scheduleValidate(next);
            }}
            onMount={handleMount}
            options={{
              minimap:                 { enabled: false },
              lineNumbers:             'off',
              glyphMargin:             false,
              folding:                 false,
              scrollBeyondLastLine:    false,
              fontSize:                12.5,
              fontFamily:              "'SF Mono','Cascadia Code','Menlo',monospace",
              wordWrap:                'on',
              padding:                 { top: 8, bottom: 8 },
              renderLineHighlight:     'none',
              contextmenu:             false,
              scrollbar:               {
                horizontal: 'hidden',
                verticalScrollbarSize: 8,
              },
              overviewRulerLanes:      0,
              overviewRulerBorder:     false,
              hideCursorInOverviewRuler: true,
              readOnly,
              tabSize:                 2,
              quickSuggestions:        { other: true, comments: false, strings: false },
              suggestOnTriggerCharacters: true,
            }}
          />
        </div>
      </div>

      {/* Status bar */}
      <div style={styles.statusBar}>
        <span style={{ ...styles.statusLeft, color: statusColor }}>
          {statusIcon && renderIconByName(statusIcon, 11, statusColor)}
          <span>{statusText(status)}</span>
        </span>

        {status.state === 'valid' && (
          <span style={styles.statusRight}>
            {status.inferredType && (
              <span style={styles.metaPill}>
                <span style={styles.metaLabel}>inferred</span>
                <span style={styles.metaValue}>{status.inferredType}</span>
              </span>
            )}
            {targetType && status.inferredType && status.inferredType !== targetType && status.inferredType !== 'unknown' && (
              <span style={{ ...styles.metaPill, background: 'rgba(154,103,0,0.10)', color: '#7a5200', border: '1px solid rgba(154,103,0,0.22)' }}>
                <span style={styles.metaLabel}>target</span>
                <span style={styles.metaValue}>{targetType}</span>
              </span>
            )}
            {typeof status.complexity === 'number' && (
              <span style={styles.metaDim}>{status.complexity} nodes</span>
            )}
          </span>
        )}
      </div>

      {/* Warnings list */}
      {status.warnings && status.warnings.length > 0 && (
        <ul style={styles.warnList}>
          {status.warnings.map((w, i) => (
            <li key={i} style={styles.warnItem}>
              {renderIconByName('info-sign', 10, '#7a5200')}
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// HELPERS
// ────────────────────────────────────────────────────────────────────

function defaultNamespacesForScope(
  scope:         ExpressionScope,
  mappingSource: 'ontological' | 'stepped' | 'node' = 'ontological',
): string[] {
  if (scope === 'output')    return ['item', 'index', 'response', 'user', 'workspace', 'now'];
  if (scope === 'condition') return ['user', 'workspace', 'params', 'upstream', 'now'];
  // Fase 8.5.d — input scope rota por mappingSource:
  //   stepped      → expone `$step.<nodeId>.output.<field>`
  //   ontological  → expone `$upstream.<field>` (legacy)
  //   node         → defensive fallback a ontological (no se llega runtime
  //                  porque governed oculta el editor entero)
  if (mappingSource === 'stepped') {
    return ['step', 'params', 'user', 'workspace', 'now'];
  }
  return ['upstream', 'params', 'user', 'workspace', 'now'];
}

function iconForStatus(state: ValidationStatus['state']): string | null {
  if (state === 'valid')  return 'tick-circle';
  if (state === 'broken') return 'error';
  return null;
}

function colorForStatus(state: ValidationStatus['state']): string {
  if (state === 'valid')  return '#166a2d';
  if (state === 'broken') return '#a3282b';
  return 'var(--ws-text-tertiary, #8b949e)';
}

function statusText(s: ValidationStatus): string {
  if (s.state === 'idle')   return 'Type an expression to validate';
  if (s.state === 'valid')  return 'Valid expression';
  return s.error ?? 'Invalid expression';
}

// ────────────────────────────────────────────────────────────────────
// STYLES
// ────────────────────────────────────────────────────────────────────

const styles: Record<string, React.CSSProperties> = {
  wrap: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  editorBox: {
    border:       '1px solid var(--ws-border, rgba(0,0,0,0.08))',
    borderRadius: 6,
    overflow:     'hidden',
    background:   'var(--ws-bg-elevated, #fff)',
  },
  sigilStrip: {
    display:        'flex',
    alignItems:     'center',
    gap:            6,
    padding:        '4px 10px',
    fontSize:       10.5,
    fontWeight:     600,
    letterSpacing:  '0.02em',
    color:          'var(--ws-text-tertiary, #8b949e)',
    background:     'var(--ws-bg, #fafbfc)',
    borderBottom:   '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    textTransform:  'uppercase',
  },
  sigil: {
    fontFamily:  "'SF Mono','Cascadia Code','Menlo',monospace",
    fontSize:    12,
    fontWeight:  700,
    color:       '#2d72d2',
    fontStyle:   'italic',
  },
  sigilLabel: {},
  placeholder: {
    position:   'absolute',
    top:        10,
    left:       15,
    fontSize:   12.5,
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    color:      'var(--ws-text-quaternary, #b0b8c4)',
    pointerEvents: 'none',
    zIndex:     1,
  },

  statusBar: {
    display:        'flex',
    alignItems:     'center',
    justifyContent: 'space-between',
    padding:        '4px 4px',
    fontSize:       11.5,
  },
  statusLeft: {
    display:    'inline-flex',
    alignItems: 'center',
    gap:        5,
    fontWeight: 500,
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
  },
  statusRight: {
    display:    'inline-flex',
    alignItems: 'center',
    gap:        6,
  },
  metaPill: {
    display:       'inline-flex',
    alignItems:    'center',
    gap:           4,
    padding:       '1px 7px',
    borderRadius:  10,
    fontSize:      10.5,
    fontWeight:    600,
    letterSpacing: '0.02em',
    background:    'rgba(26,127,55,0.08)',
    color:         '#166a2d',
    border:        '1px solid rgba(26,127,55,0.22)',
    fontFamily:    "'SF Mono','Cascadia Code','Menlo',monospace",
  },
  metaLabel: {
    fontWeight:    500,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    opacity:       0.7,
  },
  metaValue: {},
  metaDim: {
    fontSize:  10.5,
    color:     'var(--ws-text-quaternary, #b0b8c4)',
    fontStyle: 'italic',
  },

  warnList: {
    margin:  '2px 0 0',
    padding: 0,
    listStyle: 'none',
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  warnItem: {
    display:    'inline-flex',
    alignItems: 'center',
    gap:        5,
    fontSize:   10.5,
    color:      '#7a5200',
    fontStyle:  'italic',
  },
};
