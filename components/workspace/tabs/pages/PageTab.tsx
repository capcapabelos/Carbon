// components/workspace/tabs/pages/PageTab.tsx — v3.0
/**
 * Page Tab — Palantir Node Notepad Home
 *
 * "New document" opens a Palantir-style Save modal:
 *   - File name (pre-filled with timestamp)
 *   - Location (auto-assigned to first available folder/project)
 *   - Dropdown: "Recent locations" list (folders + projects)
 *   - Browse: opens full ProjectLocationPicker
 *
 * Creates project_files row with type='page'.
 */

'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import { useWorkspace } from '../../WorkspaceShell';
import ProjectLocationPicker, { type LocationSelection } from '../projects/ProjectLocationPicker';
import { useFavoriteLocation } from '../projects/useFavoriteLocation';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
import { FolioEditor } from './folio';
import styles from './pages.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import MoveArtifactModal from '@/components/workspace/shared/MoveArtifactModal';
import ConfirmDialog from '@/components/workspace/shared/ConfirmDialog';
import { checkArtifactNameAvailable } from '@/lib/projects/nameAvailability';
import { useCreateAutosave } from '@/lib/projects/useCreateAutosave';
import { useArtifactTrash } from '@/lib/projects/useArtifactTrash';
import { useWorkspaceRole } from '@/lib/hooks/useWorkspaceRole';

// ============================================================================
// TYPES
// ============================================================================

interface PageDocument {
  id: string;
  project_id: string;
  user_id: string;
  parent_id: string | null;
  name: string;
  type: 'page';
  size_bytes: number;
  tags: string[];
  metadata: Record<string, any>;
  pinned: boolean;
  created_at: string;
  updated_at: string;
  project_name?: string;
  folder_name?: string;
  folder_path?: string;
  author_name?: string;
}

type FilterTab = 'recents' | 'created-by-me' | 'favorites' | 'all';

// ============================================================================
// SESSION / LOCAL PERSISTENCE
// ============================================================================

const PG_SESSION_KEY = 'pages_tab_nav';

function savePageNav(f: FilterTab) { try { sessionStorage.setItem(PG_SESSION_KEY, JSON.stringify({ filterTab: f })); } catch {} }
function restorePageNav(): FilterTab { try { const r = sessionStorage.getItem(PG_SESSION_KEY); if (r) { const p = JSON.parse(r); if (p?.filterTab) return p.filterTab; } } catch {} return 'recents'; }

// ============================================================================
// ICONS
// ============================================================================

function PageDocIcon({ size = 18, style }: { size?: number; style?: React.CSSProperties }) {
  const color = style?.color as string || '#2d72d2';
  return <span style={style}>{renderIconByName('page-layout', size, color)}</span>;
}

function FolderIcon16() {
  return <span style={{ flexShrink: 0 }}>{renderIconByName('folder-open', 16, '#E8A838')}</span>;
}

function ProjectIcon16() {
  return <span style={{ flexShrink: 0 }}>{renderIconByName('projects', 16, '#E8A838')}</span>;
}

// ============================================================================
// REFERENCE EXAMPLES
// ============================================================================

