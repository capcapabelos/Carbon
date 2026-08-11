// app/(app)/[slug]/notebooks/NotebooksClient.tsx
//
// Notebooks — a new, standalone notebook shell (independent of the legacy
// JupyterHub-iframe feature: different route, different state model, no
// shared code). Visual-only for this pass: the tree, tabs and cells are
// pure client state — nothing here executes or persists yet, per the
// current scope. Same scope discipline as app/(app)/[slug]/dataprep.
'use client';

import { useCallback, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronRight } from '@carbon/icons-react';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import { workspaceShellViewPath } from '@/lib/workspace/openInWorkspaceShell';
import PlatformSidebar, {
  PLATFORM_SIDEBAR_WIDTH,
  PLATFORM_SIDEBAR_WIDTH_COLLAPSED,
} from '@/components/platform-shell/PlatformSidebar';
import { usePersistedSidebarExpanded } from '@/components/platform-shell/usePersistedSidebarExpanded';
import ProjectTreeSidebar from './components/ProjectTreeSidebar';
import FileTabBar from './components/FileTabBar';
import NotebookToolbar from './components/NotebookToolbar';
import StreamlitToolbar from './components/StreamlitToolbar';
import StreamlitEditorSplit from './components/StreamlitEditorSplit';
import CellList from './components/CellList';
import AddCellRow from './components/AddCellRow';
import TableOfContentsPanel from './components/TableOfContentsPanel';
import NotebookCellEditor from './components/NotebookCellEditor';
import { SEED_ROOT_ITEMS, INITIAL_OPEN_TABS, FIRST_STREAMLIT_APP_ID, buildProjectFolder } from './seedData';
import { collectFiles, findPath, updateEntry } from './treeOps';
import { buildEntriesFromUpload } from './uploadTree';
import type {
  CellType,
  CreateKind,
  FileLanguage,
  FolderEntry,
  NotebookCell,
  OpenableFile,
  OpenTab,
  PlainFile,
  TreeEntry,
} from './types';
import styles from './notebooks.module.css';

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

/** The four loose-file CreateKinds (everything handleCreate doesn't special-case
 *  as a project or a folder) — language + extension for the new file. */
const LOOSE_FILE_KIND: Record<'file' | 'sql' | 'python' | 'java', { language: FileLanguage; ext: string }> = {
  file: { language: 'text', ext: 'txt' },
  sql: { language: 'sql', ext: 'sql' },
  python: { language: 'python', ext: 'py' },
  java: { language: 'java', ext: 'java' },
};

interface NotebooksClientProps {
  /** 'streamlit' lands on the project's streamlit_app.py tab instead of
   *  the notebook — see page.tsx for where this is read from the URL. */
  initialTab?: string;
}

