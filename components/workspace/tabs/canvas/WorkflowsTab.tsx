// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/canvas/WorkflowsTab.tsx — v12.0
//
// Paradigm: Home shows PROJECTS (folders). Each project opens a
// Folder View where canvas sheets (CanvasBody instances) live.
// Cards (Workflows / Templates) are promoted inside the folder view.
//
// Views: home → folder → editor
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { toast } from 'sonner';
import CanvasBody from '@/components/dashboard/canvas/body/CanvasBody';
import CanvasPreview from '@/components/dashboard/canvas/preview/CanvasPreview';
import WorkflowOutputFolderModal from './outputfolder/WorkflowOutputFolderModal';
import type { WorkflowFolderResult } from './outputfolder/WorkflowOutputFolderModal';
import styles from './workflows.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

// Agent
import { useProjectAgent } from './useagent/useProjectAgent';
import { AgentModelSelector } from './useagent/AgentModelSelector';
import { AgentChatPanel } from '@/components/dashboard/canvas/agent/AgentChatPanel';
import { useCanvasAgent } from '@/components/dashboard/canvas/use/useCanvasAgent';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

interface CanvasWorkflow {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
  nodeCount?: number;
  tags?: string[];
  folderId?: string;
  folderPath?: string;
  /** Raw nodes from the API — fed directly into CanvasPreview */
  rawNodes?: any[];
  /** Raw connections from the API — fed directly into CanvasPreview */
  rawConnections?: Record<string, any>;
}

/** A project_files folder entry shown on Home */
interface WorkflowProject {
  id: string;
  name: string;
  projectId: string;
  projectName: string;
  folderPath: string;
  createdAt: string;
  updatedAt: string;
  sheetCount: number;
}

type HomeTab = 'recents' | 'all' | 'archived';
type View = 'home' | 'folder' | 'editor';

// ─────────────────────────────────────────────────────────────────
// SESSION PERSISTENCE
// ─────────────────────────────────────────────────────────────────

const WF_KEY = 'workflows_tab_nav';

interface WfNav {
  view: View;
  homeTab: HomeTab;
  activeWorkflowId: string | null;
  activeFolder: WorkflowFolderResult | null;
}

function saveNav(s: WfNav) { try { sessionStorage.setItem(WF_KEY, JSON.stringify(s)); } catch {} }
function restoreNav(): WfNav | null {
  try { const r = sessionStorage.getItem(WF_KEY); if (!r) return null; const p = JSON.parse(r); return p?.view ? p : null; } catch { return null; }
}

function timeAgo(iso: string): string {
  const d = Date.now() - new Date(iso).getTime();
  if (d < 60000) return 'Just now';
  if (d < 3600000) return `${Math.floor(d / 60000)}m ago`;
  if (d < 86400000) return `${Math.floor(d / 3600000)}h ago`;
  return `${Math.floor(d / 86400000)}d ago`;
}

// ─────────────────────────────────────────────────────────────────
// ICONS (inline SVG — Foundry-style)
// ─────────────────────────────────────────────────────────────────

const IconWorkflow = () => (
  <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
    <rect x="3" y="11" width="7" height="7" rx="1.5" className={styles.iconRect} />
    <rect x="22" y="4" width="7" height="7" rx="1.5" className={styles.iconRect} />
    <rect x="22" y="21" width="7" height="7" rx="1.5" className={styles.iconRect} />
    <path d="M10 14.5h5l4-6.5h3M10 14.5h5l4 6.5h3" className={styles.iconPath} />
  </svg>
);

const IconTemplate = () => (
  <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
    <rect x="5" y="3" width="22" height="26" rx="2.5" className={styles.iconRect} />
    <path d="M10 10h12M10 15h8M10 20h10" className={styles.iconPath} />
    <circle cx="24" cy="24" r="5" className={styles.iconCircle} />
    <path d="M24 22v4M22 24h4" className={styles.iconPath} />
  </svg>
);

const IconFolder = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
    <path d="M2 5.5A1.5 1.5 0 013.5 4h3.172a1 1 0 01.707.293L8.586 5.5H14.5A1.5 1.5 0 0116 7v6.5a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 012 13.5V5.5z" />
  </svg>
);

const IconSheet = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
    <rect x="3" y="2" width="12" height="14" rx="1.5" className={styles.iconRect} />
    <path d="M6 6h6M6 9h4M6 12h5" className={styles.iconPath} />
  </svg>
);

const IconBack = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10 12L6 8l4-4" />
  </svg>
);

const IconSearch = () => (
  <svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6">
    <circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" />
  </svg>
);

const IconPlus = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <path d="M8 3v10M3 8h10" />
  </svg>
);

const IconChevron = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <path d="M6 4l4 4-4 4" />
  </svg>
);

const IconArchive = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <rect x="2" y="3" width="12" height="3" rx="1" /><path d="M3 6v7a1 1 0 001 1h8a1 1 0 001-1V6" /><path d="M6.5 9.5h3" />
  </svg>
);

