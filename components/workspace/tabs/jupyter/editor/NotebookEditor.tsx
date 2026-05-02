// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/jupyter/editor/NotebookEditor.tsx — PR-J2.1
// ═══════════════════════════════════════════════════════════════════
// Parent shell of the Jupyter notebook editor. JupyterLab-style layout
// with a Microsoft Fluent feel: clean borders, subtle hovers, compact
// rows. Geometry mirrors the reference screenshot:
//
//   ┌──────────────────── menuBar ────────────────────┐
//   │ leftRail │ fileBrowser │ tabBar+content │ right │
//   └────────────────────── bottomBar ────────────────┘
//
// Each region is a real child component (parts/*) wired up here. Slot
// props remain so future PRs (lineage panel, dataset side panel,
// Palantir chrome) can override the defaults without touching the
// shell.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useRef, useCallback } from 'react';
import styles from './notebookEditor.module.css';

import JupyterMenuBar from './parts/JupyterMenuBar';
import LeftRail, { type LeftRailItem } from './parts/LeftRail';
import FileBrowser, { type BrowserFile } from './parts/FileBrowser';
import TabBar, { type EditorTab } from './parts/TabBar';
import Launcher from './parts/Launcher';
import RightRail from './parts/RightRail';
import BottomBar from './parts/BottomBar';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

export interface NotebookSummary {
  id: string;
  name: string;
  project_id: string;
  project_name?: string;
  parent_id: string | null;
  metadata?: Record<string, any>;
  created_at: string;
  updated_at: string;
}

interface NotebookEditorProps {
  notebook: NotebookSummary;
  onBack: () => void;

  menuBarSlot?: React.ReactNode;
  leftRailSlot?: React.ReactNode;
  fileBrowserSlot?: React.ReactNode;
  tabBarSlot?: React.ReactNode;
  tabContentSlot?: React.ReactNode;
  rightRailSlot?: React.ReactNode;
  bottomBarSlot?: React.ReactNode;
}

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function NotebookEditor({
  notebook,
  onBack,
  menuBarSlot,
  leftRailSlot,
  fileBrowserSlot,
  tabBarSlot,
  tabContentSlot,
  rightRailSlot,
  bottomBarSlot,
}: NotebookEditorProps) {
  // Default tab set: the open notebook + a first Launcher tab.
  // Multiple Launchers can coexist (JupyterLab parity), each with a
  // unique id minted by `launcherCounter`.
  const launcherCounter = useRef(1);
  const defaultTabs: EditorTab[] = [
    { id: notebook.id, kind: 'notebook', name: notebook.name },
    { id: `launcher-${launcherCounter.current}`, kind: 'launcher', name: 'Launcher' },
  ];

  const [tabs, setTabs] = useState<EditorTab[]>(defaultTabs);
  const [activeTabId, setActiveTabId] = useState<string>(defaultTabs[1].id);
  const [activeRail, setActiveRail] = useState<LeftRailItem>('files');

  const handleTabClose = (id: string) => {
    setTabs(prev => {
      const next = prev.filter(t => t.id !== id);
      if (id === activeTabId && next.length > 0) {
        setActiveTabId(next[next.length - 1].id);
      }
      return next;
    });
  };

  // Both `+` affordances (FileBrowser blue button and TabBar trailing
  // `+`) call this — every click mints a fresh Launcher tab.
  const openNewLauncher = useCallback(() => {
    launcherCounter.current += 1;
    const id = `launcher-${launcherCounter.current}`;
    setTabs(prev => [...prev, { id, kind: 'launcher', name: 'Launcher' }]);
    setActiveTabId(id);
  }, []);

  // Single-row mock listing: the notebook itself in the same folder.
  const browserFiles: BrowserFile[] = [
    { id: notebook.id, name: notebook.name, kind: 'notebook', updatedAt: notebook.updated_at },
  ];

  const activeTab = tabs.find(t => t.id === activeTabId) ?? tabs[0];

  return (
    <div className={styles.shell}>
      {/* ── Menu bar ── */}
      {menuBarSlot ?? <JupyterMenuBar onBack={onBack} />}

      {/* ── Body ── */}
      <div className={styles.body}>
        {leftRailSlot ?? (
          <LeftRail active={activeRail} onSelect={setActiveRail} />
        )}

        {fileBrowserSlot ?? (
          <FileBrowser
            folderName={notebook.project_name || 'Untitled Folder'}
            files={browserFiles}
            selectedId={notebook.id}
            onOpen={(f) => {
              if (!tabs.find(t => t.id === f.id)) {
                setTabs(prev => [...prev, { id: f.id, kind: 'notebook', name: f.name }]);
              }
              setActiveTabId(f.id);
            }}
            onNewLauncher={openNewLauncher}
          />
        )}

        <section className={styles.center}>
          {tabBarSlot ?? (
            <TabBar
              tabs={tabs}
              activeId={activeTabId}
              onSelect={setActiveTabId}
              onClose={handleTabClose}
              onAdd={openNewLauncher}
            />
          )}
          <div className={styles.tabContent}>
            {tabContentSlot ?? (
              activeTab?.kind === 'launcher'
                ? <Launcher folderName={notebook.project_name || 'Untitled Folder'} />
                : <NotebookContentPlaceholder name={activeTab?.name || notebook.name} />
            )}
          </div>
        </section>

        {rightRailSlot ?? <RightRail />}
      </div>

      {/* ── Bottom bar ── */}
      {bottomBarSlot ?? (
        <BottomBar
          launcherCount={tabs.filter(t => t.kind === 'launcher').length}
        />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// NOTEBOOK CONTENT PLACEHOLDER — cell renderer lands in PR-J2.x.
// ─────────────────────────────────────────────────────────────────

function NotebookContentPlaceholder({ name }: { name: string }) {
  return (
    <div className={styles.notebookPlaceholder}>
      <div className={styles.notebookPlaceholderInner}>
        <div className={styles.notebookPlaceholderTitle}>{name}</div>
        <div className={styles.notebookPlaceholderHint}>
          Cell renderer arrives in the next sub-phase. Use the Launcher tab to
          create a new Python notebook, console or terminal in the meantime.
        </div>
      </div>
    </div>
  );
}