const EXAMPLE_TEMPLATES = [
  { 
    id: 'tpl-prd', 
    title: 'Product Requirements (PRD)', 
    desc: 'Standard template for scoping new features and product requirements.', 
    content: '<h1 data-block-id="prd-1" data-block-type="h1">Product Requirements Document</h1><div data-block-id="prd-2" data-block-type="callout" data-block-settings=\'{"type":"info"}\'><strong>Status:</strong> Draft &nbsp;|&nbsp; <strong>Target Release:</strong> Q3</div><h2 data-block-id="prd-3" data-block-type="h2">1. Overview</h2><p data-block-id="prd-4" data-block-type="p">Briefly describe the objective of this product or feature and why it matters to the users.</p><h2 data-block-id="prd-5" data-block-type="h2">2. Goals & Non-Goals</h2><div data-block-id="prd-6" data-block-type="columns"></div><h2 data-block-id="prd-7" data-block-type="h2">3. User Stories</h2><div data-block-id="prd-8" data-block-type="table"></div><h2 data-block-id="prd-9" data-block-type="h2">4. Design & Architecture</h2><div data-block-id="prd-10" data-block-type="file"></div>' 
  },
  { 
    id: 'tpl-meeting', 
    title: 'Meeting Notes', 
    desc: 'Structured meeting minutes with action items and agenda.', 
    content: '<h1 data-block-id="mtg-1" data-block-type="h1">Weekly Sync</h1><p data-block-id="mtg-2" data-block-type="p"><strong>Date:</strong> <span style="color:var(--ws-text-tertiary)">@Today</span></p><h2 data-block-id="mtg-3" data-block-type="h2">Agenda</h2><p data-block-id="mtg-4" data-block-type="p">1. Project updates<br>2. Blockers<br>3. Next steps</p><h2 data-block-id="mtg-5" data-block-type="h2">Action Items</h2><div data-block-id="mtg-6" data-block-type="checklist"></div>' 
  },
  { 
    id: 'tpl-techspec', 
    title: 'Technical Specification', 
    desc: 'Architecture design document for engineering teams.', 
    content: '<h1 data-block-id="tech-1" data-block-type="h1">Technical Specification</h1><div data-block-id="tech-2" data-block-type="callout" data-block-settings=\'{"type":"warning"}\'>Ensure all API endpoints are reviewed by the security team before merging.</div><h2 data-block-id="tech-3" data-block-type="h2">Architecture Diagram</h2><div data-block-id="tech-4" data-block-type="mermaid" data-block-settings=\'{"code":"graph TD;\\n  Client--\>API_Gateway;\\n  API_Gateway--\>Auth_Service;\\n  API_Gateway--\>Data_Service;"}\'></div><h2 data-block-id="tech-5" data-block-type="h2">Data Models</h2><div data-block-id="tech-6" data-block-type="code-block" data-block-settings=\'{"language":"typescript","code":"interface User {\\n  id: string;\\n  name: string;\\n}"}\'></div>' 
  },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function PageTab() {
  const { user, isLoaded } = useUser();
  const userId = user?.id || '';
  const { trackRecent, currentView, navigateTo } = useWorkspace();
  const { role, canWrite, isLoaded: roleLoaded } = useWorkspaceRole();

  // Breadcrumb deep-link → open Project & Files at the notepad's project
  // (root) or a specific ancestor folder. FilesTab consumes this deepState.
  const openInFiles = useCallback((projectId: string, folderId?: string | null) => {
    navigateTo({
      id: 'files',
      type: 'files',
      label: 'Files',
      deepState: folderId ? { projectId, folderId } : { projectId },
    });
  }, [navigateTo]);

  const [filterTab, setFilterTab] = useState<FilterTab>(restorePageNav());
  const [documents, setDocuments] = useState<PageDocument[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  const { favorite } = useFavoriteLocation(userId);

  // Save modal state
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [newDocName, setNewDocName] = useState('');
  const [selectedLocation, setSelectedLocation] = useState<LocationSelection | null>(null);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<{ id: string; content: string } | null>(null);

  // Autosave-on-hard-out: if the Save modal unmounts WITHOUT an explicit
  // dismiss/save (tab close, navigating to another app), persist the draft to
  // the chosen folder flagged is_autosaved. Gated on showSaveModal so it only
  // captures a real in-flight Save draft.
  const { markDone } = useCreateAutosave({
    enabled: showSaveModal && newDocName.trim().length > 0 && !!selectedLocation?.projectId,
    type: 'page',
    name: newDocName,
    projectId: selectedLocation?.projectId ?? null,
    folderId: selectedLocation?.folderId ?? null,
  });

  // Open doc / context menu
  const [openDoc, setOpenDoc] = useState<PageDocument | null>(null);
  // File ▸ Move — relocate the open notepad in Project & Files.
  const [moving, setMoving] = useState(false);
  // File ▸ Move to trash / Restore — reversible confirm dialog.
  const trash = useArtifactTrash(openDoc?.id);
  const [confirmAction, setConfirmAction] = useState<'trash' | 'restore' | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; doc: PageDocument } | null>(null);

  // ── Handle deepState: open doc directly from ProjectDetailView ──
  const deepStateConsumed = useRef(false);
  // ── Handle uniform `create` deepState: auto-pop the Save modal seeded with
  //    the +New origin location (project + folder). One-shot so it doesn't
  //    re-pop on re-render / restore / back-forward.
  const createConsumed = useRef(false);
  useEffect(() => {
    const ds = (currentView as any)?.deepState;
    if (ds?.pageFileId && !deepStateConsumed.current && userId) {
      deepStateConsumed.current = true;
      // Fetch the full file content from DB before opening
      (async () => {
        let metadata: Record<string, any> = {};
        try {
          const res = await fetch(`/api/pages/save?fileId=${ds.pageFileId}`);
          if (res.ok) {
            const data = await res.json();
            metadata = data.file?.metadata || {};
          }
        } catch {}
        setOpenDoc({
          id: ds.pageFileId,
          project_id: ds.projectId || '',
          user_id: userId,
          parent_id: null,
          name: ds.pageName || 'Untitled',
          type: 'page',
          size_bytes: 0,
          tags: [],
          metadata,
          pinned: false,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          project_name: ds.projectName,
        });
      })();
    }
  }, [currentView, userId]);

  useEffect(() => { savePageNav(filterTab); }, [filterTab]);

  // ── Fetch documents ──
  const fetchDocuments = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const projRes = await fetch(`/api/projects?userId=${userId}`);
      if (!projRes.ok) { setDocuments([]); setIsLoading(false); return; }
      const projData = await projRes.json();
      const allPages: PageDocument[] = [];
      for (const proj of (projData.projects || [])) {
        try {
          const filesRes = await fetch(`/api/projects?userId=${userId}&projectId=${proj.id}`);
          if (!filesRes.ok) continue;
          const filesData = await filesRes.json();
          const allFiles = filesData.files || [];
          // Build a folder lookup: id → name
          const folderMap = new Map<string, string>();
          for (const f of allFiles) {
            if (f.type === 'folder') folderMap.set(f.id, f.name);
          }
          const pages = allFiles
            .filter((f: any) => f.type === 'page' && f.trash_status !== 'trashed')
            .map((f: any) => {
              const folderName = f.parent_id ? folderMap.get(f.parent_id) || '' : '';
              const folderPath = folderName
                ? `/${proj.name}/${folderName}`
                : `/${proj.name}`;
              return {
                ...f,
                project_name: proj.name,
                folder_name: folderName,
                folder_path: folderPath,
                author_name: user?.fullName || user?.username || 'You',
              };
            });
          allPages.push(...pages);
        } catch {}
      }
      setDocuments(allPages);
    } catch {} finally { setIsLoading(false); }
  }, [userId, user]);

  useEffect(() => { if (isLoaded && userId) fetchDocuments(); }, [isLoaded, userId, fetchDocuments]);

  // ── Open Save modal — default to the workspace favorite folder ──
  //    `seedLocation` overrides the favorite default (used by the +New
  //    create-consumer so the doc lands where +New was clicked).
  const openSaveModal = useCallback((
    template?: { id: string; content: string },
    seedLocation?: LocationSelection,
  ) => {
    const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
    setNewDocName(`New Document - ${ts}`);
    setIsCreating(false);
    setSelectedTemplate(template || null);
    setSelectedLocation(seedLocation ?? favorite ?? null);
    setShowSaveModal(true);
  }, [favorite]);

  // Seed the favorite once it resolves if the modal opened before the fetch
  // landed (and the user hasn't picked a location yet).
  useEffect(() => {
    if (showSaveModal && favorite && !selectedLocation) setSelectedLocation(favorite);
  }, [showSaveModal, favorite, selectedLocation]);

  // ── +New create-consumer: auto-pop the Save modal seeded with the origin
  //    location. Skips the favorite default; manual picker remains an override.
  //    Resolves the project name so the destination label reads like the
  //    manual picker's path ("/Project/folder").
  useEffect(() => {
    const ds = (currentView as any)?.deepState;
    if (ds?.create === 'page' && !createConsumed.current && userId) {
      createConsumed.current = true;
      const folderName: string | null = ds.locationFolderName ?? null;
      const seed: LocationSelection = {
        projectId: ds.locationProjectId,
        projectName: '',
        folderId: ds.locationFolderId ?? null,
        folderPath: folderName ? `/${folderName}` : '/',
      };
      // Open immediately with what we know; backfill the project name.
      openSaveModal(undefined, seed);
      (async () => {
        try {
          const res = await fetch(`/api/projects?userId=${userId}`);
          if (!res.ok) return;
          const data = await res.json();
          const proj = (data.projects || []).find((p: any) => p.id === seed.projectId);
          if (!proj) return;
          setSelectedLocation((curr) => {
            // Only enrich the auto-seed; never clobber a manual override.
            if (!curr || curr.projectId !== seed.projectId || curr.folderId !== seed.folderId) return curr;
            return {
              ...curr,
              projectName: proj.name,
              folderPath: folderName ? `/${proj.name}/${folderName}` : `/${proj.name}`,
            };
          });
        } catch {}
      })();
    }
  }, [currentView, userId, openSaveModal]);

  // ── Create page ──
  const handleCreate = useCallback(async () => {
    if (!newDocName.trim() || !selectedLocation || !userId || isCreating) return;
    setIsCreating(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          projectId: selectedLocation.projectId,
          parentId: selectedLocation.folderId,
          name: newDocName.trim(),
          fileType: 'page',
          metadata: { content: selectedTemplate ? selectedTemplate.content : '', word_count: 0 },
        }),
      });
      if (res.ok) {
        const data = await res.json();
        markDone();
        toast.success('Document created');
        setShowSaveModal(false);
        trackRecent({
          key: `page:${data.file?.id || Date.now()}`, iconType: 'page', label: newDocName.trim(),
          path: `Notepad > ${selectedLocation.folderPath}`,
          nav: { viewType: 'pages', viewLabel: 'Notepad' },
        });
        // Auto-open the newly created document with correct location info
        const newFile = data.file;
        if (newFile) {
          setOpenDoc({
            id: newFile.id,
            project_id: selectedLocation.projectId,
            user_id: userId,
            parent_id: selectedLocation.folderId,
            name: newDocName.trim(),
            type: 'page',
            size_bytes: 0,
            tags: [],
            metadata: { content: '' },
            pinned: false,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            project_name: selectedLocation.projectName,
            folder_name: selectedLocation.folderId ? (selectedLocation.folderPath.split('/').filter(Boolean).pop() || undefined) : undefined,
            folder_path: selectedLocation.folderPath,
            author_name: user?.fullName || user?.username || 'You',
          });
        }
        fetchDocuments();
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error || 'Failed to create document');
      }
    } catch { toast.error('Failed to create document'); }
    finally { setIsCreating(false); }
  }, [newDocName, selectedLocation, userId, isCreating, fetchDocuments, trackRecent, selectedTemplate, markDone]);

  // ── Delete / Duplicate / Open ──
  const handleDelete = useCallback(async (doc: PageDocument) => {
    if (!confirm(`Delete "${doc.name}"?`)) return;
    try {
      const res = await fetch('/api/projects', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: doc.id, type: 'file', userId }) });
      if (res.ok) { toast.success('Moved to trash'); fetchDocuments(); } else toast.error('Failed');
    } catch { toast.error('Failed'); }
    setCtxMenu(null);
  }, [userId, fetchDocuments]);

  const handleDuplicate = useCallback(async (doc: PageDocument) => {
    try {
      const res = await fetch('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create_file', projectId: doc.project_id, userId, parentId: doc.parent_id, name: `${doc.name} (copy)`, fileType: 'page', metadata: { ...(doc.metadata || {}) } }) });
      if (res.ok) { toast.success('Duplicated'); fetchDocuments(); }
    } catch { toast.error('Failed'); }
    setCtxMenu(null);
  }, [userId, fetchDocuments]);

  // ── Fetch full page content from DB ──
  const fetchPageContent = useCallback(async (fileId: string): Promise<Record<string, any>> => {
    try {
      // Use the projects API to get the file with its metadata
      const res = await fetch(`/api/pages/save?fileId=${fileId}`);
      if (res.ok) {
        const data = await res.json();
        return data.file?.metadata || {};
      }
      // Fallback: search in all projects
      for (const doc of documents) {
        if (doc.id === fileId) return doc.metadata || {};
      }
    } catch {}
    return {};
  }, [userId, documents]);

  const handleOpenDoc = useCallback(async (doc: PageDocument) => {
    // ALWAYS fetch the latest content from the server — never trust cached metadata
    const freshMetadata = await fetchPageContent(doc.id);
    setOpenDoc({ ...doc, metadata: freshMetadata });
    trackRecent({ key: `page:${doc.id}`, iconType: 'page', label: doc.name, path: `Notepad > ${doc.project_name || ''} > ${doc.name}`, nav: { viewType: 'pages', viewLabel: doc.name } });
  }, [trackRecent, fetchPageContent]);

  // ── Location picker → set the chosen location ──
  const handleBrowseSelect = useCallback((loc: LocationSelection) => {
    setSelectedLocation(loc);
    setShowLocationPicker(false);
  }, []);

  // ── Close handlers ──
  useEffect(() => { if (!ctxMenu) return; const h = () => setCtxMenu(null); document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, [ctxMenu]);

  // ── Filter & search ──
  const filtered = documents
    .filter(doc => {
      if (searchQuery && !doc.name.toLowerCase().includes(searchQuery.toLowerCase())) return false;
      switch (filterTab) { case 'created-by-me': return doc.user_id === userId; case 'favorites': return doc.pinned; default: return true; }
    })
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());

  // ── Rename the open document (File ▸ Rename) ──
  // Persists to project_files then syncs both the open doc (breadcrumb)
  // and the home grid row. Throws on failure so InlineRename stays open.
  const handleRenameDoc = useCallback(async (next: string) => {
    if (!openDoc) return;
    const res = await fetch('/api/projects', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: openDoc.id, type: 'file', updates: { name: next } }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(typeof body?.error === 'string' ? body.error : `HTTP ${res.status}`);
    }
    setOpenDoc((curr) => (curr ? { ...curr, name: next } : curr));
    setDocuments((prev) => prev.map((d) => (d.id === openDoc.id ? { ...d, name: next } : d)));
  }, [openDoc]);

  // ── Save content via dedicated lightweight endpoint ──
  const handleSaveContent = useCallback(async (content: string) => {
    if (!openDoc) return;
    try {
      await fetch('/api/pages/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileId: openDoc.id,
          content,
        }),
      });
    } catch (err) {
      console.error('[PageTab] Save error:', err);
    }
  }, [openDoc, userId]);

  // ── Navigate to a resource from FolioEditor resource links ──
  const handleNavigateToResource = useCallback((target: {
    type: string; projectId: string; itemId: string; name: string;
    projectName?: string; sourceId?: string; url?: string; metadata?: Record<string, any>;
  }) => {
    // Close the editor first
    setOpenDoc(null);

    const { type, projectId, itemId, name, projectName, sourceId, url, metadata } = target;

    switch (type) {
      case 'project':
        navigateTo({
          type: 'files',
          label: 'Files',
          deepState: { projectId },
        });
        break;

      case 'folder':
        // FilesTab expects parentId to navigate into a folder
        navigateTo({
          type: 'files',
          label: 'Files',
          deepState: {
            projectId,
            parentId: itemId,
          },
        });
        break;

      case 'graph':
        navigateTo({
          type: 'graph',
          label: 'Node',
          deepState: {
            graphId: sourceId || metadata?.node_graph_id || itemId,
            graphName: name,
          },
        });
        break;

      case 'object_type':
        navigateTo({
          type: 'model',
          label: 'Model',
          deepState: {
            objectTypeId: sourceId || metadata?.object_type_id || metadata?.objectTypeId || itemId,
          },
        });
        break;

      case 'object':
        navigateTo({
          type: 'model',
          label: 'Model',
          deepState: {
            objectTypeId: metadata?.object_type_id || metadata?.objectTypeId,
            objectId: sourceId || metadata?.object_id || metadata?.objectId || itemId,
            objectName: name,
          },
        });
        break;

      case 'workflow':
        navigateTo({
          type: 'workflows',
          label: 'Workflow Builder',
          deepState: {
            workflowId: sourceId || itemId,
            workflowName: name,
          },
        });
        break;

      case 'dashboard':
        navigateTo({
          type: 'dashboards',
          label: 'Dashboard',
          deepState: {
            dashboardFileId: itemId,
            dashboardName: name,
            projectId,
          },
        });
        break;

      case 'page':
        navigateTo({
          type: 'pages',
          label: 'Notepad',
          deepState: {
            pageFileId: itemId,
            pageName: name,
            projectId,
            projectName: projectName || '',
          },
        });
        break;

      case 'link':
        if (url) window.open(url, '_blank', 'noopener');
        break;

      case 'dataset':
      case 'file':
      case 'notebook':
        // Navigate to Files tab — auto-open DatasetPreviewView via previewFileId
        navigateTo({
          type: 'files',
          label: 'Files',
          deepState: {
            projectId,
            previewFileId: itemId,
          },
        });
        break;

      default:
        // Fallback: open in Files tab
        navigateTo({
          type: 'files',
          label: 'Files',
          deepState: { projectId },
        });
    }

    trackRecent({
      key: `${type}:${itemId}`,
      iconType: type as any,
      label: name,
      path: `${projectName || 'Files'} > ${name}`,
      nav: { viewType: type === 'link' ? 'files' : type as any, viewLabel: name },
    });
  }, [navigateTo, trackRecent]);

  // ══════════════════════════════════════════════════════════════════
  // OPEN DOCUMENT → FolioEditor
  // ══════════════════════════════════════════════════════════════════
  if (openDoc) {
    return (
      <>
      <FolioEditor
        doc={{
          id: openDoc.id,
          name: openDoc.name,
          project_id: openDoc.project_id,
          project_name: openDoc.project_name,
          parent_id: openDoc.parent_id,
          folder_name: openDoc.folder_name,
          metadata: openDoc.metadata,
          pinned: openDoc.pinned,
        }}
        userId={userId}
        readOnly={!canWrite}
        onBack={() => setOpenDoc(null)}
        onNew={canWrite ? () => { setOpenDoc(null); openSaveModal(); } : undefined}
        onRename={canWrite ? handleRenameDoc : undefined}
        checkRenameAvailable={(n) => checkArtifactNameAvailable(openDoc.id, n)}
        onMove={canWrite ? () => setMoving(true) : undefined}
        trashed={trash.trashed}
        onTrash={canWrite ? () => setConfirmAction('trash') : undefined}
        onRestore={canWrite ? () => setConfirmAction('restore') : undefined}
        onSave={canWrite ? handleSaveContent : undefined}
        onNavigate={handleNavigateToResource}
        onOpenInFiles={openInFiles}
      />
      {moving && (
        <MoveArtifactModal
          userId={userId}
          fileId={openDoc.id}
          name={openDoc.name}
          fileType="page"
          onClose={() => setMoving(false)}
          onMoved={() => { setOpenDoc(null); fetchDocuments(); }}
        />
      )}
      {confirmAction === 'trash' && (
        <ConfirmDialog
          icon="warning-sign"
          iconColor="#d9822b"
          title={<>Move <strong>{openDoc.name}</strong> to trash?</>}
          body="You will be able to restore it later from this menu."
          confirmLabel="Move to trash"
          onConfirm={async () => { await trash.trash(); setConfirmAction(null); }}
          onClose={() => setConfirmAction(null)}
        />
      )}
      {confirmAction === 'restore' && (
        <ConfirmDialog
          title={<>Do you want to restore <strong>{openDoc.name}</strong> from the trash?</>}
          confirmLabel="Restore"
          onConfirm={async () => { await trash.restore(); setConfirmAction(null); }}
          onClose={() => setConfirmAction(null)}
        />
      )}
      </>
    );
  }

  // ══════════════════════════════════════════════════════════════════
  // HOME VIEW
  // ══════════════════════════════════════════════════════════════════
  return (
    <div className={styles.container}>
      {/* ── Top bar ── */}
      <AppTopBar
        icon="page-layout"
        iconColor="#2d72d2"
        shadedIcon
        title="Notepad"
        right={
          <>
            <div className={styles.topBarSearch}>
              <svg className={styles.topBarSearchIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
              <input className={styles.topBarSearchInput} placeholder="Search documents" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            </div>
            <div className={styles.topBarActions}>
              {canWrite && <button className={styles.newDocBtn} onClick={() => openSaveModal()}>+ New document</button>}
              {roleLoaded && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 28, padding: '0 8px', borderRadius: 6, background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border-subtle)', fontSize: 11, fontWeight: 500, color: 'var(--ws-text-tertiary)' }}>
                  {role === 'owner' ? 'Owner' : role === 'admin' ? 'Admin' : role === 'editor' ? 'Editor' : 'Viewer'}
                </div>
              )}
              <button className={styles.helpBtn} title="Help">?</button>
            </div>
          </>
        }
      />

      {/* ── Hero cards ── */}
      {canWrite && (
      <div className={styles.heroSection}>
        <div className={styles.heroCards}>
          <div className={styles.heroCard} onClick={() => openSaveModal()}>
            <div className={styles.heroCardIcon} style={{ background: 'rgba(45,114,210,0.1)' }}><PageDocIcon size={18} style={{ color: '#2d72d2' }} /></div>
            <span className={styles.heroCardTitle}>Document</span>
            <span className={styles.heroCardDesc}>Create a rich-text document that integrates and embeds content from other applications.</span>
          </div>
          <div className={styles.heroCard} onClick={() => openSaveModal(EXAMPLE_TEMPLATES[0])}>
            <div className={styles.heroCardIcon} style={{ background: 'rgba(13,128,80,0.1)' }}><svg width={18} height={18} viewBox="0 0 18 18" fill="none" stroke="#0d8050" strokeWidth="1.5"><rect x="3" y="2" width="12" height="14" rx="1.5" /><path d="M6 5.5h6M6 8h6M6 10.5h4" /></svg></div>
            <span className={styles.heroCardTitle}>Document template</span>
            <span className={styles.heroCardDesc}>Create a blueprint to automatically populate a document with data tailored to the specific use case.</span>
          </div>
          <div className={styles.heroCard} onClick={() => openSaveModal(EXAMPLE_TEMPLATES[1])}>
            <div className={styles.heroCardIcon} style={{ background: 'rgba(45,114,210,0.1)' }}><svg width={18} height={18} viewBox="0 0 18 18" fill="none" stroke="#2d72d2" strokeWidth="1.5"><circle cx="9" cy="9" r="7" /><path d="M9 5v4l3 2" /></svg></div>
            <span className={styles.heroCardTitle}>From template</span>
            <span className={styles.heroCardDesc}>Generate a new document on demand based on given selected objects.</span>
          </div>
        </div>
      </div>
      )}

      {/* ── Filter tabs ── */}
      <div className={styles.filterBar}>
        <span className={styles.filterLabel}>View</span>
        {(['recents', 'created-by-me', 'favorites', 'all'] as FilterTab[]).map(tab => (
          <button key={tab} className={`${styles.filterBtn} ${filterTab === tab ? styles.filterBtnActive : ''}`} onClick={() => setFilterTab(tab)}>
            {tab === 'recents' ? 'Recents' : tab === 'created-by-me' ? 'Created by me' : tab === 'favorites' ? 'Favorites' : 'All'}
          </button>
        ))}
      </div>

      {/* ── Documents table ── */}
      <div className={styles.docsSection}>
        <div className={styles.docsTable}>
          <div className={styles.docsHead}>
            <span className={styles.docsHeadCell}>Resource</span>
            <span className={styles.docsHeadCell}>Type</span>
            <span className={styles.docsHeadCell}>Author</span>
            <span className={styles.docsHeadCell}>Last modified</span>
          </div>
          {isLoading ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 48, gap: 10, color: 'var(--ws-text-secondary)' }}><div className={styles.spinner} /> Loading…</div>
          ) : filtered.length === 0 ? (
            <div className={styles.docsEmpty}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '20px 0' }}>
                <div style={{ width: 56, height: 56, borderRadius: 14, background: 'rgba(45,114,210,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><PageDocIcon size={28} style={{ color: 'var(--ws-text-quaternary)' }} /></div>
                {filterTab === 'favorites' ? (<><span style={{ fontSize: 15, fontWeight: 600 }}>No favorited documents</span><span style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>Star a document to add it to your favorites.</span></>) : searchQuery ? (<><span style={{ fontSize: 15, fontWeight: 600 }}>No results found</span><span style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>Try a different search term.</span></>) : (<><span style={{ fontSize: 15, fontWeight: 600 }}>No documents yet</span><span style={{ fontSize: 13, color: 'var(--ws-text-tertiary)', maxWidth: 360, textAlign: 'center', lineHeight: 1.5 }}>Create your first document to start writing reports and collaborating.</span>{canWrite && <button className={styles.newDocBtn} style={{ marginTop: 4 }} onClick={() => openSaveModal()}>+ New document</button>}</>)}
              </div>
            </div>
          ) : filtered.map(doc => (
            <div key={doc.id} className={styles.docsRow} onClick={() => handleOpenDoc(doc)} onContextMenu={e => { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, doc }); }}>
              <div className={styles.docsName}>
                <PageDocIcon size={18} style={{ color: '#2d72d2' }} />
                <div className={styles.docsNameInfo}>
                  <span className={styles.docsNameTitle}>{doc.name}</span>
                  {doc.folder_path && <span className={styles.docsNamePath}>{doc.folder_path}</span>}
                </div>
              </div>
              <span><span className={styles.docsTypeBadge}>Document</span></span>
              <span className={styles.docsCell}>{doc.author_name || 'You'}</span>
              <span className={styles.docsCell}>{new Date(doc.updated_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
            </div>
          ))}
        </div>
      </div>

      {/* ── Reference examples ── */}
      {canWrite && (
      <div className={styles.examplesSection}>
        <h2 className={styles.examplesTitle}>Explore reference examples</h2>
        <p className={styles.examplesSubtitle}>Get started using example Page documents and templates from Marketplace</p>
        <div className={styles.examplesGrid}>
          {EXAMPLE_TEMPLATES.map(tpl => (
            <div key={tpl.id} className={styles.exampleCard} onClick={() => openSaveModal({ id: tpl.id, content: tpl.content })}>
              <div className={styles.exampleCardPreview}><svg className={styles.exampleCardPreviewIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2"><rect x="8" y="6" width="32" height="36" rx="3" /><path d="M14 14h20M14 20h20M14 26h14M14 32h8" /></svg></div>
              <div className={styles.exampleCardBody}><div className={styles.exampleCardTitle}>{tpl.title}</div><div className={styles.exampleCardDesc}>{tpl.desc}</div></div>
            </div>
          ))}
        </div>
      </div>
      )}

      {/* ── Context menu ── */}
      {ctxMenu && (
        <div className={styles.ctxMenu} style={{ left: ctxMenu.x, top: ctxMenu.y }}>
          <button className={styles.ctxMenuItem} onClick={() => { handleOpenDoc(ctxMenu.doc); setCtxMenu(null); }}><svg className={styles.ctxMenuIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 14l3-1L13.5 4.5a1.4 1.4 0 00-2-2L3 11l-1 3z" /></svg>Open</button>
          {canWrite && (
            <>
              <button className={styles.ctxMenuItem} onClick={() => handleDuplicate(ctxMenu.doc)}><svg className={styles.ctxMenuIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="5" y="5" width="9" height="9" rx="1.5" /><path d="M5 11H3.5A1.5 1.5 0 012 9.5v-7A1.5 1.5 0 013.5 1h7A1.5 1.5 0 0112 2.5V5" /></svg>Duplicate</button>
              <div className={styles.ctxMenuDivider} />
              <button className={`${styles.ctxMenuItem} ${styles.ctxMenuItemDanger}`} onClick={() => handleDelete(ctxMenu.doc)}><svg className={styles.ctxMenuIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 4h12M5 4V2.5A.5.5 0 015.5 2h5a.5.5 0 01.5.5V4M6.5 7v4M9.5 7v4" /><path d="M3.5 4l.5 9.5a1 1 0 001 .5h6a1 1 0 001-.5L12.5 4" /></svg>Move to trash</button>
            </>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════
          SAVE MODAL
         ══════════════════════════════════════════════════════════════ */}
      {showSaveModal && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) { markDone(); setShowSaveModal(false); } }}>
          <div className={styles.modal}>
            <div className={styles.modalHeader}>
              <h3 className={styles.modalTitle}>Save</h3>
              <button className={styles.modalCloseBtn} onClick={() => { markDone(); setShowSaveModal(false); }}>✕</button>
            </div>
            <div className={styles.modalBody}>
              {/* File name */}
              <div className={styles.modalField}>
                <label className={styles.modalLabel}>File name</label>
                <div className={styles.saveNameRow}>
                  <PageDocIcon size={16} style={{ color: '#2d72d2', flexShrink: 0 }} />
                  <input className={styles.saveNameInput} value={newDocName} onChange={e => setNewDocName(e.target.value)} autoFocus onKeyDown={e => { if (e.key === 'Enter' && newDocName.trim() && selectedLocation && !isCreating) handleCreate(); }} />
                  {newDocName.trim() && <svg width={18} height={18} viewBox="0 0 18 18" fill="none" style={{ flexShrink: 0 }}><circle cx="9" cy="9" r="8" fill="#238551" /><path d="M5.5 9.5l2 2 5-5" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                </div>
              </div>

              {/* Location */}
              <div className={styles.modalField}>
                <label className={styles.modalLabel}>Location</label>
                <div className={styles.saveLocationRow}>
                  {/* Selector — opens the project/folder browser */}
                  <div className={styles.saveLocationSelector} onClick={() => setShowLocationPicker(true)}>
                    {selectedLocation ? (
                      <>{selectedLocation.folderId ? <FolderIcon16 /> : <ProjectIcon16 />}<span className={styles.saveLocationText}>{selectedLocation.folderPath}</span></>
                    ) : (
                      <span className={styles.saveLocationPlaceholder}>Select a location…</span>
                    )}
                    <svg width={12} height={12} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ marginLeft: 'auto', flexShrink: 0 }}><path d="M3 4.5l3 3 3-3" /></svg>
                  </div>
                  {/* Browse button */}
                  <button className={styles.saveBrowseBtn} onClick={() => setShowLocationPicker(true)}>
                    Browse <svg width={10} height={10} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 4.5l3 3 3-3" /></svg>
                  </button>
                </div>
                {selectedLocation && (
                  <span style={{ marginTop: 4, fontSize: 11, color: 'var(--ws-text-tertiary)' }}>
                    Will be created in {selectedLocation.folderId
                      ? (selectedLocation.folderPath.split('/').filter(Boolean).pop() || 'folder')
                      : (selectedLocation.projectName || 'project root')}
                  </span>
                )}
              </div>
            </div>

            <div className={styles.modalFooter}>
              <button className={styles.modalCancelBtn} onClick={() => { markDone(); setShowSaveModal(false); }}>Cancel</button>
              <button className={styles.modalCreateBtn} onClick={handleCreate} disabled={!newDocName.trim() || !selectedLocation || isCreating}>{isCreating ? <ButtonSpinner /> : 'Save'}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Browse: full LocationPicker (portal, z above modal) ── */}
      {showLocationPicker && typeof document !== 'undefined' && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 400 }}>
          <ProjectLocationPicker userId={userId} title="Select location" onSelect={handleBrowseSelect} onClose={() => setShowLocationPicker(false)} />
        </div>,
        document.body
      )}
    </div>
  );
}