const IconAgent = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M8 5.5V3H6" /><rect x="3.5" y="5.5" width="9" height="7.5" rx="1.5" />
    <path d="M1.5 9.5h1M13.5 9.5h1M6 9v1.5M10 9v1.5" />
  </svg>
);

const IconEmptyProjects = () => (
  <svg width="44" height="44" viewBox="0 0 48 48" fill="none" className={styles.emptyIcon}>
    <path d="M8 14a3 3 0 013-3h8.686a3 3 0 012.121.879L24.121 14H37a3 3 0 013 3v18a3 3 0 01-3 3H11a3 3 0 01-3-3V14z"
      className={styles.iconRect} />
    <path d="M8 18h32" className={styles.iconPath} />
    <path d="M20 26h8M24 22v8" className={styles.iconPath} />
  </svg>
);

const IconEmptySheets = () => (
  <svg width="44" height="44" viewBox="0 0 48 48" fill="none" className={styles.emptyIcon}>
    <rect x="10" y="6" width="20" height="26" rx="3" className={styles.iconRect} />
    <rect x="18" y="16" width="20" height="26" rx="3" className={styles.iconRect} />
    <path d="M24 26h8M28 22v8" className={styles.iconPath} />
  </svg>
);

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function WorkflowsTab() {
  const { user } = useUser();
  const userId = user?.id || '';
  const { darkMode } = useDarkMode();
  const ws = useWorkspace();
  const { currentView } = ws;

  const savedNav = useRef(restoreNav());
  const ds0 = (currentView as any)?.deepState;
  const hasDeepState = !!(ds0?.workflowId);

  // ── View state ──
  const [view, setView] = useState<View>(hasDeepState ? 'home' : (savedNav.current?.view || 'home'));
  const [homeTab, setHomeTab] = useState<HomeTab>(savedNav.current?.homeTab || 'recents');
  const [searchQuery, setSearchQuery] = useState('');

  // ── Projects (folders) on Home ──
  const [projects, setProjects] = useState<WorkflowProject[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // ── Output folder modal ──
  const [showOutputModal, setShowOutputModal] = useState(false);

  // ── Agent ──
  const [showAgentSelector, setShowAgentSelector] = useState(false);

  // ── Folder view state ──
  const [activeFolder, setActiveFolder] = useState<WorkflowFolderResult | null>(savedNav.current?.activeFolder || null);
  const [folderSheets, setFolderSheets] = useState<CanvasWorkflow[]>([]);
  const [isFolderLoading, setIsFolderLoading] = useState(false);

  // ── Agent hook (must be after activeFolder) ──
  const projectAgent = useProjectAgent({
    projectFolderId: activeFolder?.folderId || null,
    userId,
  });

  // ── Editor state ──
  const [activeWorkflow, setActiveWorkflow] = useState<CanvasWorkflow | null>(null);
  const [workflowName, setWorkflowName] = useState('');

  const pendingId = useRef<string | null>(hasDeepState ? null : (savedNav.current?.activeWorkflowId || null));
  const deepConsumed = useRef<string | null>(null);
  const pendingDeep = useRef<Record<string, any> | null>(null);

  // ── Persist ──
  useEffect(() => {
    saveNav({
      view,
      homeTab,
      activeWorkflowId: activeWorkflow?.id || null,
      activeFolder,
    });
  }, [view, homeTab, activeWorkflow, activeFolder]);

  // ════════════════════════════════════════════════════════════════
  // DATA FETCHING
  // ════════════════════════════════════════════════════════════════

  /** Fetch project folders that contain workflows */
  const loadProjects = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const res = await fetch('/api/canvas-workflows?limit=500&sortBy=updatedAt&sortOrder=desc', {
        headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
      });
      const result = await res.json();
      if (result.success && result.data) {
        const allWfs: any[] = result.data;

        // Group by folderId to build project list
        const folderMap = new Map<string, WorkflowProject>();

        for (const w of allWfs) {
          if (!w.folderId) continue;
          if (folderMap.has(w.folderId)) {
            const p = folderMap.get(w.folderId)!;
            p.sheetCount++;
            if (new Date(w.updatedAt) > new Date(p.updatedAt)) p.updatedAt = w.updatedAt;
            // Fill projectId if first entry didn't have it
            if (!p.projectId && w.projectId) p.projectId = w.projectId;
          } else {
            const pathParts = (w.folderPath || '').split('/').filter(Boolean);
            const folderName = pathParts[pathParts.length - 1] || w.name || 'Untitled';

            folderMap.set(w.folderId, {
              id: w.folderId,
              name: folderName,
              projectId: w.projectId || '',
              projectName: pathParts.length > 1 ? pathParts[0] : '',
              folderPath: w.folderPath || `/${folderName}`,
              createdAt: w.createdAt,
              updatedAt: w.updatedAt,
              sheetCount: 1,
            });
          }
        }

        const projectList = Array.from(folderMap.values())
          .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));

        // Merge with existing projects that may have 0 sheets (optimistically inserted)
        setProjects(prev => {
          const knownIds = new Set(projectList.map(p => p.id));
          // Keep previously known projects with 0 sheets that aren't in the new list
          const emptyKept = prev.filter(p => p.sheetCount === 0 && !knownIds.has(p.id));
          return [...projectList, ...emptyKept];
        });
      }
    } catch (err) {
      console.error('[WorkflowsTab] Load projects failed:', err);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => { loadProjects(); }, [loadProjects]);

  /** Load sheets inside a folder */
  const loadFolderSheets = useCallback(async (folderId: string) => {
    if (!userId) return;
    setIsFolderLoading(true);
    try {
      const res = await fetch(`/api/canvas-workflows?limit=100&folderId=${folderId}&sortBy=updatedAt&sortOrder=desc`, {
        headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
      });
      const result = await res.json();
      if (result.success && result.data) {
        setFolderSheets(result.data.map((w: any) => ({
          id: w.id,
          name: w.name || 'Untitled Sheet',
          description: w.description,
          isActive: w.isActive,
          isArchived: w.isArchived,
          createdAt: w.createdAt,
          updatedAt: w.updatedAt,
          nodeCount: w.nodes?.length || 0,
          tags: w.tags || [],
          folderId: w.folderId || undefined,
          // Store raw data — CanvasPreview handles deserialization
          rawNodes: w.nodes || [],
          rawConnections: w.connections || {},
        })));
      }
    } catch (err) {
      console.error('[WorkflowsTab] Load folder sheets failed:', err);
    } finally {
      setIsFolderLoading(false);
    }
  }, [userId]);

  // ── Deep navigation (external link into specific workflow) ──
  useEffect(() => {
    const ds = (currentView as any)?.deepState; if (ds?.workflowId) pendingDeep.current = ds;
  }, [currentView]);

  useEffect(() => {
    const ds = (currentView as any)?.deepState || pendingDeep.current;
    if (!ds?.workflowId) return;
    const key = `wf-${ds.workflowId}`;
    if (deepConsumed.current === key || !userId) return;
    deepConsumed.current = key; pendingDeep.current = null;
    (async () => {
      try {
        const res = await fetch(`/api/canvas-workflows/${ds.workflowId}`, { headers: { 'X-User-Id': userId } });
        const r = await res.json(); if (!r.success) throw new Error(r.error);
        const w = r.data;
        setActiveWorkflow({ id: w.id, name: w.name, description: w.description, isActive: w.isActive, isArchived: w.isArchived, createdAt: w.createdAt, updatedAt: w.updatedAt, nodeCount: w.nodes?.length || 0, folderId: w.folderId });
        setWorkflowName(w.name); setView('editor');
      } catch (err: any) { toast.error(`Failed: ${err.message}`); setView('home'); }
    })();
  }, [currentView, userId]);

  // ── Restore folder view from session ──
  useEffect(() => {
    if (savedNav.current?.view === 'folder' && savedNav.current.activeFolder?.folderId) {
      loadFolderSheets(savedNav.current.activeFolder.folderId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ════════════════════════════════════════════════════════════════
  // HANDLERS
  // ════════════════════════════════════════════════════════════════

  /** "New project" → open output folder modal */
  const handleNewProject = useCallback(() => {
    setShowOutputModal(true);
  }, []);

  /** Fired immediately when folder is created/selected in modal — optimistic insert */
  const handleProjectCreated = useCallback((folder: WorkflowFolderResult) => {
    const now = new Date().toISOString();
    setProjects(prev => {
      // Avoid duplicates
      if (prev.some(p => p.id === folder.folderId)) return prev;
      return [{
        id: folder.folderId,
        name: folder.folderName,
        projectId: folder.projectId,
        projectName: folder.projectName,
        folderPath: folder.folderPath,
        createdAt: now,
        updatedAt: now,
        sheetCount: 0,
      }, ...prev];
    });
  }, []);

  /** After user clicks "Abrir proyecto" → open folder view */
  const handleFolderConfirm = useCallback((folder: WorkflowFolderResult) => {
    setShowOutputModal(false);
    setActiveFolder(folder);
    setView('folder');
    loadFolderSheets(folder.folderId);
    loadProjects();
  }, [loadFolderSheets, loadProjects]);

  /** Open a project from Home → folder view */
  const handleOpenProject = useCallback((proj: WorkflowProject) => {
    setActiveFolder({
      folderId: proj.id,
      folderName: proj.name,
      folderPath: proj.folderPath,
      projectId: proj.projectId,
      projectName: proj.projectName,
    });
    setView('folder');
    loadFolderSheets(proj.id);
  }, [loadFolderSheets]);

  // ── Inline rename state ──
  const [editingSheetId, setEditingSheetId] = useState<string | null>(null);
  const [editingSheetName, setEditingSheetName] = useState('');

  /** Create a new sheet inside the active folder — stays in folder view for rename */
  const handleNewSheet = useCallback(async () => {
    if (!userId || !activeFolder) return;
    try {
      const defaultName = `Sheet – ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`;

      // Single call — backend handles dual insert (project_file + canvas_workflow)
      const res = await fetch('/api/canvas-workflows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
        body: JSON.stringify({
          name: defaultName,
          nodes: [],
          connections: {},
          settings: {},
          meta: {},
          tags: [],
          folderId: activeFolder.folderId,
          folderPath: activeFolder.folderPath,
          projectId: activeFolder.projectId,
        }),
      });
      const r = await res.json();
      if (!r.success) throw new Error(r.error);
      const w = r.data;

      // Add to list and enter inline rename mode
      const newWf: CanvasWorkflow = {
        id: w.id, name: w.name, description: w.description,
        isActive: false, isArchived: false,
        createdAt: w.createdAt, updatedAt: w.updatedAt, nodeCount: 0,
        folderId: activeFolder.folderId,
        rawNodes: [],
        rawConnections: {},
      };
      setFolderSheets(prev => [newWf, ...prev]);
      setEditingSheetId(w.id);
      setEditingSheetName(w.name);
    } catch (err: any) { toast.error(err.message); }
  }, [userId, activeFolder]);

  /** Commit an inline sheet rename — persists to canvas_workflow + project_file mirror */
  const handleSheetRenameCommit = useCallback(async (sheetId: string, newName: string) => {
    const finalName = newName.trim();
    setEditingSheetId(null);

    // Find the sheet
    const sheet = folderSheets.find(s => s.id === sheetId);
    if (!sheet) return;

    // If name didn't change or is empty, keep the original
    if (!finalName || finalName === sheet.name) return;

    // Optimistic update in local state
    setFolderSheets(prev => prev.map(s => s.id === sheetId ? { ...s, name: finalName } : s));

    try {
      // 1. Update canvas_workflow name
      await fetch(`/api/canvas-workflows/${sheetId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
        body: JSON.stringify({ name: finalName }),
      });

      // 2. Update mirrored project_file name (linked via source_id by backend)
      if (activeFolder?.projectId) {
        try {
          const params = new URLSearchParams({
            userId,
            projectId: activeFolder.projectId,
            parentId: activeFolder.folderId,
          });
          const filesRes = await fetch(`/api/projects?${params}`);
          if (filesRes.ok) {
            const filesData = await filesRes.json();
            const mirrorFile = (filesData.files || []).find(
              (f: any) => f.source_id === sheetId
            );
            if (mirrorFile) {
              await fetch('/api/projects', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  userId,
                  id: mirrorFile.id,
                  type: 'file',
                  updates: { name: finalName },
                }),
              });
            }
          }
        } catch {
          // Non-blocking — rename still works for the workflow
        }
      }
    } catch (err: any) {
      // Revert on failure
      setFolderSheets(prev => prev.map(s => s.id === sheetId ? { ...s, name: sheet.name } : s));
      toast.error('Failed to rename sheet');
    }
  }, [userId, activeFolder, folderSheets]);

  /** Open a sheet from folder view → editor */
  const handleOpenSheet = useCallback((wf: CanvasWorkflow) => {
    setActiveWorkflow(wf); setWorkflowName(wf.name); setView('editor');
  }, []);

  /** Back from editor → folder view */
  const handleBackFromEditor = useCallback(() => {
    if (activeFolder) {
      setView('folder');
      setActiveWorkflow(null);
      setWorkflowName('');
      loadFolderSheets(activeFolder.folderId);
    } else {
      setView('home');
      setActiveWorkflow(null);
      setWorkflowName('');
      loadProjects();
    }
  }, [activeFolder, loadFolderSheets, loadProjects]);

  /** Back from folder → home */
  const handleBackToHome = useCallback(() => {
    setView('home');
    setActiveWorkflow(null);
    setWorkflowName('');
    setActiveFolder(null);
    setFolderSheets([]);
    loadProjects();
  }, [loadProjects]);

  /** Archive a sheet — also trashes its mirrored project_file */
  const handleArchiveSheet = useCallback(async (wf: CanvasWorkflow, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!userId) return;
    try {
      // Archive the canvas_workflow
      await fetch(`/api/canvas-workflows/${wf.id}`, { method: 'DELETE', headers: { 'X-User-Id': userId } });

      // Also trash the mirrored project_file (linked via source_id by backend)
      if (activeFolder?.projectId) {
        try {
          const params = new URLSearchParams({
            userId,
            projectId: activeFolder.projectId,
            parentId: activeFolder.folderId,
          });
          const filesRes = await fetch(`/api/projects?${params}`);
          if (filesRes.ok) {
            const filesData = await filesRes.json();
            const mirrorFile = (filesData.files || []).find(
              (f: any) => f.source_id === wf.id
            );
            if (mirrorFile) {
              await fetch(`/api/projects?userId=${userId}&id=${mirrorFile.id}&type=file`, {
                method: 'DELETE',
              });
            }
          }
        } catch {
          // Non-blocking
        }
      }

      toast.success('Sheet archived');
      if (activeFolder) loadFolderSheets(activeFolder.folderId);
      loadProjects();
    } catch { toast.error('Failed to archive'); }
  }, [userId, activeFolder, loadFolderSheets, loadProjects]);

  // ── CanvasBody callbacks ──
  const handleExecute = useCallback(() => { toast.info('Executing…', { icon: '🚀' }); }, []);
  const handleSave = useCallback(() => { toast.success('Saved', { icon: '💾' }); }, []);
  const handleLoaded = useCallback((_id: string, name: string) => { setWorkflowName(name); }, []);
  const handleCreated = useCallback((id: string, name: string) => {
    setWorkflowName(name);
    if (activeWorkflow && id !== activeWorkflow.id) setActiveWorkflow(p => p ? { ...p, id, name } : null);
  }, [activeWorkflow]);

  // ── Derived data for Home ──
  const filteredProjects = useMemo(() => {
    if (!searchQuery) return projects;
    const q = searchQuery.toLowerCase();
    return projects.filter(p => p.name.toLowerCase().includes(q) || p.folderPath.toLowerCase().includes(q));
  }, [projects, searchQuery]);

  const homeList = useMemo(() => {
    switch (homeTab) {
      case 'recents': return [...filteredProjects].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)).slice(0, 12);
      case 'all': return filteredProjects;
      case 'archived': return [];
      default: return filteredProjects;
    }
  }, [filteredProjects, homeTab]);

  const tabMeta: Record<HomeTab, { label: string; empty: string }> = {
    recents: { label: 'Recents', empty: 'No recent projects' },
    all: { label: 'All projects', empty: 'No projects yet' },
    archived: { label: 'Archived', empty: 'Nothing archived' },
  };

  // ═══════════════════════════════════════════════════════════════
  // EDITOR
  // ═══════════════════════════════════════════════════════════════

  if (view === 'editor') {
    if (!activeWorkflow) {
      return (
        <div className={styles.root}>
          <div className={styles.canvasTopNav}>
            <span className={styles.canvasTopNavIcon}>{renderIconByName('flow-branch', 20, '#F59E0B')}</span>
            <span className={styles.canvasTopNavTitle}>Canvas</span>
          </div>
          <div className={styles.center}>
            <span className={styles.muted}>Workflow not found.</span>
            <button className={styles.btnGhost} onClick={handleBackToHome}>← Back</button>
          </div>
        </div>
      );
    }

    return (
      <div className={styles.root}>
        {/* ── Persistent top nav ── */}
        <div className={styles.canvasTopNav}>
          <span className={styles.canvasTopNavIcon}>{renderIconByName('flow-branch', 20, '#F59E0B')}</span>
          <span className={styles.canvasTopNavTitle}>Canvas</span>
        </div>
        <div className={styles.editorBar}>
          <div className={styles.editorBarLeft}>
            <button className={styles.editorBackBtn} onClick={handleBackFromEditor}>
              <IconBack /> <span>{activeFolder ? activeFolder.folderName : 'Projects'}</span>
            </button>
            <div className={styles.editorBarDivider} />
            <span className={styles.editorTitle}>{workflowName || activeWorkflow.name}</span>
          </div>
          <div className={styles.editorBarRight}>
            {/* Agent toggle in editor */}
            {projectAgent.hasAgent && (
              <button
                className={`${styles.agentBtn} ${styles.agentBtnActive} ${styles.agentBtnCompact}`}
                onClick={() => projectAgent.setChatOpen(!projectAgent.isChatOpen)}
                title="Toggle agent chat"
              >
                <span className={styles.agentDot} />
                <IconAgent />
                <span>{projectAgent.selectedModel?.name || 'Agent'}</span>
              </button>
            )}
            <span className={styles.editorMeta}>Edited {timeAgo(activeWorkflow.updatedAt)}</span>
          </div>
        </div>

        <div className={styles.editorCanvas}>
          <div className={styles.editorCanvasInner}>
            <CanvasBody
              darkMode={darkMode}
              workflowId={activeWorkflow.id}
              autosaveEnabled={true}
              autosaveDelay={2000}
              onExecute={handleExecute}
              onSave={handleSave}
              onWorkflowLoaded={handleLoaded}
              onWorkflowCreated={handleCreated}
              agentConfig={projectAgent.agentConfig}
              projectFolderId={activeFolder?.folderId || null}
              projectId={activeFolder?.projectId || null}
              folderPath={activeFolder?.folderPath || null}
              isChatOpen={projectAgent.isChatOpen}
              onToggleChat={() => projectAgent.setChatOpen(!projectAgent.isChatOpen)}
            />
          </div>
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // FOLDER VIEW — sheets + cards inside a project
  // ═══════════════════════════════════════════════════════════════

  if (view === 'folder' && activeFolder) {
    const activeSheets = folderSheets.filter(s => !s.isArchived);
    const archivedSheets = folderSheets.filter(s => s.isArchived);

    return (
      <div className={styles.root}>
        {/* ── Persistent top nav ── */}
        <div className={styles.canvasTopNav}>
          <span className={styles.canvasTopNavIcon}>{renderIconByName('flow-branch', 20, '#F59E0B')}</span>
          <span className={styles.canvasTopNavTitle}>Canvas</span>
        </div>
        <div className={styles.pageWrap}>
          <div className={styles.folderPageInner}>

            {/* ── Folder header ── */}
            <div className={styles.folderHeader}>
              <button className={styles.btnGhost} onClick={handleBackToHome}>
                <IconBack /> Projects
              </button>
              <div className={styles.folderHeaderDivider} />
              <div className={styles.folderHeaderInfo}>
                <div className={styles.folderHeaderIcon}>
                  <IconFolder />
                </div>
                <div>
                  <h2 className={styles.folderTitle}>{activeFolder.folderName}</h2>
                  <span className={styles.folderPath}>{activeFolder.folderPath}</span>
                </div>
              </div>
              {/* ── Agent button ── */}
              <div className={styles.folderHeaderRight}>
                <button
                  className={`${styles.agentBtn} ${projectAgent.hasAgent ? styles.agentBtnActive : ''}`}
                  onClick={() => {
                    if (projectAgent.hasAgent) {
                      projectAgent.setChatOpen(!projectAgent.isChatOpen);
                    } else {
                      setShowAgentSelector(true);
                    }
                  }}
                  title={projectAgent.hasAgent ? 'Open agent chat' : 'Assign a canvas agent'}
                >
                  {projectAgent.hasAgent && <span className={styles.agentDot} />}
                  <IconAgent />
                  <span>{projectAgent.hasAgent ? projectAgent.selectedModel?.name || 'Agent' : 'Agent'}</span>
                </button>
                {projectAgent.hasAgent && (
                  <button
                    className={styles.agentConfigBtn}
                    onClick={() => setShowAgentSelector(true)}
                    title="Change agent model"
                  >
                    ···
                  </button>
                )}
              </div>
            </div>

            {/* ── Sheets toolbar ── */}
            <div className={styles.sheetsToolbar}>
              <div className={styles.sheetsToolbarLeft}>
                <span className={styles.sheetsCount}>
                  {activeSheets.length} workflow{activeSheets.length !== 1 ? 's' : ''}
                </span>
              </div>
              <button className={styles.btnPrimary} onClick={handleNewSheet}>
                <IconPlus /> New sheet
              </button>
            </div>

            {/* ── Sheet window cards grid ── */}
            {isFolderLoading ? <LoadingState /> : activeSheets.length === 0 ? (
              <div className={styles.folderEmpty}>
                <IconEmptySheets />
                <span className={styles.folderEmptyText}>No sheets yet</span>
                <span className={styles.folderEmptyHint}>
                  Create your first sheet to start building a pipeline inside this project
                </span>
                <button className={styles.btnPrimary} onClick={handleNewSheet} style={{ marginTop: 12 }}>
                  <IconPlus /> Create first sheet
                </button>
              </div>
            ) : (
              <div className={styles.sheetGrid}>
                {activeSheets.map(wf => (
                  <SheetWindowCard
                    key={wf.id}
                    wf={wf}
                    isEditing={editingSheetId === wf.id}
                    editingName={editingSheetName}
                    onEditingNameChange={setEditingSheetName}
                    onRenameCommit={handleSheetRenameCommit}
                    onOpen={handleOpenSheet}
                    onArchive={handleArchiveSheet}
                    onStartRename={(id, name) => { setEditingSheetId(id); setEditingSheetName(name); }}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ── Agent Model Selector Modal ── */}
        <AgentModelSelector
          isOpen={showAgentSelector}
          onClose={() => setShowAgentSelector(false)}
          models={projectAgent.availableModels}
          isLoading={projectAgent.isLoadingModels}
          selectedModel={projectAgent.selectedModel}
          onSelect={projectAgent.selectModel}
          onClear={projectAgent.clearModel}
          projectName={activeFolder.folderName}
        />
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // HOME — Projects list
  // ═══════════════════════════════════════════════════════════════

  return (
    <div className={styles.root}>
      {/* ── Persistent top nav ── */}
      <div className={styles.canvasTopNav}>
        <span className={styles.canvasTopNavIcon}>{renderIconByName('flow-branch', 20, '#F59E0B')}</span>
        <span className={styles.canvasTopNavTitle}>Canvas</span>
      </div>
      <div className={styles.pageWrap}>
        <div className={styles.pageInner}>

          <div className={styles.homeHead}>
            <div>
              <h1 className={styles.homeTitle}>Workflows</h1>
              <p className={styles.homeSub}>Organize your automation pipelines into projects</p>
            </div>
          </div>

          <div className={styles.homeActions}>
            <div className={styles.searchBox}>
              <IconSearch />
              <input
                className={styles.searchInput}
                placeholder="Search projects…"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
            </div>
            <div className={styles.actionsDivider} />
            <button className={styles.btnPrimary} onClick={handleNewProject}>
              <IconPlus /> New project
            </button>
          </div>

          {/* ── Tabs ── */}
          <div className={styles.tabs}>
            {(['recents', 'all', 'archived'] as HomeTab[]).map(tab => (
              <button key={tab} className={`${styles.tab} ${homeTab === tab ? styles.tabActive : ''}`} onClick={() => setHomeTab(tab)}>
                {tabMeta[tab].label}
              </button>
            ))}
          </div>

          {/* ── Projects table ── */}
          <div className={styles.table}>
            <div className={styles.tableHead}>
              <span className={styles.tableCol}>Project</span>
              <span className={styles.tableCol}>Sheets</span>
              <span className={styles.tableCol}>Last modified</span>
            </div>

            {isLoading ? <LoadingState /> : homeList.length === 0 ? (
              <div className={styles.empty}>
                <IconEmptyProjects />
                <span className={styles.emptyText}>{tabMeta[homeTab].empty}</span>
                {homeTab !== 'archived' && (
                  <span className={styles.emptyHint}>Create a project to start building workflows</span>
                )}
              </div>
            ) : (
              homeList.map(proj => (
                <ProjectRow
                  key={proj.id}
                  project={proj}
                  onOpen={handleOpenProject}
                  creator={user?.emailAddresses?.[0]?.emailAddress}
                />
              ))
            )}
          </div>
        </div>
      </div>

      {/* ── Output Folder Modal ── */}
      {showOutputModal && (
        <WorkflowOutputFolderModal
          userId={userId}
          onConfirm={handleFolderConfirm}
          onCreated={handleProjectCreated}
          onClose={() => setShowOutputModal(false)}
        />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// SUB-COMPONENTS
// ─────────────────────────────────────────────────────────────────

function ProjectRow({ project, onOpen, creator }: {
  project: WorkflowProject;
  onOpen: (p: WorkflowProject) => void;
  creator?: string;
}) {
  return (
    <div className={styles.row} onClick={() => onOpen(project)}>
      <div className={styles.rowIcon}><IconFolder /></div>
      <div className={styles.rowInfo}>
        <span className={styles.rowName}>{project.name}</span>
        <span className={styles.rowMeta}>
          {creator || project.folderPath}
        </span>
      </div>
      <span className={styles.rowTime}>
        {project.sheetCount} sheet{project.sheetCount !== 1 ? 's' : ''}
      </span>
      <span className={styles.rowTime}>{timeAgo(project.updatedAt)}</span>
      <span className={styles.rowChevron}><IconChevron /></span>
    </div>
  );
}

/** Window-style card for a workflow sheet — shows mini canvas preview */
function SheetWindowCard({ wf, isEditing, editingName, onEditingNameChange, onRenameCommit, onOpen, onArchive, onStartRename }: {
  wf: CanvasWorkflow;
  isEditing: boolean;
  editingName: string;
  onEditingNameChange: (v: string) => void;
  onRenameCommit: (id: string, name: string) => void;
  onOpen: (w: CanvasWorkflow) => void;
  onArchive: (w: CanvasWorkflow, e: React.MouseEvent) => void;
  onStartRename: (id: string, name: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [showMenu, setShowMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  // Close menu on outside click
  useEffect(() => {
    if (!showMenu) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setShowMenu(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showMenu]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); onRenameCommit(wf.id, editingName); }
    if (e.key === 'Escape') { onRenameCommit(wf.id, wf.name); }
  };

  return (
    <div className={styles.sheetWindow} onClick={() => { if (!isEditing) onOpen(wf); }}>
      {/* ── Window title bar ── */}
      <div className={styles.sheetWindowBar}>
        <div className={styles.sheetWindowDots}>
          <span className={styles.dotRed} />
          <span className={styles.dotYellow} />
          <span className={styles.dotGreen} />
        </div>
        <span className={styles.sheetWindowBarTitle}>{wf.name}</span>
        <div className={styles.sheetWindowBarActions} onClick={e => e.stopPropagation()}>
          <button
            className={styles.sheetWindowMenuBtn}
            onClick={() => setShowMenu(!showMenu)}
            title="Options"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
              <circle cx="4" cy="8" r="1.2" />
              <circle cx="8" cy="8" r="1.2" />
              <circle cx="12" cy="8" r="1.2" />
            </svg>
          </button>
          {showMenu && (
            <div ref={menuRef} className={styles.sheetWindowMenu}>
              <button onClick={() => { setShowMenu(false); onOpen(wf); }}>
                Open
              </button>
              <button onClick={() => { setShowMenu(false); onStartRename(wf.id, wf.name); }}>
                Rename
              </button>
              <button className={styles.sheetWindowMenuDanger} onClick={(e) => { setShowMenu(false); onArchive(wf, e); }}>
                Archive
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ── Canvas preview — real ReactFlow with same nodeTypes as CanvasBody ── */}
      <div className={styles.sheetWindowBody}>
        {(wf.rawNodes && wf.rawNodes.length > 0) ? (
          <CanvasPreview
            rawNodes={wf.rawNodes}
            rawConnections={wf.rawConnections || {}}
            darkMode={true}
            className={styles.sheetWindowPreview}
          />
        ) : (
          <div className={styles.thumbEmpty}>
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
              <rect x="3" y="9" width="6" height="6" rx="1.5" className={styles.iconRect} />
              <rect x="19" y="4" width="6" height="6" rx="1.5" className={styles.iconRect} />
              <rect x="19" y="18" width="6" height="6" rx="1.5" className={styles.iconRect} />
              <path d="M9 12h4l3-5h3M9 12h4l3 5h3" className={styles.iconPath} />
            </svg>
            <span>Empty canvas</span>
          </div>
        )}
      </div>

      {/* ── Footer with name + meta ── */}
      <div className={styles.sheetWindowFooter}>
        {isEditing ? (
          <input
            ref={inputRef}
            className={styles.sheetWindowNameInput}
            value={editingName}
            onChange={e => onEditingNameChange(e.target.value)}
            onBlur={() => onRenameCommit(wf.id, editingName)}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            autoComplete="off"
            onClick={e => e.stopPropagation()}
          />
        ) : (
          <span className={styles.sheetWindowName}>{wf.name}</span>
        )}
        <div className={styles.sheetWindowMeta}>
          <span>{wf.nodeCount || 0} nodes</span>
          <span>·</span>
          <span>{timeAgo(wf.updatedAt)}</span>
          {wf.isActive && <span className={styles.badgeActive}>Active</span>}
        </div>
      </div>
    </div>
  );
}

function SheetRow({ wf, isEditing, editingName, onEditingNameChange, onRenameCommit, onOpen, onArchive }: {
  wf: CanvasWorkflow;
  isEditing: boolean;
  editingName: string;
  onEditingNameChange: (v: string) => void;
  onRenameCommit: (id: string, name: string) => void;
  onOpen: (w: CanvasWorkflow) => void;
  onArchive: (w: CanvasWorkflow, e: React.MouseEvent) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  // Auto-focus and select all when entering edit mode
  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onRenameCommit(wf.id, editingName);
    }
    if (e.key === 'Escape') {
      onRenameCommit(wf.id, wf.name); // revert
    }
  };

  return (
    <div
      className={`${styles.row} ${isEditing ? styles.rowEditing : ''}`}
      onClick={() => { if (!isEditing) onOpen(wf); }}
    >
      <div className={styles.rowIcon}><IconSheet /></div>
      <div className={styles.rowInfo}>
        {isEditing ? (
          <input
            ref={inputRef}
            className={styles.rowNameInput}
            value={editingName}
            onChange={e => onEditingNameChange(e.target.value)}
            onBlur={() => onRenameCommit(wf.id, editingName)}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            autoComplete="off"
            onClick={e => e.stopPropagation()}
          />
        ) : (
          <span className={styles.rowName}>{wf.name}</span>
        )}
        <span className={styles.rowMeta}>
          {wf.nodeCount || 0} nodes
          {wf.isActive && <span className={styles.badgeActive}>Active</span>}
        </span>
      </div>
      {!isEditing && <span className={styles.rowTime}>{timeAgo(wf.updatedAt)}</span>}
      {!isEditing && !wf.isArchived && (
        <button className={styles.rowAction} onClick={e => onArchive(wf, e)} title="Archive">
          <IconArchive />
        </button>
      )}
      {!isEditing && <span className={styles.rowChevron}><IconChevron /></span>}
      {isEditing && (
        <span className={styles.rowEditHint}>Enter ↵ to confirm</span>
      )}
    </div>
  );
}

function LoadingState() {
  return (
    <div className={styles.center}>
      <div className={styles.spinner} />
      <span className={styles.muted}>Loading…</span>
    </div>
  );
}

function EmptyState({ text, hint }: { text: string; hint?: string }) {
  return (
    <div className={styles.empty}>
      <IconEmptyProjects />
      <span className={styles.emptyText}>{text}</span>
      {hint && <span className={styles.emptyHint}>{hint}</span>}
    </div>
  );
}