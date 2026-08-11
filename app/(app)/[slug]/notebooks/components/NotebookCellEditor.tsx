// app/(app)/[slug]/notebooks/components/NotebookCellEditor.tsx
//
// One Monaco instance per cell (not a shared instance) — same approach
// Jupyter, Databricks and Snowflake all use: each cell needs its own
// language mode, content-driven height, and undo stack. Theme + options
// mirror components/workspace/tabs/editor-carbon/CarbonSqlEditor.tsx.
//
// Run is visual-only this pass: Cmd/Ctrl+Enter is wired to `onRunRequested`,
// but nothing here executes code, calls an API, or persists anything — see
// NotebooksClient.tsx's header comment for the pass's scope.
'use client';

import { useCallback, useRef, useState } from 'react';
import Editor, { type Monaco, type OnMount } from '@monaco-editor/react';
import { useDarkMode } from '@/context/DarkModeContext';
import type { CellType } from '../types';
import { defineCarbonMonacoThemes } from './monacoCarbonTheme';
import styles from '../notebooks.module.css';

const LANGUAGE_BY_CELL_TYPE: Record<CellType, string> = {
  python: 'python',
  sql: 'pgsql',
  java: 'java',
  markdown: 'markdown',
};

const CELL_TYPE_LABEL: Record<CellType, string> = {
  python: 'Python',
  sql: 'SQL',
  java: 'Java',
  markdown: 'Markdown',
};

interface NotebookCellEditorProps {
  type: CellType;
  value: string;
  onChange: (value: string) => void;
  onRunRequested: () => void;
  /** Overrides the type-derived Monaco language — used when this editor
   *  backs a plain config-file tab (toml/yaml) rather than a real cell. */
  languageOverride?: string;
  /** Overrides the "Start writing in {…}" placeholder label — used
   *  alongside `languageOverride` so a loose file shows its own language
   *  (e.g. "TOML"), not whatever `type` happens to be hardcoded to. */
  placeholderLabel?: string;
  /** True for a standalone full-file view (e.g. streamlit_app.py in its
   *  split editor) — fills its flex parent instead of growing with content
   *  line-by-line like a notebook cell does. */
  fillHeight?: boolean;
}

export default function NotebookCellEditor({
  type,
  value,
  onChange,
  onRunRequested,
  languageOverride,
  placeholderLabel,
  fillHeight = false,
}: NotebookCellEditorProps) {
  const { darkMode } = useDarkMode();
  const language = languageOverride ?? LANGUAGE_BY_CELL_TYPE[type];
  const onRunRequestedRef = useRef(onRunRequested);
  onRunRequestedRef.current = onRunRequested;
  // Starts at a plausible one-line height so the container never collapses
  // to 0 before Monaco's first layout pass — a bare `height: 100%` on the
  // wrapper would resolve against an auto-height parent and render nothing.
  // Unused in `fillHeight` mode, where the wrapper's height comes from CSS
  // (a flex child of an already-sized parent) instead of content.
  const [height, setHeight] = useState(40);

  const handleEditorMount: OnMount = useCallback((editor, monaco: Monaco) => {
    defineCarbonMonacoThemes(monaco);
    monaco.editor.setTheme(darkMode ? 'carbon-dark' : 'carbon-light');

    editor.addAction({
      id: 'run-cell',
      label: 'Run Cell',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
      contextMenuGroupId: 'operation',
      contextMenuOrder: 0,
      run: () => onRunRequestedRef.current(),
    });

    if (fillHeight) {
      editor.layout();
      return;
    }
    const updateHeight = () => {
      setHeight(Math.max(40, editor.getContentHeight()));
      editor.layout();
    };
    editor.onDidContentSizeChange(updateHeight);
    updateHeight();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fillHeight]);

  return (
    <div
      className={fillHeight ? styles.cellEditorWrapFill : styles.cellEditorWrap}
      style={fillHeight ? undefined : { height }}
    >
      {!value && (
        <span className={styles.emptyCellPlaceholder}>
          Start writing in {placeholderLabel ?? CELL_TYPE_LABEL[type]}...
        </span>
      )}
      <Editor
        theme={darkMode ? 'carbon-dark' : 'carbon-light'}
        defaultLanguage={language}
        language={language}
        value={value}
        onChange={(v) => onChange(v || '')}
        onMount={handleEditorMount}
        beforeMount={(monaco) => defineCarbonMonacoThemes(monaco)}
        loading={null}
        options={{
          tabSize: 2,
          fontSize: 14,
          fontFamily: "var(--font-ibm-plex-mono), 'IBM Plex Mono', monospace",
          lineHeight: 20,
          minimap: { enabled: false },
          wordWrap: 'on',
          lineDecorationsWidth: 0,
          lineNumbersMinChars: 3,
          padding: { top: 8, bottom: 8 },
          scrollBeyondLastLine: false,
          automaticLayout: true,
          scrollbar: { alwaysConsumeMouseWheel: false },
          overviewRulerLanes: 0,
        }}
      />
    </div>
  );
}
