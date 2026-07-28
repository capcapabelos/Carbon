'use client';

// components/workspace/tabs/codefile/CodeFileView.tsx
// ═══════════════════════════════════════════════════════════════════
// Detail view for standalone SQL / Python files — an IDE shell mirroring
// the ETL editor: a left rail (Files tree + Warehouse catalog), a multi-tab
// Monaco editor you write code in, and the dataset-detail chrome (AppTopBar +
// dataset light/dark tones). Content persists to project_files.metadata.content
// via PUT /api/projects (content-store MVP — a satellite table is the eventual
// home; see the ETL-folder note).
// ═══════════════════════════════════════════════════════════════════

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Editor, { type Monaco, type OnMount } from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import { toast } from 'sonner';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { useDarkMode } from '@/context/DarkModeContext';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import { FILE_TYPE_ICONS } from '../projects/FileTypeIcon';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import ArtifactBreadcrumb from '@/components/workspace/shared/ArtifactBreadcrumb';
import AppMenuBar from '@/components/workspace/shared/AppMenuBar';
import WarehouseCatalogSidebar from '@/components/workspace/shared/WarehouseCatalogSidebar';
import TabContextMenu from '@/components/workspace/shared/TabContextMenu';
import styles from './CodeFileView.module.css';

type Lang = 'sql' | 'python';

const LANG_META: Record<Lang, { label: string; color: string; monaco: string; ext: string }> = {
  sql:    { label: 'SQL file',    color: '#e38c00', monaco: 'sql',    ext: 'sql' },
  python: { label: 'Python file', color: '#3572A5', monaco: 'python', ext: 'py' },
};
const asLang = (t: string): Lang => (t === 'python' ? 'python' : 'sql');

function FileGlyph({ language, size = 16 }: { language: Lang; size?: number }) {
  return (
    <img src={`/icons/${language === 'sql' ? 'sql' : 'python'}.svg`} alt="" width={size} height={size} style={{ objectFit: 'contain', display: 'block' }} />
  );
}

// ── Monaco theme calqued from the dataset grid (gridPal): dark navy plane,
//    light warm cream cell. ──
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
function applyTheme(monaco: Monaco, dark: boolean) {
  const name = dark ? 'codefile-dark' : 'codefile-light';
  const bg = dark ? '#0d1120' : '#faf8f3';
  monaco.editor.defineTheme(name, {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: dark ? DARK_RULES : LIGHT_RULES,
    colors: {
      'editor.background': bg,
      'editor.foreground': dark ? '#f5f5f7' : '#1d1d1f',
      'editorGutter.background': bg,
      'editor.lineHighlightBackground': dark ? '#12182a' : '#f1ece3',
      'editorLineNumber.foreground': dark ? '#3a4358' : '#c9c2b5',
      'editorLineNumber.activeForeground': dark ? '#8b9bb5' : '#8a8578',
      'editorCursor.foreground': dark ? '#f5e0dc' : '#1d1d1f',
    },
  });
  monaco.editor.setTheme(name);
}

type SaveState = 'saved' | 'unsaved' | 'saving' | 'error';

interface Tab {
  fileId: string;
  name: string;
  language: Lang;
  content: string;
  saveState: SaveState;
}

interface TreeRow {
  id: string;
  name: string;
  type: string;
  metadata?: Record<string, any> | null;
}

interface Props {
  deepState?: Record<string, any>;
}

