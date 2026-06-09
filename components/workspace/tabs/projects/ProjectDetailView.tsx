// components/workspace/tabs/projects/ProjectDetailView.tsx
/**
 * Project Detail View — Full Palantir Node Compass
 *
 * All sidebar sections are functional:
 *   Cover page    → editable project description + documentation
 *   Files         → pinned banner + file table + drag/drop upload
 *   Autosaved     → auto-saved resources list
 *   References    → overview of file + external refs
 *   File refs     → file references list
 *   External refs → external links list
 *   Trash         → trashed files with restore + permanent delete
 *
 * Clickable file types:
 *   folder      → navigate into folder
 *   graph       → open in Node tab editor
 *   object_type → open in Model Manager (ObjectTypeView)
 *   object      → open in Model Manager (ObjectTypeView → specific object)
 */

'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useWorkspace } from '../../WorkspaceShell';
import { prepareIntegrationsDeepLink } from '@/components/workspace/tabs/IntegrationsTab';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import { FileTypeIcon } from './FileTypeIcon';
import styles from './projects.module.css';
import NewDropdown from './NewDropdown';
import FileContextMenu from './FileContextMenu';
import type { ContextAction, ContextMenuFile } from './FileContextMenu';
import type { NewItemAction } from './NewDropdown';
import RemoveSourceConfirmModal from '@/components/sources/RemoveSourceConfirmModal';
import ConfirmDialog from '@/components/workspace/shared/ConfirmDialog';
import SharedOrphanIndicator from '@/components/sources/OrphanIndicator';
import { PIPELINE_COLOR } from '@/lib/icons/pipeline';

// ============================================================================
// TYPES
// ============================================================================

export interface Project {
  id: string;
  user_id: string;
  name: string;
  description: string;
  documentation: string;
  starred: boolean;
  role: string;
  portfolio: string;
  space: string;
  tags: string[];
  metadata: Record<string, any>;
  created_at: string;
  updated_at: string;
}

export interface ProjectFile {
  id: string;
  project_id: string;
  user_id: string;
  parent_id: string | null;
  name: string;
  type: 'folder' | 'file' | 'dataset' | 'page' | 'link' | 'link_type' | 'action_type' | 'shared_property' | 'notebook' | 'object_type' | 'object' | 'graph' | 'lineage' | 'training_run' | 'trained_model' | 'workflow' | 'dashboard' | 'source' | 'sync' | 'pipeline' | 'transform_path' | 'map';
  size_bytes: number;
  tags: string[];
  url: string;
  source_id: string;
  pinned: boolean;
  is_autosaved: boolean;
  ref_type: string | null;
  metadata: Record<string, any>;
  trash_status: string;
  trashed_at: string | null;
  created_at: string;
  updated_at: string;
}

type SidebarSection = 'cover' | 'files' | 'autosaved' | 'references' | 'file-refs' | 'ext-refs' | 'trash';

interface ProjectDetailViewProps {
  project: Project;
  userId: string;
  initialFolderId?: string | null;
  onBack: () => void;
  onRefresh: () => void;
}

// ============================================================================
// HELPERS
// ============================================================================

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric',
    year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