export default function NotebooksClient({ initialTab }: NotebooksClientProps) {
  const router = useRouter();
  const slug = useWorkspaceSlug();

  const [rootItems, setRootItems] = useState<TreeEntry[]>(SEED_ROOT_ITEMS);
  const [openTabs, setOpenTabs] = useState<OpenTab[]>(INITIAL_OPEN_TABS);
  // Already one of the two INITIAL_OPEN_TABS — `initialTab` just picks
  // which one starts active.
  const [activeTabId, setActiveTabId] = useState<string>(
    initialTab === 'streamlit' ? FIRST_STREAMLIT_APP_ID : INITIAL_OPEN_TABS[0].id,
  );
  const [tocCollapsed, setTocCollapsed] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = usePersistedSidebarExpanded();

  // ── Resolve the active tab to its file ────────────────────────────────
  const filesById = useMemo(() => {
    const map = new Map<string, OpenableFile>();
    for (const file of collectFiles(rootItems)) map.set(file.id, file);
    return map;
  }, [rootItems]);

  const activeTab = openTabs.find((t) => t.id === activeTabId) ?? null;
  const activeFile = activeTab ? (filesById.get(activeTab.fileId) ?? null) : null;
  const activeNotebook = activeFile?.kind === 'notebook' ? activeFile : null;
  const isStreamlitApp = activeFile?.kind === 'file' && activeFile.role === 'streamlit-app';

  // Full path (root → file, inclusive) shown left-aligned at the top of the
  // content pane — every kind (notebook, .java, .sql, whatever) gets one,
  // since a flat filename stops being enough context once folders nest.
  const activeFilePath = useMemo(
    () => (activeFile ? findPath(rootItems, activeFile.id) : null),
    [rootItems, activeFile],
  );

  // ── Tabs ───────────────────────────────────────────────────────────────
  const openFile = useCallback((file: OpenableFile) => {
    setOpenTabs((prev) => {
      if (prev.some((t) => t.fileId === file.id)) return prev;
      const tab: OpenTab = { id: file.id, fileId: file.id, fileName: file.fileName, kind: file.kind, closable: true };
      return [...prev, tab];
    });
    setActiveTabId(file.id);
  }, []);

  const handleCloseTab = useCallback((tabId: string) => {
    setOpenTabs((prev) => {
      if (prev.length === 1) return prev;
      const index = prev.findIndex((t) => t.id === tabId);
      if (index === -1) return prev;
      const next = prev.filter((t) => t.id !== tabId);
      setActiveTabId((current) => (current === tabId ? next[Math.max(0, index - 1)].id : current));
      return next;
    });
  }, []);

  const handleAddTab = useCallback(() => {
    // No file picker this pass — cycles to the next not-yet-open file
    // anywhere in the tree, so the "+" button does something real without
    // a full file-tree CRUD surface.
    const next = collectFiles(rootItems).find((f) => !openTabs.some((t) => t.fileId === f.id));
    if (next) openFile(next);
  }, [rootItems, openTabs, openFile]);

  // ── Cells (active notebook only) ──────────────────────────────────────
  const updateActiveNotebookCells = useCallback(
    (updater: (cells: NotebookCell[]) => NotebookCell[]) => {
      if (!activeNotebook) return;
      const targetId = activeNotebook.id;
      setRootItems((prev) =>
        updateEntry(prev, targetId, (entry) =>
          entry.kind === 'notebook' ? { ...entry, cells: updater(entry.cells) } : entry,
        ),
      );
    },
    [activeNotebook],
  );

  const handleChangeCell = useCallback(
    (id: string, patch: Partial<NotebookCell>) => {
      updateActiveNotebookCells((cells) => cells.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    },
    [updateActiveNotebookCells],
  );

  const handleDeleteCell = useCallback(
    (id: string) => {
      updateActiveNotebookCells((cells) => (cells.length === 1 ? cells : cells.filter((c) => c.id !== id)));
    },
    [updateActiveNotebookCells],
  );

  const handleMoveCell = useCallback(
    (id: string, direction: 'up' | 'down') => {
      updateActiveNotebookCells((cells) => {
        const index = cells.findIndex((c) => c.id === id);
        const targetIndex = direction === 'up' ? index - 1 : index + 1;
        if (index === -1 || targetIndex < 0 || targetIndex >= cells.length) return cells;
        const next = [...cells];
        [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
        return next;
      });
    },
    [updateActiveNotebookCells],
  );

  const handleToggleCollapsed = useCallback(
    (id: string) => {
      updateActiveNotebookCells((cells) => cells.map((c) => (c.id === id ? { ...c, collapsed: !c.collapsed } : c)));
    },
    [updateActiveNotebookCells],
  );

  const handleAppendCell = useCallback(
    (type: CellType) => {
      const cell: NotebookCell = { id: nextId('cell'), type, name: '', source: '', collapsed: false };
      updateActiveNotebookCells((cells) => [...cells, cell]);
    },
    [updateActiveNotebookCells],
  );

  // ── "+ Add new" — seven creatable kinds, see ProjectTreeSidebar.tsx ───
  const handleCreate = useCallback(
    (kind: CreateKind) => {
      if (kind === 'notebook' || kind === 'streamlit-app') {
        const id = nextId('proj');
        const { folder, notebook, streamlitApp } = buildProjectFolder(id, `Untitled ${rootItems.length}`);
        setRootItems((prev) => [folder, ...prev]);
        openFile(kind === 'notebook' ? notebook : streamlitApp);
        return;
      }
      if (kind === 'folder') {
        const folder: FolderEntry = { id: nextId('folder'), kind: 'folder', name: 'New folder', children: [] };
        setRootItems((prev) => [folder, ...prev]);
        return;
      }
      const { language, ext } = LOOSE_FILE_KIND[kind];
      const file: PlainFile = { id: nextId('file'), kind: 'file', fileName: `untitled.${ext}`, language, content: '' };
      setRootItems((prev) => [file, ...prev]);
      openFile(file);
    },
    [rootItems.length, openFile],
  );

  // ── Upload — both entries funnel into the same handler; buildEntriesFromUpload
  // rebuilds nested folders from a directory pick, or flat files otherwise. ──
  const handleUpload = useCallback(
    async (fileList: FileList) => {
      const entries = await buildEntriesFromUpload(fileList);
      setRootItems((prev) => [...entries, ...prev]);
      const [firstFile] = collectFiles(entries);
      if (firstFile) openFile(firstFile);
    },
    [openFile],
  );

  const handleJumpToCell = useCallback((cellId: string) => {
    document.getElementById(`cell-anchor-${cellId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  return (
    <>
      <PlatformSidebar
        activeId="projects.workspaces"
        expanded={sidebarExpanded}
        onExpandedChange={setSidebarExpanded}
        onNavigate={(id) => {
          if (id === 'home') {
            router.push(buildWorkspacePath(slug, '/dashboard'));
          } else if (id === 'catalog.warehouse-explorer') {
            router.push(buildWorkspacePath(slug, '/warehouse'));
          } else if (id === 'sql.sql-editor') {
            router.push(workspaceShellViewPath(slug, 'sql-editor'));
          } else if (id === 'projects.workspaces') {
            router.push(workspaceShellViewPath(slug, 'workspace-home'));
          } else if (id === 'data.ingestion') {
            router.push(workspaceShellViewPath(slug, 'integrations'));
          }
        }}
      />
      <div
        className={styles.shell}
        style={{
          marginInlineStart: sidebarExpanded ? PLATFORM_SIDEBAR_WIDTH : PLATFORM_SIDEBAR_WIDTH_COLLAPSED,
        }}
      >
        <FileTabBar
          tabs={openTabs}
          activeTabId={activeTabId}
          onSelect={setActiveTabId}
          onClose={handleCloseTab}
          onAddTab={handleAddTab}
        />

        {isStreamlitApp ? <StreamlitToolbar /> : <NotebookToolbar />}

        <div className={styles.body}>
          <ProjectTreeSidebar
            items={rootItems}
            activeFileId={activeFile?.id ?? null}
            onSelectFile={openFile}
            onCreate={handleCreate}
            onUploadFiles={handleUpload}
            onUploadFolder={handleUpload}
          />

          <div className={styles.canvasArea}>
            {activeFilePath && (
              <div className={styles.filePathBar}>
                {['My Workspace', ...activeFilePath].map((seg, i, arr) => (
                  <span key={i} className={styles.filePathSeg}>
                    {i > 0 && <ChevronRight size={12} className={styles.filePathChevron} />}
                    <span className={i === arr.length - 1 ? styles.filePathCurrent : undefined}>{seg}</span>
                  </span>
                ))}
              </div>
            )}
            {activeNotebook ? (
              <>
                <CellList
                  cells={activeNotebook.cells}
                  onChangeCell={handleChangeCell}
                  onDeleteCell={handleDeleteCell}
                  onMoveCell={handleMoveCell}
                  onToggleCollapsed={handleToggleCollapsed}
                />
                <AddCellRow onAdd={handleAppendCell} />
              </>
            ) : activeFile?.kind === 'file' ? (
              isStreamlitApp ? (
                <StreamlitEditorSplit key={activeFile.id} file={activeFile} />
              ) : (
                <PlainFileView key={activeFile.id} file={activeFile} />
              )
            ) : null}
          </div>

          {activeNotebook && (
            <TableOfContentsPanel
              cells={activeNotebook.cells}
              collapsed={tocCollapsed}
              onToggleCollapsed={() => setTocCollapsed((v) => !v)}
              onJumpToCell={handleJumpToCell}
            />
          )}
        </div>
      </div>
    </>
  );
}

const MONACO_LANGUAGE_BY_FILE_LANGUAGE: Record<FileLanguage, string> = {
  python: 'python',
  sql: 'pgsql',
  java: 'java',
  toml: 'ini', // Monaco has no native TOML grammar; ini reads close enough.
  yaml: 'yaml',
  text: 'plaintext',
};

const PLACEHOLDER_LABEL_BY_FILE_LANGUAGE: Record<FileLanguage, string> = {
  python: 'Python',
  sql: 'SQL',
  java: 'Java',
  toml: 'TOML',
  yaml: 'YAML',
  text: 'text',
};

// Plain single-buffer view for a loose file tab (.streamlit/config.toml,
// pyproject.toml, snowflake.yml, an uploaded file, …) — no cell chrome,
// just the file's content. Client-only state; edits here don't persist.
function PlainFileView({ file }: { file: PlainFile }) {
  const [content, setContent] = useState(file.content);
  return (
    <div className={styles.cellList}>
      <div className={styles.cell}>
        <NotebookCellEditor
          type="python"
          languageOverride={MONACO_LANGUAGE_BY_FILE_LANGUAGE[file.language]}
          placeholderLabel={PLACEHOLDER_LABEL_BY_FILE_LANGUAGE[file.language]}
          value={content}
          onChange={setContent}
          onRunRequested={() => {}}
        />
      </div>
    </div>
  );
}
