'use client';

// components/workspace/tabs/pipelines/etl/EtlPipelineEditor.tsx
// ═══════════════════════════════════════════════════════════════════
// ETL Pipeline editor — Lakeflow / Declarative-Pipelines-style IDE over
// an ETL *folder* (see [[etl-pipeline-folder-paradigm]]). An ETL pipeline
// is a folder in Project & Files; this surface lets you author the
// `.py` / `.sql` transformation files inside it.
//
// PHASE 2 (this file) = the SHELL only. The chrome is real and the Monaco
// editor works, but everything is IN-MEMORY: the file tree is seeded, edits
// don't persist, and Connect / Dry run / Run / Generate / the bottom panels
// are stubs. Persistence (F3), execution (F4) and panels+AI (F5) come next.
// ═══════════════════════════════════════════════════════════════════

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Editor, { type Monaco, type OnMount } from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import { toast } from 'sonner';
import { useDarkMode } from '@/context/DarkModeContext';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import { FILE_TYPE_ICONS } from '../../projects/FileTypeIcon';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import WarehouseCatalogSidebar from '@/components/workspace/shared/WarehouseCatalogSidebar';
import TabContextMenu from '@/components/workspace/shared/TabContextMenu';
import styles from './EtlPipelineEditor.module.css';

export interface EtlEditorFolder {
  id: string;
  name: string;
  projectId: string;
}

type Lang = 'python' | 'sql';

interface EtlFile {
  id: string;
  /** File name incl. extension, e.g. `my_transformation.py`. */
  name: string;
  /** Directory relative to the ETL folder root, e.g. `transformations`. '' = root. */
  dir: string;
  language: Lang;
  content: string;
}

// Monotonic per-session id source — avoids Date.now()/random so ids stay
// stable within a mount and don't trip hydration.
let ID_SEQ = 0;
const nextId = (p: string) => `${p}-${++ID_SEQ}`;

const EXT: Record<Lang, string> = { python: 'py', sql: 'sql' };
const MONACO_LANG: Record<Lang, string> = { python: 'python', sql: 'sql' };
// Per-language file glyph — the real brand SVGs from /public/icons.
function FileGlyph({ language, size = 14 }: { language: Lang; size?: number }) {
  return (
    <img
      src={language === 'sql' ? '/icons/sql.svg' : '/icons/python.svg'}
      alt=""
      width={size}
      height={size}
      style={{ display: 'block' }}
    />
  );
}

function langFromName(name: string): Lang {
  return name.toLowerCase().endsWith('.sql') ? 'sql' : 'python';
}

const DARK_RULES = [
  { token: 'comment', foreground: '6c7086', fontStyle: 'italic' },
  { token: 'keyword', foreground: 'cba6f7', fontStyle: 'bold' },
  { token: 'string', foreground: 'a6e3a1' },
  { token: 'number', foreground: 'fab387' },
  { token: 'type', foreground: 'f9e2af' },
];
const LIGHT_RULES = [
  { token: 'comment', foreground: '8a9ba8', fontStyle: 'italic' },
  { token: 'keyword', foreground: '7c3aed', fontStyle: 'bold' },
  { token: 'string', foreground: '059669' },
  { token: 'number', foreground: 'ea580c' },
  { token: 'type', foreground: 'd97706' },
];

// Monaco paints its own surface — it can't read the `--ws-*` CSS vars the
// chrome uses. To keep the editor background IDENTICAL to the toolbar/bottom
// (both `var(--ws-bg)`), read the LIVE computed value of `--ws-bg` off
// document.body (where DarkModeContext sets the tokens) and bake it into the
// theme, rather than a hardcoded hex that can drift. See [[dark-surface-canon]].
function themeColors(dark: boolean): Record<string, string> {
  const cs = typeof document !== 'undefined' ? getComputedStyle(document.body) : null;
  const read = (name: string, fb: string) => (cs?.getPropertyValue(name).trim() || fb);
  const bg = read('--ws-bg', dark ? '#0d1120' : '#f3f3f5');
  return {
    'editor.background': bg,
    'editor.foreground': read('--ws-text', dark ? '#f5f5f7' : '#1d1d1f'),
    'editorGutter.background': bg,
    'editor.lineHighlightBackground': read('--ws-canvas-stripe', dark ? '#12182a' : '#ededf0'),
    'editorLineNumber.foreground': dark ? '#3a4358' : '#b8b8bf',
    'editorLineNumber.activeForeground': dark ? '#8b9bb5' : '#6b6b73',
    'editorCursor.foreground': dark ? '#f5e0dc' : '#1d1d1f',
  };
}