export default function CodeFileView({ deepState }: Props) {
  const { darkMode } = useDarkMode();
  const { navigateTo } = useWorkspace();

  const projectId: string | null = deepState?.projectId ?? null;

  // ── Tabs ──
  const [tabs, setTabs] = useState<Tab[]>(() => {
    const id: string = deepState?.codeFileId ?? '';
    if (!id) return [];
    const language = asLang(deepState?.language);
    return [{
      fileId: id,
      name: deepState?.codeFileName ?? `untitled.${LANG_META[language].ext}`,
      language,
      content: String(deepState?.initialContent ?? ''),
      saveState: 'saved',
    }];
  });
  const [activeId, setActiveId] = useState<string>(deepState?.codeFileId ?? '');
  const activeTab = useMemo(() => tabs.find((t) => t.fileId === activeId) ?? null, [tabs, activeId]);

  const setTab = useCallback((fileId: string, patch: Partial<Tab>) => {
    setTabs((prev) => prev.map((t) => (t.fileId === fileId ? { ...t, ...patch } : t)));
  }, []);

  // ── Persistence (per tab, debounced) → project_files.metadata.content ──
  const saveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const save = useCallback(async (fileId: string, text: string) => {
    if (!fileId) return;
    setTab(fileId, { saveState: 'saving' });
    try {
      const resp = await fetch('/api/projects', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: fileId, type: 'file', updates: { metadata: { content: text } } }),
      });
      if (!resp.ok) throw new Error('save failed');
      setTabs((prev) => prev.map((t) => (t.fileId === fileId && t.saveState === 'saving' ? { ...t, saveState: 'saved' } : t)));
    } catch {
      setTab(fileId, { saveState: 'error' });
    }
  }, [setTab]);

  const onChange = useCallback((fileId: string, v?: string) => {
    const text = v ?? '';
    setTab(fileId, { content: text, saveState: 'unsaved' });
    if (saveTimers.current[fileId]) clearTimeout(saveTimers.current[fileId]);
    saveTimers.current[fileId] = setTimeout(() => save(fileId, text), 800);
  }, [setTab, save]);

  useEffect(() => () => { Object.values(saveTimers.current).forEach(clearTimeout); }, []);

  const openTab = useCallback((row: TreeRow) => {
    const language = asLang(row.type);
    setTabs((prev) => (prev.some((t) => t.fileId === row.id) ? prev : [...prev, {
      fileId: row.id,
      name: row.name,
      language,
      content: typeof row.metadata?.content === 'string' ? row.metadata.content : '',
      saveState: 'saved',
    }]));
    setActiveId(row.id);
  }, []);

  // Keep only the tabs matching `keep`, fixing the active tab if it was closed.
  const closeWhere = useCallback((keep: (t: Tab, i: number, anchorIdx: number) => boolean, anchorFileId: string) => {
    setTabs((prev) => {
      const anchorIdx = prev.findIndex((t) => t.fileId === anchorFileId);
      const next = prev.filter((t, i) => keep(t, i, anchorIdx));
      setActiveId((cur) => (next.some((t) => t.fileId === cur) ? cur : (next[next.length - 1]?.fileId ?? '')));
      return next;
    });
  }, []);

  const closeTab = useCallback((fileId: string) => closeWhere((t) => t.fileId !== fileId, fileId), [closeWhere]);

  // ── Tab context menu + in-place rename ──
  const [tabMenu, setTabMenu] = useState<{ fileId: string; index: number; x: number; y: number } | null>(null);
  const menuTab = useMemo(() => (tabMenu ? tabs.find((t) => t.fileId === tabMenu.fileId) ?? null : null), [tabMenu, tabs]);
  const [renameState, setRenameState] = useState<{ fileId: string; value: string } | null>(null);
  const startRename = useCallback((fileId: string) => {
    const t = tabs.find((x) => x.fileId === fileId);
    if (!t) return;
    setRailPanel('files'); // ensure the tree (where the input renders) is visible
    setRenameState({ fileId, value: t.name });
  }, [tabs]);
  const cancelRename = useCallback(() => setRenameState(null), []);

  // ── Rail + file tree ──
  const [railPanel, setRailPanel] = useState<'files' | 'warehouse' | null>('files');
  const [treeFolderId, setTreeFolderId] = useState<string | null>(deepState?.parentId ?? null);
  const [folderMeta, setFolderMeta] = useState<{ name: string | null; parentId: string | null }>({ name: null, parentId: null });
  const [treeRows, setTreeRows] = useState<TreeRow[]>([]);
  const [treeLoading, setTreeLoading] = useState(false);

  const fetchTree = useCallback(async (folderId: string | null) => {
    if (!projectId) { setTreeRows([]); return; }
    setTreeLoading(true);
    try {
      const qs = new URLSearchParams({ projectId });
      if (folderId) qs.set('parentId', folderId);
      const r = await fetch(`/api/projects?${qs.toString()}`, { cache: 'no-store' });
      const d = await r.json();
      const rows: TreeRow[] = Array.isArray(d?.files) ? d.files : [];
      setTreeRows(rows);
      setFolderMeta({ name: d?.folderName ?? null, parentId: d?.folderParentId ?? null });
      // Sync SAVED tabs with the fresh server snapshot — opens from Global
      // Search / Recents may carry empty or stale content; the folder browse
      // returns the real metadata.content, so reconcile (never clobber edits).
      setTabs((prev) => prev.map((tab) => {
        if (tab.saveState !== 'saved') return tab;
        const row = rows.find((rr) => rr.id === tab.fileId);
        if (!row) return tab;
        const content = typeof row.metadata?.content === 'string' ? row.metadata.content : '';
        return content !== tab.content ? { ...tab, content } : tab;
      }));
    } catch {
      setTreeRows([]);
    } finally {
      setTreeLoading(false);
    }
  }, [projectId]);

  useEffect(() => { fetchTree(treeFolderId); }, [treeFolderId, fetchTree]);

  // Move a tab's file to trash (soft) — the tab closes and the tree refreshes.
  const trashTab = useCallback(async (fileId: string) => {
    try {
      const resp = await fetch('/api/projects', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: fileId, type: 'file', updates: { trash_status: 'trashed' } }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      closeTab(fileId);
      fetchTree(treeFolderId);
      toast.success('Moved to trash');
    } catch (e: any) {
      toast.error(e?.message || 'Failed to move to trash');
    }
  }, [closeTab, fetchTree, treeFolderId]);

  // Commit an in-place tab rename → PATCH the file name (VS Code-style box).
  const commitRename = useCallback(async () => {
    const st = renameState;
    if (!st) return;
    setRenameState(null);
    const name = st.value.trim();
    const tab = tabs.find((t) => t.fileId === st.fileId);
    if (!name || !tab || name === tab.name) return;
    try {
      const resp = await fetch('/api/projects', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: st.fileId, type: 'file', updates: { name } }),
      });
      const d = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(d?.error === 'name_in_use' ? 'A file with that name already exists here.' : (d?.error || `HTTP ${resp.status}`));
      setTab(st.fileId, { name });
      fetchTree(treeFolderId);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to rename');
    }
  }, [renameState, tabs, setTab, fetchTree, treeFolderId]);

  // Tree shows sub-folders (navigable) + SQL/Python files (openable as tabs).
  const { folders, codeFiles } = useMemo(() => {
    const f: TreeRow[] = [];
    const c: TreeRow[] = [];
    for (const row of treeRows) {
      if (row.type === 'folder') f.push(row);
      else if (row.type === 'sql' || row.type === 'python') c.push(row);
    }
    return { folders: f, codeFiles: c };
  }, [treeRows]);

  // Create a new sql/python file in the CURRENT tree folder (persisted), then
  // open it as a tab. Closing the tab (the ✕) never deletes it — the file lives
  // on in Project & Files and is removed only via the normal delete flow there.
  // The timestamp keeps names unique.
  const createNewFile = useCallback(async (lang: Lang) => {
    if (!projectId) { toast.error('Open this from a project to create files.'); return; }
    const ts = new Date().toISOString().slice(0, 19).replace('T', ' '); // YYYY-MM-DD HH:mm:ss
    const base = lang === 'sql' ? `New Query ${ts}` : `New Python file ${ts}`;
    const name = `${base}.${LANG_META[lang].ext}`;
    try {
      const resp = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, parentId: treeFolderId, name, fileType: lang }),
      });
      const d = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(d?.error || `HTTP ${resp.status}`);
      if (d.file?.id) openTab({ id: d.file.id, name: d.file.name, type: lang, metadata: {} });
      fetchTree(treeFolderId);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to create file');
    }
  }, [projectId, treeFolderId, openTab, fetchTree]);

  // ── Editor theme + Cmd/Ctrl+S + Warehouse FQN insert ──
  const monacoRef = useRef<Monaco | null>(null);
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const handleMount = useCallback<OnMount>((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    applyTheme(monaco, darkMode);
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      const id = activeIdRef.current;
      if (!id) return;
      if (saveTimers.current[id]) clearTimeout(saveTimers.current[id]);
      save(id, editor.getValue());
    });
  }, [darkMode, save]);
  useEffect(() => { if (monacoRef.current) applyTheme(monacoRef.current, darkMode); }, [darkMode]);

  const insertFqn = useCallback((fqn: string) => {
    const ed = editorRef.current;
    const sel = ed?.getSelection();
    if (!ed || !sel) return;
    ed.executeEdits('warehouse-pick', [{ range: sel, text: `"${fqn}"`, forceMoveMarkers: true }]);
    ed.focus();
  }, []);

  const backToFiles = useCallback(() => {
    navigateTo({ type: 'files', label: 'Files', deepState: projectId ? { projectId } : undefined } as any);
  }, [navigateTo, projectId]);
  const openInFiles = useCallback((pid: string, folderId?: string | null) => {
    navigateTo({ type: 'files', label: 'Files', deepState: folderId ? { projectId: pid, folderId } : { projectId: pid } } as any);
  }, [navigateTo]);

  const saveLabel = (s: SaveState) => ({ saved: 'Saved', unsaved: 'Unsaved changes', saving: 'Saving…', error: 'Save failed' }[s]);

  const surfaceVars = { '--cf-surface': darkMode ? 'var(--ws-canvas)' : '#faf8f3' } as React.CSSProperties;
  const folderIcon = renderIconByName(FILE_TYPE_ICONS.folder.bp, 15, FILE_TYPE_ICONS.folder.color);

  return (
    <div className={styles.frame} style={surfaceVars}>
      <AppTopBar
        iconNode={activeTab ? <FileGlyph language={activeTab.language} size={30} /> : renderIconByName('code', 24, '#8b949e')}
        iconColor={activeTab ? LANG_META[activeTab.language].color : '#8b949e'}
        // SQL's icon band is a soft, pretty blue instead of its orange tint.
        iconBg={activeTab?.language === 'sql' ? 'rgba(59,130,246,0.16)' : undefined}
        strongBorder
        onIconClick={backToFiles}
        content={
          <>
            <ArtifactBreadcrumb
              fileId={activeTab?.fileId ?? null}
              name={activeTab?.name ?? 'Code'}
              fallbackRoot="Files"
              onOpenInFiles={openInFiles}
              onRootClick={backToFiles}
            />
            <AppMenuBar
              resourceNoun={activeTab?.language === 'python' ? 'Python file' : 'SQL file'}
              pathLabel={`${folderMeta.name ?? 'Files'} / ${activeTab?.name ?? 'Code'}`}
              fileId={activeTab?.fileId}
              onNew={() => createNewFile(activeTab?.language ?? 'sql')}
              onOpen={backToFiles}
              onRename={activeTab ? () => startRename(activeTab.fileId) : undefined}
              onTrash={activeTab ? () => trashTab(activeTab.fileId) : undefined}
              leadingDivider
            />
          </>
        }
        right={activeTab ? (
          <span className={`${styles.saveState} ${styles[`save_${activeTab.saveState}`]}`}>
            {activeTab.saveState === 'saving' && <span className={styles.spinner} />}
            {saveLabel(activeTab.saveState)}
          </span>
        ) : undefined}
      />

      <div className={styles.body}>
        {/* Left rail */}
        <div className={styles.rail}>
          <button
            className={`${styles.railBtn} ${railPanel === 'files' ? styles.railBtnActive : ''}`}
            onClick={() => setRailPanel((p) => (p === 'files' ? null : 'files'))}
            title="Files" aria-label="Files"
          >
            {renderIconByName('folder-close', 17, 'currentColor')}
          </button>
          <button
            className={`${styles.railBtn} ${railPanel === 'warehouse' ? styles.railBtnActive : ''}`}
            onClick={() => setRailPanel((p) => (p === 'warehouse' ? null : 'warehouse'))}
            title="Warehouse" aria-label="Warehouse"
          >
            {renderIconByName('cloud-server', 17, 'currentColor')}
          </button>
        </div>

        {/* Warehouse catalog — same tree as the SQL Editor; double-click inserts FQN */}
        {railPanel === 'warehouse' && <WarehouseCatalogSidebar onPickTable={insertFqn} width={280} />}

        {/* File tree */}
        {railPanel === 'files' && (
          <div className={styles.sidebar}>
            <div className={styles.treeHeader}>
              {treeFolderId !== null && (
                <button
                  className={styles.treeUp}
                  onClick={() => setTreeFolderId(folderMeta.parentId ?? null)}
                  aria-label="Up"
                >
                  {renderIconByName('chevron-up', 13, 'currentColor')}
                </button>
              )}
              <span className={styles.treeGlyph}>{folderIcon}</span>
              <span className={styles.treeHeaderName} title={folderMeta.name ?? 'Files'}>{folderMeta.name ?? 'Files'}</span>
            </div>
            <div className={styles.tree}>
              {treeLoading && <div className={styles.treeEmpty}>Loading…</div>}
              {!treeLoading && folders.map((row) => (
                <div key={row.id} className={styles.treeRow} onClick={() => setTreeFolderId(row.id)}>
                  <span className={styles.treeGlyph}>{renderIconByName('folder-close', 15, FILE_TYPE_ICONS.folder.color)}</span>
                  <span className={styles.treeLabel}>{row.name}</span>
                </div>
              ))}
              {!treeLoading && codeFiles.map((row) => (
                <div
                  key={row.id}
                  className={`${styles.treeRow} ${activeId === row.id ? styles.treeRowActive : ''}`}
                  onClick={renameState?.fileId === row.id ? undefined : () => openTab(row)}
                >
                  <span className={styles.treeGlyph}><FileGlyph language={asLang(row.type)} size={16} /></span>
                  {renameState?.fileId === row.id ? (
                    <input
                      autoFocus
                      className={styles.renameInput}
                      value={renameState.value}
                      onChange={(e) => setRenameState((r) => (r ? { ...r, value: e.target.value } : r))}
                      onKeyDown={(e) => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') cancelRename(); }}
                      onBlur={commitRename}
                      onClick={(e) => e.stopPropagation()}
                      onFocus={(e) => e.target.select()}
                    />
                  ) : (
                    <span className={styles.treeLabel}>{row.name}</span>
                  )}
                </div>
              ))}
              {!treeLoading && folders.length === 0 && codeFiles.length === 0 && (
                <div className={styles.treeEmpty}>No code files here.</div>
              )}
            </div>
          </div>
        )}

        {/* Main — tabs + editor */}
        <div className={styles.main}>
          <div className={styles.tabbar}>
            <div className={styles.tabScroll}>
              {tabs.map((t, i) => (
                <div
                  key={t.fileId}
                  className={`${styles.tab} ${activeId === t.fileId ? styles.tabActive : ''}`}
                  onClick={() => setActiveId(t.fileId)}
                  onContextMenu={(e) => { e.preventDefault(); setTabMenu({ fileId: t.fileId, index: i, x: e.clientX, y: e.clientY }); }}
                >
                  <span className={styles.tabGlyph}><FileGlyph language={t.language} size={15} /></span>
                  <span className={styles.tabName}>{t.name}</span>
                  {t.saveState !== 'saved' && <span className={styles.tabDot} title={saveLabel(t.saveState)} />}
                  <button className={styles.tabClose} onClick={(e) => { e.stopPropagation(); closeTab(t.fileId); }} aria-label={`Close ${t.name}`}>
                    {renderIconByName('cross', 11, 'currentColor')}
                  </button>
                </div>
              ))}
              {/* "+" sits right after the last tab and adds a tab of the same
                  language as the active one (SQL → SQL, Python → Python). */}
              <button
                className={styles.tabAdd}
                onClick={() => createNewFile(activeTab?.language ?? 'sql')}
                aria-label={`New ${activeTab?.language === 'python' ? 'Python' : 'SQL'} file`}
                title={`New ${activeTab?.language === 'python' ? 'Python' : 'SQL'} file`}
              >
                {renderIconByName('add', 15, 'currentColor')}
              </button>
            </div>
          </div>

          {activeTab ? (
            <div className={styles.editorWrap}>
              <Editor
                key={activeTab.fileId}
                theme={darkMode ? 'codefile-dark' : 'codefile-light'}
                language={LANG_META[activeTab.language].monaco}
                value={activeTab.content}
                onChange={(v) => onChange(activeTab.fileId, v)}
                beforeMount={(monaco) => applyTheme(monaco, darkMode)}
                onMount={handleMount}
                loading={<div className={styles.editorLoading}>Loading editor…</div>}
                options={{
                  tabSize: activeTab.language === 'python' ? 4 : 2,
                  fontSize: 13,
                  fontFamily: "'SF Mono', 'Fira Code', 'JetBrains Mono', monospace",
                  minimap: { enabled: false },
                  wordWrap: 'on',
                  lineDecorationsWidth: 8,
                  padding: { top: 10 },
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                  renderLineHighlight: 'line',
                }}
              />
              {activeTab.content.trim() === '' && (
                <div className={styles.placeholder}>
                  {renderIconByName('code', 13, 'currentColor')} Start typing…
                </div>
              )}
            </div>
          ) : (
            <div className={styles.emptyMain}>
              <div className={styles.emptyInner}>
                <div className={styles.emptyGlyph}>{renderIconByName('code', 34, '#8b949e')}</div>
                <div className={styles.emptyTitle}>No file open</div>
                <div className={styles.emptyDesc}>Pick a SQL or Python file from the tree to start editing.</div>
              </div>
            </div>
          )}
        </div>
      </div>

      {tabMenu && menuTab && (
        <TabContextMenu
          open
          position={{ x: tabMenu.x, y: tabMenu.y }}
          onClose={() => setTabMenu(null)}
          index={tabs.findIndex((t) => t.fileId === tabMenu.fileId)}
          total={tabs.length}
          isPersisted
          onCloseTab={() => closeTab(tabMenu.fileId)}
          onCloseRight={() => closeWhere((_t, i, anchor) => i <= anchor, tabMenu.fileId)}
          onCloseLeft={() => closeWhere((_t, i, anchor) => i >= anchor, tabMenu.fileId)}
          onCloseOthers={() => closeWhere((t) => t.fileId === tabMenu.fileId, tabMenu.fileId)}
          onCloseAll={() => { setTabs([]); setActiveId(''); }}
          onClone={() => toast.info('Clone — coming soon')}
          onCopyUrl={() => { navigator.clipboard?.writeText(window.location.href); toast.success('URL copied'); }}
          onCopyPath={() => { navigator.clipboard?.writeText(menuTab.name); toast.success('Path copied'); }}
          onRename={() => startRename(tabMenu.fileId)}
          onMove={() => toast.info('Move — coming soon')}
          onTrash={() => trashTab(tabMenu.fileId)}
        />
      )}
    </div>
  );
}