function formatDateShort(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// Note: the FILE_TYPE_ICONS map and FileTypeIcon component now live in the
// shared module ./FileTypeIcon.tsx so the same icon resolution is reused by
// FileBrowserModal (and any other consumer of project_files rows). Import is
// at the top of the file.

/**
 * File-shape adapter around the shared OrphanIndicator. Only datasets
 * and syncs can be orphaned (sources get hard-deleted from project_files
 * by the disconnect pipeline; nothing else has a source dependency).
 * The orphan flag is written to `metadata.orphaned` by the disconnect
 * route — see app/api/integrations/[service]/disconnect/route.ts.
 */
function OrphanIndicator({ file }: { file: { type: string; metadata?: Record<string, any> | null } }) {
  if (file.type !== 'dataset' && file.type !== 'sync') return null;
  return (
    <SharedOrphanIndicator
      orphaned={!!file.metadata?.orphaned}
      style={{ marginLeft: 6 }}
    />
  );
}

function SidebarIcon({ type }: { type: string }) {
  const cls = styles.pdSidebarIcon;
  switch (type) {
    case 'cover': return <svg className={cls} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="2" y="2" width="12" height="12" rx="2" /><path d="M5 5h6M5 8h4" /></svg>;
    case 'files': return <svg className={cls} viewBox="0 0 16 16" fill="currentColor"><path d="M2 3.5A1.5 1.5 0 013.5 2H6l1.5 1.5H12.5A1.5 1.5 0 0114 5v7.5A1.5 1.5 0 0112.5 14h-9A1.5 1.5 0 012 12.5V3.5z" /></svg>;
    case 'auto': return <svg className={cls} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="8" r="6" /><path d="M8 5v3l2 1.5" /></svg>;
    case 'refs': return <svg className={cls} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="6" cy="6" r="3" /><circle cx="10" cy="10" r="3" /><circle cx="11" cy="5" r="2" /></svg>;
    case 'trash': return <svg className={cls} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M3 4h10M5 4V3a1 1 0 011-1h4a1 1 0 011 1v1M6 7v4M8 7v4M10 7v4" /><path d="M4 4l.8 9a1 1 0 001 .9h4.4a1 1 0 001-.9L12 4" /></svg>;
    case 'usage': return <svg className={cls} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="8" r="6" /><path d="M8 4v4h3" /></svg>;
    case 'graph': return <svg className={cls} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="4" cy="8" r="2" /><circle cx="12" cy="4" r="2" /><circle cx="12" cy="12" r="2" /><path d="M6 8l4-3M6 8l4 3" /></svg>;
    default: return null;
  }
}

/** Determine if a file type is clickable (navigable) */
function isClickableType(type: string): boolean {
  return ['folder', 'graph', 'lineage', 'object_type', 'object', 'workflow', 'dashboard', 'dataset', 'file', 'page', 'link_type', 'action_type', 'shared_property', 'training_run', 'trained_model', 'source', 'sync', 'map'].includes(type);
}

/** Check if a file extension is a parseable data file */
function isDataFile(name: string): boolean {
  const ext = (name || '').split('.').pop()?.toLowerCase() || '';
  return ['csv', 'tsv', 'xlsx', 'xls', 'xlsm', 'txt'].includes(ext);
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ProjectDetailView({
  project, userId, initialFolderId, onBack, onRefresh,
}: ProjectDetailViewProps) {
  const ws = useWorkspace();
  const { trackRecent } = ws;
  const [sidebarSection, setSidebarSection] = useState<SidebarSection>('files');
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [pinnedFiles, setPinnedFiles] = useState<ProjectFile[]>([]);
  const [totalFiles, setTotalFiles] = useState(0);
  const [pinnedCount, setPinnedCount] = useState(0);
  const [trashedCount, setTrashedCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [showNewDropdown, setShowNewDropdown] = useState(false);
  const [showOverview, setShowOverview] = useState(true);
  const [folderStack, setFolderStack] = useState<Array<{ id: string; name: string }>>([]);
  const [sortCol, setSortCol] = useState<'name' | 'updated_at'>('name');
  const [sortAsc, setSortAsc] = useState(true);

  // Upload state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number } | null>(null);
  const dragCounter = useRef(0);

  // Section-specific state
  const [sectionFiles, setSectionFiles] = useState<ProjectFile[]>([]);
  const [sectionLoading, setSectionLoading] = useState(false);

  // Cover page edit state
  const [editingDoc, setEditingDoc] = useState(false);
  const [docText, setDocText] = useState(project.documentation || '');

  // Inline creation state (replaces browser prompt)
  const [inlineCreate, setInlineCreate] = useState<{ type: string } | null>(null);
  const [inlineName, setInlineName] = useState('');
  const [inlineError, setInlineError] = useState('');
  const [isInlineCreating, setIsInlineCreating] = useState(false);
  const inlineInputRef = useRef<HTMLInputElement>(null);

  // Context menu state
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; file: ContextMenuFile } | null>(null);

  // Destructive source delete (from trash → "Delete" on a source file).
  // When set, RemoveSourceConfirmModal opens with type-to-confirm gating.
  // On confirm we call /api/integrations/[service]/disconnect which runs
  // the full pipeline (orphan datasets/syncs, delete credential, delete
  // the source row from project_files).
  const [sourceDeleteTarget, setSourceDeleteTarget] = useState<ProjectFile | null>(null);
  // Reversible trash / restore confirmations — the elegant shared dialog,
  // for ANY item or folder (mirrors the app top-bar File ▸ Move to trash flow).
  const [trashConfirm, setTrashConfirm] = useState<{ id: string; name: string; type: string } | null>(null);
  const [restoreConfirm, setRestoreConfirm] = useState<{ id: string; name: string; type: string } | null>(null);

  const [parsingFileId, setParsingFileId] = useState<string | null>(null);

  // Rename state
  const [renamingFileId, setRenamingFileId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);

  const currentParentId = folderStack.length > 0 ? folderStack[folderStack.length - 1].id : null;
  // Ref mirror of the stack so deferred callbacks (trackRecent) read the latest
  // value without nesting a setState inside a setFolderStack updater — that
  // updater runs in React's render phase, so a setState there warns
  // "Cannot update WorkspaceShell while rendering ProjectDetailView".
  const folderStackRef = useRef(folderStack);
  folderStackRef.current = folderStack;

  // ── Fetch files for current view ──
  const fetchFiles = useCallback(async (parentId: string | null = null) => {
    setIsLoading(true);
    try {
      let url = `/api/projects?userId=${userId}&projectId=${project.id}`;
      if (parentId) url += `&parentId=${parentId}`;
      const resp = await fetch(url);
      if (!resp.ok) throw new Error('Failed');
      const data = await resp.json();
      setFiles(data.files || []);
      setTotalFiles(data.totalFiles || 0);
      setPinnedCount(data.pinnedCount || 0);
      setTrashedCount(data.trashedCount || 0);
    } catch (err) {
      console.error('[ProjectDetail] Load error:', err);
      setFiles([]);
    } finally {
      setIsLoading(false);
    }
  }, [userId, project.id]);

  // ── Fetch pinned files ──
  const fetchPinned = useCallback(async () => {
    try {
      const resp = await fetch(`/api/projects?userId=${userId}&projectId=${project.id}&filter=pinned`);
      if (!resp.ok) return;
      const data = await resp.json();
      setPinnedFiles(data.files || []);
    } catch {}
  }, [userId, project.id]);

  // ── Fetch section data ──
  const fetchSection = useCallback(async (filter: string) => {
    setSectionLoading(true);
    try {
      const resp = await fetch(`/api/projects?userId=${userId}&projectId=${project.id}&filter=${filter}`);
      if (!resp.ok) { setSectionFiles([]); return; }
      const data = await resp.json();
      setSectionFiles(data.files || []);
      if (data.trashedCount !== undefined) setTrashedCount(data.trashedCount);
    } catch {
      setSectionFiles([]);
    } finally {
      setSectionLoading(false);
    }
  }, [userId, project.id]);

  useEffect(() => {
    fetchFiles(currentParentId);
    fetchPinned();
  }, [fetchFiles, fetchPinned, currentParentId]);

  // External mutation listener — re-fetch the current folder + the
  // pinned set whenever something OUTSIDE this view created or
  // updated a project_files row that the user might want to see.
  // Today that's pipeline deploys (which insert a dataset row into
  // the user-picked folder); other producers can dispatch the same
  // event to opt in. Matches the `node:source-files-changed`
  // pattern already used here for source-file mutations.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const refetch = () => {
      fetchFiles(currentParentId);
      fetchPinned();
    };
    window.addEventListener('pipeline:outputs-deployed', refetch);
    return () => window.removeEventListener('pipeline:outputs-deployed', refetch);
  }, [fetchFiles, fetchPinned, currentParentId]);

  // ── Navigate into folder when coming from deep link — instant, no traversal ──
  // Keyed by the target id (not a one-shot bool) so a NEW deep-link folder
  // re-runs the walk even if this view stayed mounted from a prior deep-link —
  // otherwise a second breadcrumb click would leave the user on the previous
  // folder ("eslabón anterior").
  const handledFolderId = useRef<string | null>(null);
  useEffect(() => {
    if (!initialFolderId || handledFolderId.current === initialFolderId) return;
    handledFolderId.current = initialFolderId;

    // Single async call: resolve the full parent chain in one go
    (async () => {
      try {
        // Build the ancestor chain by walking up parent_ids
        // We fetch the target folder first, then its parent, etc.
        const chain: Array<{ id: string; name: string }> = [];
        const visited = new Set<string>();
        let currentId: string | null = initialFolderId;

        // Fetch all files in the project (allFiles=true bypasses the parent_id
        // filter so the lookup map covers nested folders, not just the root).
        const resp = await fetch(`/api/projects?userId=${userId}&projectId=${project.id}&allFiles=true`);
        if (!resp.ok) { setFolderStack([{ id: initialFolderId, name: 'Folder' }]); return; }
        const data = await resp.json();
        const allFiles: Record<string, { id: string; name: string; parent_id: string | null }> = {};
        for (const f of (data.files || [])) {
          allFiles[f.id] = { id: f.id, name: f.name, parent_id: f.parent_id };
        }

        // Walk up the chain using the lookup map (instant, no network calls)
        while (currentId && !visited.has(currentId) && chain.length < 20) {
          visited.add(currentId);
          const folder: { id: string; name: string; parent_id: string | null } | undefined = allFiles[currentId];
          if (folder) {
            chain.unshift({ id: folder.id, name: folder.name });
            currentId = folder.parent_id;
          } else {
            // Folder not in root files — it might be nested, just use the ID
            chain.unshift({ id: currentId, name: 'Folder' });
            break;
          }
        }

        setFolderStack(chain);
      } catch {
        setFolderStack([{ id: initialFolderId, name: 'Folder' }]);
      }
    })();
  }, [initialFolderId, userId, project.id]);


  // Load section data when sidebar changes
  useEffect(() => {
    switch (sidebarSection) {
      case 'trash': fetchSection('trashed'); break;
      case 'autosaved': fetchSection('autosaved'); break;
      case 'file-refs': fetchSection('file_ref'); break;
      case 'ext-refs': fetchSection('ext_ref'); break;
      case 'references': fetchSection('file_ref'); break;
    }
  }, [sidebarSection, fetchSection]);

  // ── Create file/folder — triggers inline row ──
  const handleNewAction = useCallback(async (action: NewItemAction) => {
    if (action.type === 'upload') { fileInputRef.current?.click(); return; }

    if (action.type === 'link') {
      const name = prompt('Link name:') || '';
      if (!name) return;
      const url = prompt('URL:') || '';
      if (!url) return;
      try {
        await fetch('/api/projects', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, projectId: project.id, parentId: currentParentId, name: name.trim(), fileType: 'link', url }),
        });
        toast.success('Link created');
        fetchFiles(currentParentId);
      } catch { toast.error('Failed to create link'); }
      return;
    }

    setInlineCreate({ type: action.type });
    setInlineName(action.type === 'folder' ? '' : '');
    setInlineError('');
    setShowNewDropdown(false);
    setTimeout(() => inlineInputRef.current?.focus(), 50);
  }, [userId, project.id, currentParentId, fetchFiles]);

  // ── Confirm inline creation ──
  const handleInlineConfirm = useCallback(async () => {
    if (!inlineCreate || !inlineName.trim() || isInlineCreating) return;

    const duplicate = files.some(f => f.name.toLowerCase() === inlineName.trim().toLowerCase());
    if (duplicate) {
      setInlineError(`A file or folder named "${inlineName.trim()}" already exists. Please enter a unique name.`);
      return;
    }

    setIsInlineCreating(true);
    try {
      const resp = await fetch('/api/projects', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId, projectId: project.id, parentId: currentParentId,
          name: inlineName.trim(), fileType: inlineCreate.type,
        }),
      });
      if (!resp.ok) throw new Error('Failed');
      const data = await resp.json();
      toast.success(`${inlineCreate.type.charAt(0).toUpperCase() + inlineCreate.type.slice(1)} created`);

      // If page was created, navigate directly to the editor
      if (inlineCreate.type === 'page' && data.file?.id) {
        ws.navigateTo({
          type: 'pages',
          label: 'Notepad',
          deepState: {
            pageFileId: data.file.id,
            pageName: inlineName.trim(),
            projectId: project.id,
            projectName: project.name,
          },
        });
      }

      setInlineCreate(null);
      setInlineName('');
      setInlineError('');
      fetchFiles(currentParentId);
    } catch { toast.error('Failed to create resource'); }
    finally { setIsInlineCreating(false); }
  }, [inlineCreate, inlineName, isInlineCreating, files, userId, project.id, currentParentId, fetchFiles]);

  // ── Cancel inline creation ──
  const handleInlineCancel = useCallback(() => {
    setInlineCreate(null);
    setInlineName('');
    setInlineError('');
    setIsInlineCreating(false);
  }, []);

  // ── Context menu handler ──
  const handleContextMenu = useCallback((e: React.MouseEvent, file: ProjectFile) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      file: { id: file.id, name: file.name, type: file.type, pinned: file.pinned },
    });
  }, []);

  // ── Rename confirm ──
  const handleRenameConfirm = useCallback(async () => {
    if (!renamingFileId || !renameValue.trim()) return;

    const duplicate = files.some(f => f.id !== renamingFileId && f.name.toLowerCase() === renameValue.trim().toLowerCase());
    if (duplicate) {
      toast.error(`"${renameValue.trim()}" already exists`);
      return;
    }

    try {
      await fetch('/api/projects', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id: renamingFileId, type: 'file', updates: { name: renameValue.trim() } }),
      });
      setRenamingFileId(null);
      setRenameValue('');
      fetchFiles(currentParentId);
      toast.success('Renamed');
    } catch { toast.error('Failed to rename'); }
  }, [renamingFileId, renameValue, files, userId, fetchFiles, currentParentId]);

  // ── Rename cancel ──
  const handleRenameCancel = useCallback(() => {
    setRenamingFileId(null);
    setRenameValue('');
  }, []);

  // ── Navigation: open folder ──
  const handleOpenFolder = useCallback((file: ProjectFile) => {
    if (file.type === 'folder') {
      setFolderStack(prev => {
        if (prev.some(f => f.id === file.id)) return prev;
        return [...prev, { id: file.id, name: file.name }];
      });
      // Defer the recents write to a macrotask so the append above has
      // committed; read the latest stack from the ref (NOT a setFolderStack
      // updater) so trackRecent never fires during render.
      setTimeout(() => {
        const current = folderStackRef.current;
        const pathParts = ['Files', project.name, ...current.map(f => f.name)];
        trackRecent({
          key: `folder:${file.id}`,
          iconType: 'folder',
          label: file.name,
          path: pathParts.join(' > '),
          color: '#E8A838',
          nav: { viewType: 'files', viewLabel: 'Files', deepState: { projectId: project.id, folderId: file.id, folderStack: current } },
        });
      }, 0);
    }
  }, [project.name, project.id, trackRecent]);

  // ── Breadcrumb path builder for recents ──
  const filePath = useCallback((name: string) => {
    const parts = [project.name, ...folderStack.map(f => f.name), name];
    return parts.join(' > ');
  }, [project.name, folderStack]);

  // ── Navigation: open non-folder file types ──
  const handleOpenFile = useCallback(async (file: ProjectFile) => {
    // Helper: track this file as recent
    const track = (iconType: string, navType: string, deepState?: Record<string, any>, iconName?: string, color?: string) => {
      trackRecent({
        key: `${file.type}:${file.id}`,
        iconType: iconType as any,
        iconName,
        label: file.name,
        path: filePath(file.name),
        color,
        nav: { viewType: navType as any, viewLabel: file.name, deepState },
      });
    };

    // ── Source → IntegrationsTab with deep restore ──
    // The source file represents a credential. Clicking it opens the
    // workspace's Data Connection tab already deep-linked into that
    // credential's detail view. We use the SAME elegant pattern as the
    // graph editor's GraphSidebar (`prepareIntegrationsDeepLink` +
    // workspace `navigateTo`) — single source of truth for "how do I
    // jump into a source from anywhere in the workspace".
    if (file.type === 'source') {
      const credentialId = file.source_id || file.metadata?.credentialId;
      const service = file.metadata?.service;
      if (!credentialId || !service) {
        toast.error('Source incompleto', {
          description: 'Falta credentialId o service en el metadata del file.',
        });
        return;
      }
      prepareIntegrationsDeepLink({
        activeView: 'source-detail',
        integrationId: String(service),
        credentialId: String(credentialId),
      });
      ws.navigateTo({ id: 'integrations', type: 'integrations', label: 'Data Connection' });
      track('source', 'integrations');
      return;
    }

    // ── Sync → IntegrationsTab opening the parent source's detail view ──
    // Same pattern as `source` above. The sync detail (per-sync inspector)
    // is reached by the user clicking through from the source detail view
    // once they're there. When SourceDetailView learns to auto-focus a
    // specific sync via syncFileId, we'll wire that here too.
    if (file.type === 'sync') {
      // Orphaned syncs are read-only artifacts: the parent source/credential
      // was deleted via /api/integrations/[service]/disconnect, which preserves
      // the project_files row on purpose (orphanSourceArtifacts) and stamps
      // metadata.orphaned = true. Without this guard the click would still
      // navigate to a SourceDetailView that reconstructs a "ghost" source
      // from the static IntegrationDefinition registry + residual metadata,
      // even though the credential no longer exists. The OrphanIndicator
      // tooltip already tells the user "This item is read-only" — this just
      // makes the row actually behave that way.
      if (file.metadata?.orphaned) return;
      const credentialId = file.metadata?.credentialId || file.source_id;
      const service = file.metadata?.service;
      if (!credentialId || !service) {
        toast.error('Sync incompleto', {
          description: 'Falta credentialId o service en el metadata del file.',
        });
        return;
      }
      prepareIntegrationsDeepLink({
        activeView: 'source-detail',
        integrationId: String(service),
        credentialId: String(credentialId),
      });
      ws.navigateTo({ id: 'integrations', type: 'integrations', label: 'Data Connection' });
      track('sync', 'integrations');
      return;
    }

    // ── Graph → Graphs section (mounted under the legacy 'twin' route key) ──
    // The 'graph' file type now belongs to the new Graphs paradigm. Internally
    // the route key is still 'twin' so existing favourites/localStorage keep
    // matching; only the user-visible label and the mounted component changed.
    if (file.type === 'graph') {
      const ds = { graphId: file.id, graphName: file.name };
      ws.navigateTo({ type: 'twin', label: file.name, deepState: ds });
      track('graph', 'graphs', ds);
      return;
    }

    // ── Lineage → Node Graph Editor (red "Graphs" app, viewType 'graph') ──
    if (file.type === 'lineage') {
      const nodeGraphId = file.source_id || file.metadata?.node_graph_id;
      if (!nodeGraphId) {
        toast.error('Lineage reference not found — missing node_graph_id');
        return;
      }
      const ds = { graphId: nodeGraphId, graphName: file.name };
      ws.navigateTo({ type: 'graph', label: file.name, deepState: ds });
      track('lineage', 'graphs', ds);
      return;
    }

    // ── Object type → Model Manager (ObjectTypeView) ──
    if (file.type === 'object_type') {
      const objectTypeId = file.source_id || file.metadata?.object_type_id || file.metadata?.objectTypeId;
      if (!objectTypeId) {
        toast.error('Object type reference not found — no source_id or metadata');
        return;
      }
      const ds = { objectTypeId };
      ws.navigateTo({ type: 'model', label: 'Model', deepState: ds });
      track('object_type', 'model', ds, file.metadata?.icon, file.metadata?.color);
      return;
    }

    // ── Object → Model Manager (ObjectTypeView → specific object) ──
    if (file.type === 'object') {
      const objectTypeId = file.metadata?.object_type_id || file.metadata?.objectTypeId;
      const objectId = file.source_id || file.metadata?.object_id || file.metadata?.objectId;
      if (!objectTypeId || !objectId) {
        if (objectId && !objectTypeId) {
          toast.error('Missing object type reference — cannot determine which type this object belongs to');
          return;
        }
        toast.error('Object reference not found — no source_id or metadata');
        return;
      }
      const ds = { objectTypeId, objectId, objectName: file.name };
      ws.navigateTo({ type: 'model', label: 'Model', deepState: ds });
      track('object', 'model', ds, file.metadata?.icon, file.metadata?.color);
      return;
    }

    // ── Link type → Model Manager (relationships view) ──
    if (file.type === 'link_type') {
      const linkTypeId = file.source_id || file.metadata?.link_type_id;
      if (!linkTypeId) {
        toast.error('Link type reference not found — no source_id or metadata');
        return;
      }
      const ds = { linkTypeId };
      ws.navigateTo({ type: 'model', label: 'Model', deepState: ds });
      track('link_type', 'model', ds, 'link', '#2d72d2');
      return;
    }

    // ── Action type → Model Manager (ActionTypeDetailView) ──
    if (file.type === 'action_type') {
      const actionTypeId = file.source_id || file.metadata?.action_type_id;
      if (!actionTypeId) {
        toast.error('Action type reference not found — no source_id or metadata');
        return;
      }
      const ds = { actionTypeId };
      ws.navigateTo({ type: 'model', label: 'Model', deepState: ds });
      track('action_type', 'model', ds, 'take-action', '#5c7080');
      return;
    }

    // ── Shared property → Model Manager (Shared properties section) ──
    if (file.type === 'shared_property') {
      // No per-property detail view yet — land on the Shared properties
      // section. Carry an id (real source_id when present, else the file id)
      // so a future detail view can select the row.
      const ds = { sharedPropertyId: file.source_id || file.metadata?.shared_property_id || file.id };
      ws.navigateTo({ type: 'model', label: 'Model', deepState: ds });
      track('shared_property', 'model', ds, 'globe-network', '#9179f2');
      return;
    }

    // ── Link → open URL in new tab ──
    if (file.type === 'link' && file.url) {
      track('link', 'files');
      window.open(file.url, '_blank', 'noopener');
      return;
    }

    // ── Workflow → Canvas tab with deep navigation ──
    if (file.type === 'workflow') {
      const workflowId = file.source_id;
      if (!workflowId) {
        toast.error('Workflow reference not found — no source_id');
        return;
      }
      const ds = { workflowId, workflowName: file.name };
      ws.navigateTo({ type: 'workflows', label: 'Workflow Builder', deepState: ds });
      track('workflow', 'workflows', ds);
      return;
    }

    // ── Dashboard → Dashboards tab with deep navigation ──
    if (file.type === 'dashboard') {
      const ds = { dashboardFileId: file.id, dashboardName: file.name, projectId: file.project_id };
      ws.navigateTo({ type: 'dashboards', label: 'Dashboard', deepState: ds });
      track('dashboard', 'dashboards', ds);
      return;
    }

    // ── Map → Map app, opening this saved map artifact ──
    if (file.type === 'map') {
      const ds = { mapFileId: file.id, mapName: file.name, projectId: file.project_id };
      ws.navigateTo({ type: 'map', label: file.name, deepState: ds });
      track('map', 'map', ds, 'path-search', '#15803d');
      return;
    }

    // ── Page → Notepads app (Folio editor) ──
    if (file.type === 'page') {
      const ds = { pageFileId: file.id, pageName: file.name, projectId: file.project_id, projectName: project.name };
      ws.navigateTo({ type: 'pages', label: 'Notepad', deepState: ds });
      track('page', 'pages', ds);
      return;
    }

    // ── Notebook → Jupyter app, expanded notebook view ──
    if (file.type === 'notebook') {
      const ds = { notebookId: file.id, notebookName: file.name, projectId: file.project_id };
      ws.navigateTo({ type: 'jupyter', label: file.name, deepState: ds });
      track('notebook', 'jupyter', ds, undefined, '#F37726');
      return;
    }

    // ── Pipeline → Pipelines app, editor view ──
    // The file row's source_id points at pipelines.id (set at create time);
    // metadata.pipeline_id is the legacy fallback. PipelinesTab consumes
    // { view:'editor', pipelineId } to mount straight on the canvas.
    if (file.type === 'pipeline') {
      const pipelineId = file.source_id || file.metadata?.pipeline_id;
      if (!pipelineId) {
        toast.error('Pipeline reference not found — no source_id');
        return;
      }
      const ds = { view: 'editor', pipelineId };
      ws.navigateTo({ type: 'pipelines', label: file.name, deepState: ds });
      track('pipeline', 'pipelines', ds, 'flow-branch', PIPELINE_COLOR);
      return;
    }

    // ── Training run / trained model → open Studio (ML Classic) with this model ──
    if (file.type === 'training_run' || file.type === 'trained_model') {
      const ds = {
        mlModelFileId: file.id,
        mlModelName: file.name,
        mlModelProjectId: file.project_id,
        mlModelMetadata: file.metadata,
      };
      ws.navigateTo({ type: 'studio', label: file.name, deepState: ds });
      track('studio', 'studio', ds, 'learning', '#8B5CF6');
      return;
    }

    // ── Dataset → open Datasets tab with this dataset selected ──
    if (file.type === 'dataset') {
      const datasetId = file.source_id || file.metadata?.dataset_id;
      const ds = { selectedDatasetId: datasetId, fileId: file.id, projectId: project.id };
      ws.navigateTo({ type: 'datasets', label: 'Dataset', deepState: ds });
      track('dataset', 'datasets', ds);
      return;
    }

    // ── File (CSV/Excel) → parse first, then preview ──
    if (file.type === 'file' && isDataFile(file.name)) {
      setParsingFileId(file.id);
      try {
        const resp = await fetch('/api/datasets/parse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            fileId: file.id,
            projectId: file.project_id,
          }),
        });
        if (!resp.ok) {
          const err = await resp.json().catch(() => ({ error: 'Parse failed' }));
          toast.error(err.error || 'Failed to parse file');
          return;
        }
        await fetchFiles(currentParentId);
        const ds = { fileId: file.id, projectId: project.id };
        ws.navigateTo({ type: 'datasets', label: 'Dataset', deepState: ds });
        track('dataset', 'datasets', ds);
      } catch (err) {
        toast.error('Failed to parse file');
      } finally {
        setParsingFileId(null);
      }
      return;
    }
  }, [ws, userId, fetchFiles, currentParentId, trackRecent, filePath, project.id, project.name]);

  const handleBreadcrumbClick = useCallback((index: number) => {
    if (index < 0) setFolderStack([]);
    else setFolderStack(prev => prev.slice(0, index + 1));
  }, []);

  // ── Toggle star ──
  const handleToggleStar = useCallback(async () => {
    try {
      await fetch('/api/projects', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id: project.id, type: 'project', updates: { starred: !project.starred } }),
      });
      onRefresh();
    } catch {}
  }, [userId, project.id, project.starred, onRefresh]);

  // ── Toggle pin ──
  const handleTogglePin = useCallback(async (fileId: string, currentPinned: boolean) => {
    try {
      await fetch('/api/projects', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id: fileId, type: 'file', updates: { pinned: !currentPinned } }),
      });
      fetchFiles(currentParentId);
      fetchPinned();
    } catch { toast.error('Failed'); }
  }, [userId, fetchFiles, fetchPinned, currentParentId]);

  // ── Delete file (trash) ──
  const handleDeleteFile = useCallback(async (fileId: string) => {
    try {
      await fetch(`/api/projects?userId=${userId}&id=${fileId}&type=file`, { method: 'DELETE' });
      fetchFiles(currentParentId);
      fetchPinned();
      toast.success('Moved to trash');
    } catch { toast.error('Failed'); }
  }, [userId, fetchFiles, fetchPinned, currentParentId]);

  // ── Context menu actions ──
  const handleContextAction = useCallback(async (action: ContextAction, file: ContextMenuFile) => {
    switch (action) {
      case 'open': {
        const f = files.find(x => x.id === file.id);
        if (f) {
          if (f.type === 'folder') handleOpenFolder(f);
          else handleOpenFile(f);
        }
        break;
      }
      case 'rename':
        setRenamingFileId(file.id);
        setRenameValue(file.name);
        setTimeout(() => renameInputRef.current?.select(), 50);
        break;
      case 'copyRID':
        navigator.clipboard?.writeText(file.id);
        toast.success('RID copied');
        break;
      case 'copyLink':
        navigator.clipboard?.writeText(`${window.location.origin}/project/${project.id}/file/${file.id}`);
        toast.success('Link copied');
        break;
      case 'pin':
        handleTogglePin(file.id, false);
        break;
      case 'unpin':
        handleTogglePin(file.id, true);
        break;
      case 'trash':
        setTrashConfirm({ id: file.id, name: file.name, type: file.type });
        break;
    }
  }, [files, handleOpenFolder, handleOpenFile, project.id, handleTogglePin, handleDeleteFile]);

  // ── Restore from trash ──
  const handleRestore = useCallback(async (fileId: string) => {
    try {
      await fetch('/api/projects', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id: fileId, type: 'file', updates: { trash_status: 'active' } }),
      });
      fetchSection('trashed');
      fetchFiles(currentParentId);
      toast.success('Restored');
      // Notify other tabs (SourcesList "trashed" badge) that a source
      // file may have changed state. Cheap to dispatch unconditionally —
      // listeners only refetch when they need to.
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('node:source-files-changed'));
      }
    } catch { toast.error('Failed to restore'); }
  }, [userId, fetchSection, fetchFiles, currentParentId]);

  // ── Permanent delete ──
  // Source files take a special path: rather than a single project_files
  // DELETE, they trigger the full disconnect pipeline (orphan datasets,
  // orphan syncs, delete credential, delete the source file). That flow
  // is gated by the destructive type-to-confirm modal — we open it here
  // instead of issuing the delete inline. Non-source files keep the
  // simple confirm-and-delete path.
  const handlePermanentDelete = useCallback(async (file: ProjectFile) => {
    if (file.type === 'source') {
      setSourceDeleteTarget(file);
      return;
    }
    if (!confirm('Permanently delete? This cannot be undone.')) return;
    try {
      await fetch(`/api/projects?userId=${userId}&id=${file.id}&type=file&permanent=true`, { method: 'DELETE' });
      fetchSection('trashed');
      toast.success('Permanently deleted');
    } catch { toast.error('Failed'); }
  }, [userId, fetchSection]);

  // ── Save documentation ──
  const handleSaveDoc = useCallback(async () => {
    try {
      await fetch('/api/projects', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id: project.id, type: 'project', updates: { documentation: docText } }),
      });
      onRefresh();
      setEditingDoc(false);
      toast.success('Documentation saved');
    } catch { toast.error('Failed to save'); }
  }, [userId, project.id, docText, onRefresh]);

  // ── Sort ──
  // Favourites (pinned) rise to the top of their kind: pinned folders →
  // pinned items → folders → items. So a favourited item climbs above
  // ordinary folders but never above a favourited folder. Within a tier,
  // the usual name/date order applies.
  const favTier = (f: ProjectFile) => {
    const fav = !!f.pinned;
    const folder = f.type === 'folder';
    return fav && folder ? 0 : fav ? 1 : folder ? 2 : 3;
  };
  const sortedFiles = [...files].sort((a, b) => {
    const ta = favTier(a);
    const tb = favTier(b);
    if (ta !== tb) return ta - tb;
    const cmp = sortCol === 'name' ? a.name.localeCompare(b.name) : new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime();
    return sortAsc ? cmp : -cmp;
  });

  const handleSort = (col: 'name' | 'updated_at') => {
    if (sortCol === col) setSortAsc(!sortAsc);
    else { setSortCol(col); setSortAsc(true); }
  };

  // ── Upload ──
  const uploadFiles = useCallback(async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (!arr.length) return;
    setUploadProgress({ current: 0, total: arr.length });
    for (let i = 0; i < arr.length; i++) {
      try {
        const fd = new FormData();
        fd.append('userId', userId); fd.append('projectId', project.id);
        if (currentParentId) fd.append('parentId', currentParentId);
        fd.append('file', arr[i]);
        const resp = await fetch('/api/projects/upload', { method: 'POST', body: fd });
        if (!resp.ok) throw new Error('Upload failed');
        setUploadProgress({ current: i + 1, total: arr.length });
      } catch { toast.error(`Error uploading ${arr[i].name}`); }
    }
    setUploadProgress(null);
    toast.success(`${arr.length} file${arr.length > 1 ? 's' : ''} uploaded`);
    fetchFiles(currentParentId);
  }, [userId, project.id, currentParentId, fetchFiles]);

  const handleFileInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) uploadFiles(e.target.files);
    e.target.value = '';
  }, [uploadFiles]);

  const handleDragEnter = useCallback((e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); dragCounter.current++; if (e.dataTransfer.types.includes('Files')) setIsDragging(true); }, []);
  const handleDragLeave = useCallback((e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); dragCounter.current--; if (dragCounter.current === 0) setIsDragging(false); }, []);
  const handleDragOver = useCallback((e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); }, []);
  const handleDrop = useCallback((e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); dragCounter.current = 0; setIsDragging(false); if (e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files); }, [uploadFiles]);

  const rid = project.id.substring(0, 20);

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div className={styles.pdContainer}>
      {/* ── Breadcrumb ── */}
      <div className={styles.pdBreadcrumb}>
        <svg className={styles.pdBreadcrumbIcon} viewBox="0 0 18 18" fill="currentColor" onClick={onBack}>
          <path d="M3 7.5L9 2l6 5.5V16a1 1 0 01-1 1H4a1 1 0 01-1-1V7.5z" />
        </svg>
        <span className={styles.pdBreadcrumbSep}>›</span>
        <span className={styles.pdBreadcrumbLink} onClick={onBack}>{project.space || 'Default'}</span>
        <span className={styles.pdBreadcrumbSep}>›</span>

        {folderStack.length === 0 ? (
          <span className={styles.pdBreadcrumbCurrent}>
            {project.name}
            {project.starred ? (
              <svg className={styles.pdBreadcrumbStar} viewBox="0 0 16 16" fill="currentColor" onClick={handleToggleStar}>
                <path d="M8 1l2.35 4.76 5.25.77-3.8 3.7.9 5.24L8 13.27l-4.7 2.47.9-5.24-3.8-3.7 5.25-.77z" />
              </svg>
            ) : (
              <svg className={styles.pdBreadcrumbStarEmpty} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" onClick={handleToggleStar}>
                <path d="M8 1l2.35 4.76 5.25.77-3.8 3.7.9 5.24L8 13.27l-4.7 2.47.9-5.24-3.8-3.7 5.25-.77z" />
              </svg>
            )}
          </span>
        ) : (
          <>
            <span className={styles.pdBreadcrumbLink} onClick={() => handleBreadcrumbClick(-1)}>{project.name}</span>
            {folderStack.map((f, i) => (
              <React.Fragment key={`${f.id}-${i}`}>
                <span className={styles.pdBreadcrumbSep}>›</span>
                {i === folderStack.length - 1
                  ? <span className={styles.pdBreadcrumbCurrent}>{f.name}</span>
                  : <span className={styles.pdBreadcrumbLink} onClick={() => handleBreadcrumbClick(i)}>{f.name}</span>
                }
              </React.Fragment>
            ))}
          </>
        )}
      </div>

      {project.description && <div className={styles.pdSubtitle}>{project.description}</div>}

      {/* ── Body ── */}
      <div className={styles.pdBody}>
        {/* ── Left sidebar ── */}
        <nav className={styles.pdSidebar}>
          <div style={{ padding: '4px 12px 6px', fontSize: 11, fontWeight: 700, color: 'var(--ws-text-tertiary)', letterSpacing: '.4px', textTransform: 'uppercase' }}>Preview</div>
          <SidebarBtn id="cover" icon="cover" label="Cover page" current={sidebarSection} onClick={setSidebarSection} badge="1" />

          <div style={{ padding: '10px 12px 6px', fontSize: 11, fontWeight: 700, color: 'var(--ws-text-tertiary)', letterSpacing: '.4px', textTransform: 'uppercase' }}>Project</div>
          <SidebarBtn id="files" icon="files" label="Files" current={sidebarSection} onClick={setSidebarSection} badge={String(totalFiles)} />
          <SidebarBtn id="autosaved" icon="auto" label="Autosaved" current={sidebarSection} onClick={setSidebarSection} />

          <div className={styles.pdSidebarDivider} />
          <SidebarBtn id="references" icon="refs" label="References" current={sidebarSection} onClick={setSidebarSection} info />
          <button className={`${styles.pdSidebarItem} ${styles.pdSidebarSubItem} ${sidebarSection === 'file-refs' ? styles.pdSidebarItemActive : ''}`} onClick={() => setSidebarSection('file-refs')}>File references</button>
          <button className={`${styles.pdSidebarItem} ${styles.pdSidebarSubItem} ${sidebarSection === 'ext-refs' ? styles.pdSidebarItemActive : ''}`} onClick={() => setSidebarSection('ext-refs')}>External references</button>

          <div className={styles.pdSidebarDivider} />
          <SidebarBtn id="trash" icon="trash" label="Trash" current={sidebarSection} onClick={setSidebarSection} badge={trashedCount > 0 ? String(trashedCount) : undefined} />

          <div className={styles.pdSidebarDivider} />
          <button className={styles.pdSidebarItem}>
            <SidebarIcon type="usage" /> Project usage
            <svg className={styles.pdSidebarExtIcon} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M1 9L9 1M9 1H3M9 1v6" /></svg>
          </button>
          <button className={styles.pdSidebarItem}>
            <SidebarIcon type="graph" /> Access graph
            <svg className={styles.pdSidebarExtIcon} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M1 9L9 1M9 1H3M9 1v6" /></svg>
          </button>
        </nav>

        {/* ── Main content ── */}
        <div
          className={`${styles.pdMain} ${styles.dropZone} ${isDragging ? styles.dropZoneActive : ''}`}
          onDragEnter={handleDragEnter} onDragLeave={handleDragLeave}
          onDragOver={handleDragOver} onDrop={handleDrop}
        >
          <input ref={fileInputRef} type="file" multiple style={{ display: 'none' }} onChange={handleFileInputChange} />

          {isDragging && (
            <div className={styles.dropOverlay}>
              <svg className={styles.dropOverlayIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M24 32V16m0 0l-6 6m6-6l6 6" /><rect x="6" y="8" width="36" height="32" rx="3" /></svg>
              <span className={styles.dropOverlayText}>Drop files here</span>
              <span className={styles.dropOverlayHint}>They&apos;ll be uploaded to the current folder</span>
            </div>
          )}

          {uploadProgress && (
            <div className={styles.uploadProgress}>
              <span>Uploading {uploadProgress.current}/{uploadProgress.total}…</span>
              <div className={styles.uploadProgressBar}><div className={styles.uploadProgressFill} style={{ width: `${(uploadProgress.current / uploadProgress.total) * 100}%` }} /></div>
            </div>
          )}

          {/* ══ SECTION: COVER PAGE ══ */}
          {sidebarSection === 'cover' && (
            <>
              <div className={styles.pdMainToolbar}>
                <h2 className={styles.pdMainTitle}>Cover page</h2>
              </div>
              <div className={styles.pdFilesScroll} style={{ padding: 24 }}>
                <div style={{ maxWidth: 680 }}>
                  <h3 style={{ fontSize: 18, fontWeight: 600, color: 'var(--ws-text)', margin: '0 0 8px' }}>{project.name}</h3>
                  <p style={{ fontSize: 14, color: 'var(--ws-text-secondary)', marginBottom: 20 }}>{project.description || 'No description provided.'}</p>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>Documentation</span>
                    {!editingDoc && (
                      <button className={styles.pdActionsBtn} onClick={() => { setDocText(project.documentation || ''); setEditingDoc(true); }}>Edit</button>
                    )}
                  </div>
                  {editingDoc ? (
                    <div>
                      <textarea
                        value={docText} onChange={e => setDocText(e.target.value)}
                        style={{ width: '100%', minHeight: 200, padding: 12, border: '1px solid var(--ws-border)', borderRadius: 4, fontSize: 14, fontFamily: 'inherit', background: 'var(--ws-input-bg)', color: 'var(--ws-text)', resize: 'vertical' }}
                        placeholder="Write documentation for this project…"
                      />
                      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                        <button className={styles.modalCreateBtn} onClick={handleSaveDoc}>Save</button>
                        <button className={styles.modalCancelBtn} onClick={() => setEditingDoc(false)}>Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ padding: 16, background: 'var(--ws-bg-subtle)', borderRadius: 4, fontSize: 14, color: 'var(--ws-text-secondary)', whiteSpace: 'pre-wrap', minHeight: 80, lineHeight: 1.6 }}>
                      {project.documentation || 'No documentation yet. Click Edit to add documentation.'}
                    </div>
                  )}

                  <div style={{ marginTop: 28, display: 'flex', gap: 24 }}>
                    <div><span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary)' }}>Files</span><br /><span style={{ fontSize: 20, fontWeight: 600, color: 'var(--ws-text)' }}>{totalFiles}</span></div>
                    <div><span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary)' }}>Pinned</span><br /><span style={{ fontSize: 20, fontWeight: 600, color: 'var(--ws-text)' }}>{pinnedCount}</span></div>
                    <div><span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary)' }}>Created</span><br /><span style={{ fontSize: 14, color: 'var(--ws-text)' }}>{formatDateShort(project.created_at)}</span></div>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ══ SECTION: FILES (with pinned banner) ══ */}
          {sidebarSection === 'files' && (
            <>
              <div className={styles.pdMainToolbar}>
                <h2 className={styles.pdMainTitle}>Files</h2>
                <button className={styles.pdActionsBtn} onClick={() => fileInputRef.current?.click()}>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 12V4m0 0L5 7m3-3l3 3" /><path d="M2 11v2a1 1 0 001 1h10a1 1 0 001-1v-2" /></svg>
                  Upload
                </button>
                <button className={styles.pdActionsBtn}>Actions <svg width="10" height="6" viewBox="0 0 10 6" fill="currentColor"><path d="M0 0l5 6 5-6z" /></svg></button>
                <div style={{ position: 'relative' }}>
                  <button className={styles.pdNewBtn} onClick={() => setShowNewDropdown(!showNewDropdown)}>+ New <span className={styles.pdNewBtnCaret} /></button>
                  {showNewDropdown && <NewDropdown onAction={handleNewAction} onClose={() => setShowNewDropdown(false)} />}
                </div>
              </div>

              <div className={styles.pdFilesScroll}>
                {isLoading ? (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 60, gap: 10, color: 'var(--ws-text-secondary)' }}><div className={styles.spinner} /> Loading…</div>
                ) : sortedFiles.length === 0 ? (
                  <div className={styles.pdFilesEmpty}>
                    <svg className={styles.pdFilesEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="6" y="8" width="36" height="32" rx="3" /><path d="M6 16h36M16 8v8" /></svg>
                    <div>This {currentParentId ? 'folder' : 'project'} is empty</div>
                    <div style={{ fontSize: 13, marginTop: 4 }}>
                      Click <strong>+ New</strong> to add resources, or{' '}
                      <span style={{ color: '#2d72d2', cursor: 'pointer', fontWeight: 500 }} onClick={() => fileInputRef.current?.click()}>upload files</span>.
                    </div>
                  </div>
                ) : (
                  <table className={styles.pdFilesTable}>
                    <thead><tr>
                      <th onClick={() => handleSort('name')}>Name {sortCol === 'name' && <span className={styles.pdSortArrow}>{sortAsc ? '▲' : '▼'}</span>}</th>
                      <th onClick={() => handleSort('updated_at')}>Last updated {sortCol === 'updated_at' && <span className={styles.pdSortArrow}>{sortAsc ? '▲' : '▼'}</span>}</th>
                      <th>Tags</th>
                      <th style={{ width: 40 }}></th>
                    </tr></thead>
                    <tbody>
                      {/* ── Inline creation row ── */}
                      {inlineCreate && (
                        <tr className={styles.pdInlineEditRow}>
                          <td>
                            <div className={styles.pdFileName}>
                              <FileTypeIcon type={inlineCreate.type} />
                              <div style={{ flex: 1 }}>
                                <input
                                  ref={inlineInputRef}
                                  className={styles.pdInlineInput}
                                  value={inlineName}
                                  onChange={e => { setInlineName(e.target.value); setInlineError(''); }}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter' && inlineName.trim() && !isInlineCreating) handleInlineConfirm();
                                    if (e.key === 'Escape') handleInlineCancel();
                                  }}
                                  placeholder={`New ${inlineCreate.type} name…`}
                                  spellCheck={false}
                                  autoComplete="off"
                                />
                                {inlineError && (
                                  <div className={styles.pdInlineError}>
                                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="7" stroke="#c23030" strokeWidth="1.5" /><path d="M8 5v4" stroke="#c23030" strokeWidth="1.5" strokeLinecap="round" /><circle cx="8" cy="11.5" r=".75" fill="#c23030" /></svg>
                                    {inlineError}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td></td>
                          <td></td>
                          <td>
                            <div className={styles.pdInlineActions}>
                              <button className={styles.pdInlineConfirm} onClick={handleInlineConfirm} disabled={!inlineName.trim() || isInlineCreating}>{isInlineCreating ? 'Creating…' : 'Create'}</button>
                              <button className={styles.pdInlineCancel} onClick={handleInlineCancel}>✕</button>
                            </div>
                          </td>
                        </tr>
                      )}

                      {/* ── File rows ── */}
                      {sortedFiles.map(file => (
                        <tr
                          key={file.id}
                          className={styles.pdFileRow}
                          onClick={() => {
                            if (renamingFileId) return;
                            if (parsingFileId === file.id) return;
                            if (file.type === 'folder') handleOpenFolder(file);
                            else handleOpenFile(file);
                          }}
                          onContextMenu={(e) => handleContextMenu(e, file)}
                          style={{
                            cursor: parsingFileId === file.id ? 'wait' : isClickableType(file.type) ? 'pointer' : undefined,
                            opacity: parsingFileId === file.id ? 0.6 : undefined,
                          }}
                        >
                          <td>
                            <div className={styles.pdFileName}>
                              <FileTypeIcon type={file.type} metadata={file.metadata} />
                              <OrphanIndicator file={file} />
                              {renamingFileId === file.id ? (
                                <input
                                  ref={renameInputRef}
                                  className={styles.pdInlineInput}
                                  value={renameValue}
                                  onChange={e => setRenameValue(e.target.value)}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') handleRenameConfirm();
                                    if (e.key === 'Escape') handleRenameCancel();
                                  }}
                                  onBlur={handleRenameConfirm}
                                  onClick={e => e.stopPropagation()}
                                  spellCheck={false}
                                  autoFocus
                                />
                              ) : (
                                <>
                                  {file.name}
                                  {parsingFileId === file.id && <span style={{ marginLeft: 8, fontSize: 11, color: '#2d72d2', fontWeight: 500 }}>Parsing…</span>}
                                  <button
                                    title={file.pinned ? 'Unfavorite' : 'Favorite'}
                                    className={`${styles.pdRowStar}${file.pinned ? ` ${styles.pdRowStarActive}` : ''}`}
                                    onClick={(e) => { e.stopPropagation(); handleTogglePin(file.id, file.pinned); }}
                                  >
                                    <svg width="14" height="14" viewBox="0 0 16 16" fill={file.pinned ? '#f5c518' : 'none'} stroke={file.pinned ? '#f5c518' : 'currentColor'} strokeWidth="1.3">
                                      <path d="M8 1l2.35 4.76 5.25.77-3.8 3.7.9 5.24L8 13.27l-4.7 2.47.9-5.24-3.8-3.7 5.25-.77z" />
                                    </svg>
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                          <td>{formatDate(file.updated_at)}</td>
                          <td>{file.tags.length > 0 ? file.tags.join(', ') : <span style={{ color: 'var(--ws-text-quaternary)' }}>—</span>}</td>
                          <td onClick={e => e.stopPropagation()}>
                            <div style={{ display: 'flex', gap: 4 }}>
                              <button title="More actions" onClick={(e) => { e.stopPropagation(); handleContextMenu(e as any, file); }} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2, color: 'var(--ws-text-quaternary)', fontSize: 11 }}>⋯</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* ══ SECTION: AUTOSAVED ══ */}
          {sidebarSection === 'autosaved' && (
            <>
              <div className={styles.pdMainToolbar}><h2 className={styles.pdMainTitle}>Autosaved</h2></div>
              <div className={styles.pdFilesScroll}>
                {sectionLoading ? (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 60, gap: 10, color: 'var(--ws-text-secondary)' }}><div className={styles.spinner} /> Loading…</div>
                ) : sectionFiles.length === 0 ? (
                  <div className={styles.pdFilesEmpty}>
                    <SidebarIcon type="auto" />
                    <div style={{ marginTop: 8 }}>No autosaved resources</div>
                    <div style={{ fontSize: 13, marginTop: 4, color: 'var(--ws-text-tertiary)' }}>Resources created within the project that are automatically saved without a designated location will appear here.</div>
                  </div>
                ) : (
                  <table className={styles.pdFilesTable}>
                    <thead><tr><th>Name</th><th>Last updated</th><th>Type</th></tr></thead>
                    <tbody>
                      {sectionFiles.map(f => (
                        <tr key={f.id}><td><div className={styles.pdFileName}><FileTypeIcon type={f.type} metadata={f.metadata} /><OrphanIndicator file={f} />{f.name}</div></td><td>{formatDate(f.updated_at)}</td><td>{f.type}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* ══ SECTION: REFERENCES (overview) ══ */}
          {sidebarSection === 'references' && (
            <>
              <div className={styles.pdMainToolbar}><h2 className={styles.pdMainTitle}>References</h2></div>
              <div className={styles.pdFilesScroll} style={{ padding: 24 }}>
                <p style={{ fontSize: 14, color: 'var(--ws-text-secondary)', marginBottom: 20 }}>
                  References are files that flow into this project from other sources. They help track data lineage and dependencies.
                </p>
                <div style={{ display: 'flex', gap: 16 }}>
                  <div onClick={() => setSidebarSection('file-refs')} style={{ flex: 1, padding: 20, background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 6, cursor: 'pointer' }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)', marginBottom: 4 }}>File references</div>
                    <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>Files that flow into this project</div>
                  </div>
                  <div onClick={() => setSidebarSection('ext-refs')} style={{ flex: 1, padding: 20, background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 6, cursor: 'pointer' }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)', marginBottom: 4 }}>External references</div>
                    <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>External URLs and resources</div>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ══ SECTION: FILE REFS ══ */}
          {sidebarSection === 'file-refs' && (
            <>
              <div className={styles.pdMainToolbar}><h2 className={styles.pdMainTitle}>File references</h2></div>
              <div className={styles.pdFilesScroll}>
                {sectionLoading ? (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 60, gap: 10, color: 'var(--ws-text-secondary)' }}><div className={styles.spinner} /> Loading…</div>
                ) : sectionFiles.length === 0 ? (
                  <div className={styles.pdFilesEmpty}>
                    <SidebarIcon type="refs" />
                    <div style={{ marginTop: 8 }}>No file references</div>
                    <div style={{ fontSize: 13, marginTop: 4, color: 'var(--ws-text-tertiary)' }}>Files that flow into this project from other locations will appear here.</div>
                  </div>
                ) : (
                  <table className={styles.pdFilesTable}>
                    <thead><tr><th>Name</th><th>Last updated</th><th>Source</th></tr></thead>
                    <tbody>
                      {sectionFiles.map(f => (
                        <tr key={f.id}><td><div className={styles.pdFileName}><FileTypeIcon type={f.type} metadata={f.metadata} /><OrphanIndicator file={f} />{f.name}</div></td><td>{formatDate(f.updated_at)}</td><td style={{ color: 'var(--ws-text-tertiary)' }}>{f.source_id || '—'}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* ══ SECTION: EXTERNAL REFS ══ */}
          {sidebarSection === 'ext-refs' && (
            <>
              <div className={styles.pdMainToolbar}><h2 className={styles.pdMainTitle}>External references</h2></div>
              <div className={styles.pdFilesScroll}>
                {sectionLoading ? (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 60, gap: 10, color: 'var(--ws-text-secondary)' }}><div className={styles.spinner} /> Loading…</div>
                ) : sectionFiles.length === 0 ? (
                  <div className={styles.pdFilesEmpty}>
                    <SidebarIcon type="refs" />
                    <div style={{ marginTop: 8 }}>No external references</div>
                    <div style={{ fontSize: 13, marginTop: 4, color: 'var(--ws-text-tertiary)' }}>External links and resources added to this project will appear here.</div>
                  </div>
                ) : (
                  <table className={styles.pdFilesTable}>
                    <thead><tr><th>Name</th><th>URL</th><th>Added</th></tr></thead>
                    <tbody>
                      {sectionFiles.map(f => (
                        <tr key={f.id}><td><div className={styles.pdFileName}><FileTypeIcon type="link" />{f.name}</div></td><td><a href={f.url} target="_blank" rel="noreferrer" style={{ color: '#2d72d2' }}>{f.url || '—'}</a></td><td>{formatDateShort(f.created_at)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* ══ SECTION: TRASH ══ */}
          {sidebarSection === 'trash' && (
            <>
              <div className={styles.pdMainToolbar}><h2 className={styles.pdMainTitle}>Trash</h2></div>
              <div className={styles.pdFilesScroll}>
                {sectionLoading ? (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 60, gap: 10, color: 'var(--ws-text-secondary)' }}><div className={styles.spinner} /> Loading…</div>
                ) : sectionFiles.length === 0 ? (
                  <div className={styles.pdFilesEmpty}>
                    <SidebarIcon type="trash" />
                    <div style={{ marginTop: 8 }}>Trash is empty</div>
                    <div style={{ fontSize: 13, marginTop: 4, color: 'var(--ws-text-tertiary)' }}>Deleted resources will appear here and can be recovered or permanently removed.</div>
                  </div>
                ) : (
                  <table className={styles.pdFilesTable}>
                    <thead><tr><th>Name</th><th>Type</th><th>Deleted</th><th style={{ width: 160 }}>Actions</th></tr></thead>
                    <tbody>
                      {sectionFiles.map(f => (
                        <tr key={f.id}>
                          <td><div className={styles.pdFileName}><FileTypeIcon type={f.type} metadata={f.metadata} /><OrphanIndicator file={f} />{f.name}</div></td>
                          <td>{f.type}</td>
                          <td>{f.trashed_at ? formatDateShort(f.trashed_at) : '—'}</td>
                          <td onClick={e => e.stopPropagation()}>
                            <div style={{ display: 'flex', gap: 8 }}>
                              <button onClick={() => setRestoreConfirm({ id: f.id, name: f.name, type: f.type })} style={{ padding: '3px 10px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)', color: '#2d72d2', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>Restore</button>
                              <button onClick={() => handlePermanentDelete(f)} style={{ padding: '3px 10px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)', color: '#cd4246', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>Delete</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </div>

        {/* ── Overview sidebar (right) ── */}
        {showOverview && (
          <aside className={styles.pdOverview}>
            <div className={styles.pdOverviewHeader}>
              <span className={styles.pdOverviewTitle}>
                <svg className={styles.pdOverviewTitleIcon} viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M8 5v1M8 8v3" strokeWidth="1.5" stroke="currentColor" /></svg>
                Overview
              </span>
              <button className={styles.pdOverviewClose} onClick={() => setShowOverview(false)}>✕</button>
            </div>
            <div className={styles.pdOverviewName}>
              <svg className={styles.pdOverviewNameIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="3" width="12" height="12" rx="2" /><path d="M3 7h12" /></svg>
              <span className={styles.pdOverviewNameText}>{project.name}</span>
            </div>
            <div className={styles.pdOverviewSection}>
              <div className={styles.pdOverviewSectionTitle}>Description</div>
              <div className={styles.pdOverviewSectionValue}>{project.description || <span style={{ color: 'var(--ws-text-quaternary)', fontStyle: 'italic' }}>No description</span>}</div>
            </div>
            <div className={styles.pdOverviewSection}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className={styles.pdOverviewSectionTitle}>Documentation</span>
                <span className={styles.pdOverviewSectionAction} onClick={() => { setSidebarSection('cover'); }}>View ›</span>
              </div>
              <div className={styles.pdOverviewSectionValue}>{project.documentation ? project.documentation.substring(0, 120) + (project.documentation.length > 120 ? '…' : '') : 'No documentation'}</div>
            </div>
            <div className={styles.pdOverviewSection}>
              <div className={styles.pdOverviewSectionTitle}>Point of contact</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                <div style={{ width: 28, height: 28, borderRadius: '50%', background: 'rgba(45,114,210,.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 600, color: '#2d72d2' }}>{userId.charAt(0).toUpperCase()}</div>
                <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Owner</span>
              </div>
            </div>
            <div className={styles.pdOverviewMeta}>
              <div className={styles.pdOverviewMetaTitle}>Metadata</div>
              <div className={styles.pdOverviewMetaRow}><span className={styles.pdOverviewMetaLabel}>RID</span><span className={styles.pdOverviewMetaValue}>{rid}…<button className={styles.pdOverviewMetaCopy} onClick={() => { navigator.clipboard?.writeText(project.id); toast.success('Copied'); }}>Copy</button></span></div>
              <div className={styles.pdOverviewMetaRow}><span className={styles.pdOverviewMetaLabel}>Location</span><span className={styles.pdOverviewMetaValue}>/{project.space}/{project.name}<button className={styles.pdOverviewMetaCopy} onClick={() => { navigator.clipboard?.writeText(`/${project.space}/${project.name}`); toast.success('Copied'); }}>Copy</button></span></div>
              <div className={styles.pdOverviewMetaRow}><span className={styles.pdOverviewMetaLabel}>Space</span><span className={styles.pdOverviewMetaValue}>{project.space || 'Default'}</span></div>
              <div className={styles.pdOverviewMetaRow}><span className={styles.pdOverviewMetaLabel}>Created</span><span className={styles.pdOverviewMetaValue} style={{ fontFamily: 'inherit' }}>{formatDateShort(project.created_at)}</span></div>
              <div className={styles.pdOverviewMetaRow}><span className={styles.pdOverviewMetaLabel}>Files</span><span className={styles.pdOverviewMetaValue} style={{ fontFamily: 'inherit' }}>{totalFiles}</span></div>
            </div>
          </aside>
        )}
      </div>

      {/* ── Context menu portal ── */}
      {contextMenu && (
        <FileContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          file={contextMenu.file}
          onAction={handleContextAction}
          onClose={() => setContextMenu(null)}
        />
      )}

      {/* ── Destructive source-delete modal ──
          Triggered when the user clicks "Delete" on a source file in
          the trash section. Type-to-confirm gates the action; on
          confirm we hit /api/integrations/[service]/disconnect, which
          runs the orphan pipeline (orphans datasets/syncs, deletes
          the credential, and DELETEs this source row from project_files).
          The modal stays open on failure so the user can retry without
          retyping the confirmation word. */}
      {sourceDeleteTarget && (() => {
        const service = (sourceDeleteTarget.metadata?.service as string) || '';
        const integration = service
          ? IntegrationRegistry.getAll().find(i => i.id === service)
          : undefined;
        return (
          <RemoveSourceConfirmModal
            sourceName={integration?.name || sourceDeleteTarget.name}
            confirmationWord={service || sourceDeleteTarget.name}
            onCancel={() => setSourceDeleteTarget(null)}
            onConfirm={async () => {
              if (!service) {
                throw new Error('Source file is missing its service metadata');
              }
              const response = await fetch(`/api/integrations/${service}/disconnect`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId }),
              });
              if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data.error || 'Failed to permanently delete source');
              }
              const data: { datasetsOrphaned?: number; syncsOrphaned?: number } =
                await response.json().catch(() => ({}));
              const ds = data.datasetsOrphaned ?? 0;
              const sy = data.syncsOrphaned ?? 0;
              const summary = ds === 0 && sy === 0
                ? 'No dependent datasets or syncs.'
                : `${ds} dataset${ds === 1 ? '' : 's'} and ${sy} sync${sy === 1 ? '' : 's'} are now orphaned (read-only).`;
              toast.success(`${integration?.name || service} permanently removed`, { description: summary });
              fetchSection('trashed');
              fetchFiles(currentParentId);
              // Notify SourcesList (and any other listener) so the
              // disconnected source disappears from the connected list
              // immediately, without waiting for a manual refresh.
              if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('node:source-files-changed'));
              }
              setSourceDeleteTarget(null);
            }}
          />
        );
      })()}

      {/* ── Reversible trash / restore confirmations (any item or folder) ── */}
      {trashConfirm && (
        <ConfirmDialog
          icon="warning-sign"
          iconColor="#d9822b"
          title={<>Move <strong>{trashConfirm.name}</strong> to trash?</>}
          body={`You will be able to restore this ${trashConfirm.type === 'folder' ? 'folder' : 'item'} later from Trash.`}
          confirmLabel="Move to trash"
          onConfirm={async () => { await handleDeleteFile(trashConfirm.id); setTrashConfirm(null); }}
          onClose={() => setTrashConfirm(null)}
        />
      )}
      {restoreConfirm && (
        <ConfirmDialog
          title={<>Do you want to restore <strong>{restoreConfirm.name}</strong> from the trash?</>}
          confirmLabel="Restore"
          onConfirm={async () => { await handleRestore(restoreConfirm.id); setRestoreConfirm(null); }}
          onClose={() => setRestoreConfirm(null)}
        />
      )}
    </div>
  );
}

// ── Sidebar button helper ──
function SidebarBtn({ id, icon, label, current, onClick, badge, info }: {
  id: SidebarSection; icon: string; label: string;
  current: SidebarSection; onClick: (s: SidebarSection) => void;
  badge?: string; info?: boolean;
}) {
  return (
    <button
      className={`${styles.pdSidebarItem} ${current === id ? styles.pdSidebarItemActive : ''}`}
      onClick={() => onClick(id)}
    >
      <SidebarIcon type={icon} />
      {label}
      {info && <span style={{ marginLeft: 'auto', width: 14, height: 14, borderRadius: '50%', border: '1px solid var(--ws-border-strong)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, color: 'var(--ws-text-tertiary)', fontWeight: 700 }}>i</span>}
      {badge && <span className={styles.pdSidebarBadge}>{badge}</span>}
    </button>
  );
}