// Define + apply the theme. Called in beforeMount (initial paint), onMount (so
// it sticks), and whenever darkMode flips.
function applyTheme(monaco: Monaco, dark: boolean) {
  const name = dark ? 'etl-dark' : 'etl-light';
  monaco.editor.defineTheme(name, {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: dark ? DARK_RULES : LIGHT_RULES,
    colors: themeColors(dark),
  });
  monaco.editor.setTheme(name);
}

interface Props {
  folder: EtlEditorFolder;
  onBack: () => void;
}

export default function EtlPipelineEditor({ folder, onBack }: Props) {
  const { darkMode } = useDarkMode();

  // ── In-memory workspace (F2). Seeded with transformations/my_transformation.py. ──
  const [files, setFiles] = useState<EtlFile[]>(() => {
    const seed: EtlFile = {
      id: nextId('file'),
      name: 'my_transformation.py',
      dir: 'transformations',
      language: 'python',
      content: '',
    };
    return [seed];
  });
  const [openIds, setOpenIds] = useState<string[]>(() => files.length ? [files[0].id] : []);
  const [activeId, setActiveId] = useState<string | null>(() => files[0]?.id ?? null);
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());
  const [sidebarTab, setSidebarTab] = useState<'pipeline' | 'all'>('pipeline');
  // Which rail panel is open: the file tree, the Warehouse catalog, or none.
  const [railPanel, setRailPanel] = useState<'files' | 'warehouse' | null>('files');
  const [bottomTab, setBottomTab] = useState<'tables' | 'performance' | 'graph'>('tables');
  const [bottomOpen, setBottomOpen] = useState(false);

  const activeFile = useMemo(() => files.find((f) => f.id === activeId) ?? null, [files, activeId]);
  const openFiles = useMemo(
    () => openIds.map((id) => files.find((f) => f.id === id)).filter(Boolean) as EtlFile[],
    [openIds, files],
  );

  // Tree = the ETL folder root → dirs (with their files) → root-level files.
  const { dirs, rootFiles } = useMemo(() => {
    const byDir = new Map<string, EtlFile[]>();
    const roots: EtlFile[] = [];
    for (const f of files) {
      if (!f.dir) { roots.push(f); continue; }
      const list = byDir.get(f.dir) ?? [];
      list.push(f);
      byDir.set(f.dir, list);
    }
    const dirList = Array.from(byDir.entries())
      .map(([name, fs]) => ({ name, files: fs.sort((a, b) => a.name.localeCompare(b.name)) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { dirs: dirList, rootFiles: roots.sort((a, b) => a.name.localeCompare(b.name)) };
  }, [files]);

  const openFile = useCallback((id: string) => {
    setActiveId(id);
    setOpenIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);

  const closeTab = useCallback((id: string) => {
    setOpenIds((prev) => {
      const next = prev.filter((x) => x !== id);
      setActiveId((cur) => (cur === id ? (next[next.length - 1] ?? null) : cur));
      return next;
    });
  }, []);

  // Directional tab closes for the shared context menu.
  const closeWhere = useCallback((keep: (id: string, i: number, anchorIdx: number) => boolean, anchorId: string) => {
    setOpenIds((prev) => {
      const anchorIdx = prev.indexOf(anchorId);
      const next = prev.filter((id, i) => keep(id, i, anchorIdx));
      setActiveId((cur) => (cur && next.includes(cur) ? cur : (next[next.length - 1] ?? null)));
      return next;
    });
  }, []);

  const [tabMenu, setTabMenu] = useState<{ id: string; x: number; y: number } | null>(null);

  const updateContent = useCallback((id: string, content: string) => {
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, content } : f)));
  }, []);

  const setActiveLanguage = useCallback((lang: Lang) => {
    if (!activeFile) return;
    setFiles((prev) => prev.map((f) => {
      if (f.id !== activeFile.id) return f;
      const base = f.name.replace(/\.(py|sql)$/i, '');
      return { ...f, language: lang, name: `${base}.${EXT[lang]}` };
    }));
  }, [activeFile]);

  // "+" — add a new python file under transformations/ and open it.
  const addFile = useCallback(() => {
    const n = files.filter((f) => f.dir === 'transformations').length + 1;
    const file: EtlFile = {
      id: nextId('file'),
      name: `transformation_${n}.py`,
      dir: 'transformations',
      language: 'python',
      content: '',
    };
    setFiles((prev) => [...prev, file]);
    openFile(file.id);
  }, [files, openFile]);

  const toggleDir = useCallback((name: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });
  }, []);

  const soon = useCallback((label: string) => toast.info(`${label} — coming soon`), []);

  // Keep the editor surface locked to the live --ws-bg token: apply on mount,
  // and re-apply whenever the theme flips (the editor instance persists).
  const monacoRef = useRef<Monaco | null>(null);
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const handleEditorMount = useCallback<OnMount>((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    applyTheme(monaco, darkMode);
  }, [darkMode]);
  useEffect(() => {
    if (monacoRef.current) applyTheme(monacoRef.current, darkMode);
  }, [darkMode]);

  // Warehouse catalog → double-click a table inserts its quoted FQN at the
  // cursor of the active editor (mirrors the SQL Editor). onChange keeps our
  // content state in sync afterwards.
  const insertFqn = useCallback((fqn: string) => {
    const ed = editorRef.current;
    const sel = ed?.getSelection();
    if (!ed || !sel) return;
    ed.executeEdits('warehouse-pick', [{ range: sel, text: `"${fqn}"`, forceMoveMarkers: true }]);
    ed.focus();
  }, []);

  const folderIcon = renderIconByName(FILE_TYPE_ICONS.folder.bp, 14, FILE_TYPE_ICONS.folder.color);

  // Surface palette calqued from the dataset detail grid (DataAssetView
  // gridPal): dark rides the --ws-canvas navy plane + --ws-chrome slate; light
  // uses the warm cream/parchment palette (NOT the plain token light values).
  // See [[dark-surface-canon]].
  // `--etl-surface` = the toolbar + editor + bottom-bar surface. It rides the
  // Pipelines shell background (`--ws-bg`, where the pipeline artifacts live) so
  // the whole content column matches the Pipelines home in both modes
  // (dark #0d1120 / light #f3f3f5). Chrome stays the slate frame.
  const surfaceVars = {
    '--etl-chrome': darkMode ? 'var(--ws-chrome)' : '#f6f8fa',
    '--etl-canvas': darkMode ? 'var(--ws-canvas)' : '#f1ece3',
    '--etl-surface': 'var(--ws-bg)',
  } as React.CSSProperties;

  return (
    <div className={styles.frame} style={surfaceVars}>
      {/* ─── Top bar (shared AppTopBar chrome) ───────────────────── */}
      <AppTopBar
        icon="flow-branch"
        iconColor="#3b82f6"
        shadedIcon
        strongBorder
        onIconClick={onBack}
        content={
          <div className={styles.topName}>
            <span className={styles.topNameText} title={folder.name}>{folder.name}</span>
            <button className={styles.starBtn} onClick={() => soon('Favorite')} aria-label="Favorite">
              {renderIconByName('star-empty', 14, 'currentColor')}
            </button>
          </div>
        }
        right={
          <div className={styles.topActions}>
            <button className={styles.btnPrimary} onClick={() => soon('Run pipeline')}>
              Run pipeline {renderIconByName('caret-down', 12, 'currentColor')}
            </button>
          </div>
        }
      />

      {/* ─── Body: sidebar + main ────────────────────────────────── */}
      <div className={styles.body}>
        {/* Left icon rail */}
        <div className={styles.rail}>
          <button
            className={`${styles.railBtn} ${railPanel === 'files' ? styles.railBtnActive : ''}`}
            onClick={() => setRailPanel((p) => (p === 'files' ? null : 'files'))}
            title="Files"
            aria-label="Files"
          >
            {renderIconByName('folder-close', 17, 'currentColor')}
          </button>
          <button
            className={`${styles.railBtn} ${railPanel === 'warehouse' ? styles.railBtnActive : ''}`}
            onClick={() => setRailPanel((p) => (p === 'warehouse' ? null : 'warehouse'))}
            title="Warehouse"
            aria-label="Warehouse"
          >
            {renderIconByName('cloud-server', 17, 'currentColor')}
          </button>
        </div>

        {/* Warehouse catalog — the exact same tree as the Warehouse tab / SQL
            Editor; double-click a table to insert its FQN. */}
        {railPanel === 'warehouse' && <WarehouseCatalogSidebar onPickTable={insertFqn} />}

        {/* File tree sidebar */}
        {railPanel === 'files' && (
          <div className={styles.sidebar}>
            <div className={styles.sidebarTabs}>
              <button
                className={`${styles.sidebarTab} ${sidebarTab === 'pipeline' ? styles.sidebarTabActive : ''}`}
                onClick={() => setSidebarTab('pipeline')}
              >
                Pipeline
              </button>
              <button
                className={`${styles.sidebarTab} ${sidebarTab === 'all' ? styles.sidebarTabActive : ''}`}
                onClick={() => setSidebarTab('all')}
              >
                All files
              </button>
              <button className={styles.sidebarClose} onClick={() => setRailPanel(null)} aria-label="Close sidebar">
                {renderIconByName('cross', 13, 'currentColor')}
              </button>
            </div>

            <div className={styles.tree}>
              {/* Root folder row */}
              <div className={styles.treeRow}>
                <span className={styles.treeCaret}>{renderIconByName('chevron-down', 12, 'currentColor')}</span>
                <span className={styles.treeGlyph}>{folderIcon}</span>
                <span className={styles.treeLabel} title={folder.name}>{folder.name}</span>
                <span className={styles.treeActions}>
                  <button className={styles.treeActionBtn} onClick={() => soon('Sort')} aria-label="Sort">{renderIconByName('sort', 12, 'currentColor')}</button>
                  <button className={styles.treeActionBtn} onClick={addFile} aria-label="New file">{renderIconByName('plus', 13, 'currentColor')}</button>
                  <button className={styles.treeActionBtn} onClick={() => soon('More')} aria-label="More">{renderIconByName('more', 12, 'currentColor')}</button>
                </span>
              </div>

              {/* Directories */}
              {dirs.map((d) => {
                const collapsed = collapsedDirs.has(d.name);
                return (
                  <React.Fragment key={d.name}>
                    <div className={`${styles.treeRow} ${styles.treeIndent1}`} onClick={() => toggleDir(d.name)}>
                      <span className={styles.treeCaret}>
                        {renderIconByName(collapsed ? 'chevron-right' : 'chevron-down', 12, 'currentColor')}
                      </span>
                      <span className={styles.treeGlyph}>{folderIcon}</span>
                      <span className={styles.treeLabel}>{d.name}</span>
                    </div>
                    {!collapsed && d.files.map((f) => (
                      <div
                        key={f.id}
                        className={`${styles.treeRow} ${styles.treeIndent2} ${activeId === f.id ? styles.treeRowActive : ''}`}
                        onClick={() => openFile(f.id)}
                      >
                        <span className={styles.treeGlyph}><FileGlyph language={f.language} size={22} /></span>
                        <span className={styles.treeLabel}>{f.name}</span>
                      </div>
                    ))}
                  </React.Fragment>
                );
              })}

              {/* Root-level files */}
              {rootFiles.map((f) => (
                <div
                  key={f.id}
                  className={`${styles.treeRow} ${styles.treeIndent1} ${activeId === f.id ? styles.treeRowActive : ''}`}
                  onClick={() => openFile(f.id)}
                >
                  <span className={styles.treeGlyph}><FileGlyph language={f.language} size={22} /></span>
                  <span className={styles.treeLabel}>{f.name}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Main editor column */}
        <div className={styles.main}>
          {/* Tab bar */}
          <div className={styles.tabbar}>
            {openFiles.map((f) => (
              <div
                key={f.id}
                className={`${styles.tab} ${activeId === f.id ? styles.tabActive : ''}`}
                onClick={() => setActiveId(f.id)}
                onContextMenu={(e) => { e.preventDefault(); setTabMenu({ id: f.id, x: e.clientX, y: e.clientY }); }}
              >
                <span className={styles.tabGlyph}><FileGlyph language={f.language} size={19} /></span>
                <span className={styles.tabName}>{f.name}</span>
                <button
                  className={styles.tabClose}
                  onClick={(e) => { e.stopPropagation(); closeTab(f.id); }}
                  aria-label={`Close ${f.name}`}
                >
                  {renderIconByName('cross', 11, 'currentColor')}
                </button>
              </div>
            ))}
            <button className={styles.tabAdd} onClick={addFile} aria-label="New file">
              {renderIconByName('plus', 13, 'currentColor')}
            </button>
          </div>

          {activeFile ? (
            <>
              {/* Toolbar */}
              <div className={styles.toolbar}>
                <button className={styles.runBtn} onClick={() => soon('Run file')}>
                  {renderIconByName('play', 12, 'currentColor')} Run file
                  <span className={styles.runCaret}>{renderIconByName('caret-down', 11, 'currentColor')}</span>
                </button>
                <div className={styles.langSelectWrap}>
                  <select
                    className={styles.langSelect}
                    value={activeFile.language}
                    onChange={(e) => setActiveLanguage(e.target.value as Lang)}
                    aria-label="File language"
                  >
                    <option value="python">Python</option>
                    <option value="sql">SQL</option>
                  </select>
                  <span className={styles.langCaret}>{renderIconByName('caret-down', 11, 'currentColor')}</span>
                </div>
                <span className={styles.lastEdit}>Last edit was now</span>
                <div className={styles.toolbarRight}>
                  <button className={styles.iconBtn} onClick={() => soon('More')} aria-label="More">{renderIconByName('more', 15, 'currentColor')}</button>
                  <button className={styles.generateBtn} onClick={() => soon('Generate')}>
                    {renderIconByName('predictive-analysis', 13, 'currentColor')} Generate
                  </button>
                </div>
              </div>

              {/* Editor */}
              <div className={styles.editorWrap}>
                <Editor
                  key={activeFile.id}
                  theme={darkMode ? 'etl-dark' : 'etl-light'}
                  language={MONACO_LANG[activeFile.language]}
                  value={activeFile.content}
                  onChange={(v) => updateContent(activeFile.id, v ?? '')}
                  beforeMount={(monaco) => applyTheme(monaco, darkMode)}
                  onMount={handleEditorMount}
                  loading={<div className={styles.editorLoading}>Loading editor…</div>}
                  options={{
                    tabSize: 4,
                    fontSize: 13,
                    fontFamily: "'SF Mono', 'Fira Code', 'JetBrains Mono', monospace",
                    minimap: { enabled: false },
                    wordWrap: 'on',
                    lineDecorationsWidth: 8,
                    padding: { top: 8 },
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    renderLineHighlight: 'line',
                  }}
                />
                {activeFile.content.trim() === '' && (
                  <div className={styles.startOverlay}>
                    <div className={styles.startHint}>Start typing…</div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className={styles.emptyMain}>
              <div className={styles.emptyMainInner}>
                <div className={styles.emptyGlyph}>{renderIconByName(FILE_TYPE_ICONS.folder.bp, 40, FILE_TYPE_ICONS.folder.color)}</div>
                <div className={styles.emptyTitle}>No file open</div>
                <div className={styles.emptyDesc}>Pick a file from the tree or add a new one to start authoring.</div>
                <button className={styles.startBtn} onClick={addFile}>
                  {renderIconByName('plus', 13, 'currentColor')} New file
                </button>
              </div>
            </div>
          )}

          {/* Bottom panel */}
          <div className={`${styles.bottom} ${bottomOpen ? styles.bottomOpen : ''}`}>
            <div className={styles.bottomTabs}>
              {(['tables', 'performance', 'graph'] as const).map((t) => (
                <button
                  key={t}
                  className={`${styles.bottomTab} ${bottomTab === t ? styles.bottomTabActive : ''}`}
                  onClick={() => { setBottomTab(t); setBottomOpen(true); }}
                >
                  {t === 'tables' ? 'Tables' : t === 'performance' ? 'Performance' : 'Pipeline graph'}
                </button>
              ))}
              <div className={styles.bottomStatus}>
                <span className={styles.statusItem}>{renderIconByName('error', 12, '#8b949e')} 0</span>
                <span className={styles.statusItem}>{renderIconByName('warning-sign', 12, '#8b949e')} 0</span>
                <button
                  className={styles.iconBtn}
                  onClick={() => setBottomOpen((v) => !v)}
                  aria-label={bottomOpen ? 'Collapse panel' : 'Expand panel'}
                >
                  {renderIconByName(bottomOpen ? 'chevron-down' : 'chevron-up', 13, 'currentColor')}
                </button>
              </div>
            </div>
            {bottomOpen && (
              <div className={styles.bottomBody}>
                <div className={styles.bottomEmpty}>
                  {bottomTab === 'tables' && 'Run the pipeline to see materialized tables here.'}
                  {bottomTab === 'performance' && 'Performance metrics appear after a run.'}
                  {bottomTab === 'graph' && 'The pipeline DAG will render here once transformations are defined.'}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {tabMenu && (
        <TabContextMenu
          open
          position={{ x: tabMenu.x, y: tabMenu.y }}
          onClose={() => setTabMenu(null)}
          index={openIds.indexOf(tabMenu.id)}
          total={openIds.length}
          isPersisted={false}
          onCloseTab={() => closeTab(tabMenu.id)}
          onCloseRight={() => closeWhere((_id, i, anchor) => i <= anchor, tabMenu.id)}
          onCloseLeft={() => closeWhere((_id, i, anchor) => i >= anchor, tabMenu.id)}
          onCloseOthers={() => closeWhere((id) => id === tabMenu.id, tabMenu.id)}
          onCloseAll={() => { setOpenIds([]); setActiveId(null); }}
        />
      )}
    </div>
  );
}
