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

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import { useOrganization } from '@clerk/nextjs';
import { useWorkspace } from '../../WorkspaceShell';
import { prepareIntegrationsDeepLink } from '@/components/workspace/tabs/IntegrationsTab';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import { FileTypeIcon } from './FileTypeIcon';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import styles from './projects.module.css';
import NewDropdown from './NewDropdown';
import FileContextMenu, { fileMenuItems } from './FileContextMenu';
import type { ContextAction, ContextMenuFile } from './FileContextMenu';
import type { NewItemAction } from './NewDropdown';
import RemoveSourceConfirmModal from '@/components/sources/RemoveSourceConfirmModal';
import ConfirmDialog from '@/components/workspace/shared/ConfirmDialog';
import MoveArtifactModal from '@/components/workspace/shared/MoveArtifactModal';
import ShareResourceModal from '@/components/workspace/shared/ShareResourceModal';
import ArtifactAccessPanel from '@/components/workspace/shared/ArtifactAccessPanel';
import ArtifactActivityPanel from '@/components/workspace/shared/ArtifactActivityPanel';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import NewWebLinkModal from './NewWebLinkModal';
import UploadFilesModal from './UploadFilesModal';
import CreateMediaSetModal, { type MediaSetCreatePayload } from './CreateMediaSetModal';
import { openProjectFile } from './openProjectFile';
import { useWorkspaceSlugOptional } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import { buildArtifactRid } from '@/lib/projects/artifactRid';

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

type SidebarSection = 'cover' | 'files' | 'favorites' | 'autosaved' | 'trash';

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

// Sidebar section icons — pure IconColorPicker (Blueprint) glyphs.
const SIDEBAR_BP: Record<string, string> = {
  cover: 'book',
  files: 'folder-close',
  favorites: 'star',
  auto: 'history',
  trash: 'trash',
};
function SidebarIcon({ type }: { type: string }) {
  const bp = SIDEBAR_BP[type];
  if (!bp) return null;
  return <span className={styles.pdSidebarIcon}>{renderIconByName(bp, 16, 'currentColor')}</span>;
}

/** Determine if a file type is clickable (navigable) */
/** Check if a file extension is a parseable data file */
function isDataFile(name: string): boolean {
  const ext = (name || '').split('.').pop()?.toLowerCase() || '';
  return ['csv', 'tsv', 'xlsx', 'xls', 'xlsm', 'txt'].includes(ext);
}

// ============================================================================
// FILE OVERVIEW PANE — the selected item's Overview, distributed like the
// Share modal: header · Description · Documentation · point of contact ·
// Metadata. Description + Documentation persist inline to project_files.metadata;
// point-of-contact editing reuses the Share modal's picker (onOpenShare).
// ============================================================================

const pdEditGhost: React.CSSProperties = { padding: '4px 12px', borderRadius: 3, border: '1px solid var(--ws-border)', background: 'var(--ws-bg-elevated)', color: 'var(--ws-text-secondary)', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' };
const pdEditPrimary: React.CSSProperties = { padding: '4px 12px', borderRadius: 3, border: 'none', background: '#2d72d2', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' };
const pdPocChip: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px', borderRadius: 12, background: 'rgba(45,114,210,.1)', color: '#2d72d2', fontSize: 12, fontWeight: 500 };
const pdMuted: React.CSSProperties = { color: 'var(--ws-text-quaternary)', fontStyle: 'italic' };

function FileOverviewPane({
  file, project, folderPath, userId, onMetaSaved,
}: {
  file: ProjectFile;
  project: Project;
  folderPath: string;
  userId: string;
  onMetaSaved: (fileId: string, patch: Record<string, any>) => void;
}) {
  const { organization } = useOrganization();
  const meta = file.metadata ?? {};
  const description: string = typeof meta.description === 'string' ? meta.description : '';
  const documentation: string = typeof meta.documentation === 'string' ? meta.documentation : '';
  const contacts: Array<{ type: string; id: string; name: string }> = Array.isArray(meta.point_of_contact) ? meta.point_of_contact : [];
  const rid = buildArtifactRid(file.type, file.id);
  const location = `${folderPath}/${file.name}`;

  const [descEditing, setDescEditing] = useState(false);
  const [descDraft, setDescDraft] = useState('');
  const [docEditing, setDocEditing] = useState(false);
  const [docDraft, setDocDraft] = useState('');
  const [saving, setSaving] = useState(false);

  // Point-of-contact inline picker — a "Select a user or group…" dropdown
  // (NOT the Share modal). Members + workspace groups load lazily on open.
  const [pocPicking, setPocPicking] = useState(false);
  const [pocValue, setPocValue] = useState('');
  const [principals, setPrincipals] = useState<{ users: Array<{ id: string; name: string }>; groups: Array<{ id: string; name: string }> }>({ users: [], groups: [] });
  const [principalsLoaded, setPrincipalsLoaded] = useState(false);
  useEffect(() => {
    if (!pocPicking || principalsLoaded) return;
    setPrincipalsLoaded(true);
    if (organization) {
      organization.getMemberships({ pageSize: 100 } as any)
        .then((res: any) => {
          const users = (res?.data ?? []).map((m: any) => {
            const pud = m.publicUserData ?? {};
            const name = [pud.firstName, pud.lastName].filter(Boolean).join(' ').trim() || pud.identifier || 'Member';
            return { id: pud.userId ?? m.id, name };
          }).sort((a: any, b: any) => a.name.localeCompare(b.name));
          setPrincipals((p) => ({ ...p, users }));
        })
        .catch(() => { /* dropdown stays empty; non-fatal */ });
    }
    fetch('/api/organization/groups', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setPrincipals((p) => ({ ...p, groups: (d.groups ?? []).map((g: any) => ({ id: g.id, name: g.name })) })); })
      .catch(() => { /* groups stay empty; non-fatal */ });
  }, [pocPicking, principalsLoaded, organization]);

  const saveMeta = async (patch: Record<string, any>): Promise<boolean> => {
    setSaving(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id: file.id, type: 'file', updates: { metadata: { ...meta, ...patch } } }),
      });
      if (!res.ok) throw new Error();
      onMetaSaved(file.id, patch);
      return true;
    } catch { toast.error('Failed to save'); return false; }
    finally { setSaving(false); }
  };
  const copy = (text: string, label: string) => { navigator.clipboard?.writeText(text); toast.success(`${label} copied`); };
  const editorTextarea: React.CSSProperties = { width: '100%', height: 'auto', margin: 0, minHeight: 64, padding: '6px 8px', resize: 'vertical' };

  const savePoc = async () => {
    if (!pocValue) return;
    const sep = pocValue.indexOf(':');
    const kind = pocValue.slice(0, sep) as 'user' | 'group';
    const id = pocValue.slice(sep + 1);
    const name = kind === 'user'
      ? (principals.users.find((u) => u.id === id)?.name ?? 'User')
      : (principals.groups.find((g) => g.id === id)?.name ?? 'Group');
    if (contacts.some((c) => c.type === kind && c.id === id)) { setPocPicking(false); return; }
    if (await saveMeta({ point_of_contact: [...contacts, { type: kind, id, name }] })) { setPocPicking(false); setPocValue(''); }
  };
  const removeContact = async (c: { type: string; id: string }) => {
    await saveMeta({ point_of_contact: contacts.filter((x) => !(x.type === c.type && x.id === c.id)) });
  };
  const pocSelect: React.CSSProperties = { width: '100%', height: 30, padding: '0 8px', borderRadius: 3, border: '1px solid var(--ws-border)', background: 'var(--ws-bg-elevated)', color: 'var(--ws-text)', fontSize: 13, fontFamily: 'inherit', cursor: 'pointer' };
  const pocChipX: React.CSSProperties = { marginLeft: 2, border: 'none', background: 'transparent', color: '#2d72d2', cursor: 'pointer', fontSize: 13, lineHeight: 1, padding: 0 };

  return (
    <>
      {/* Item header */}
      <div className={styles.pdOverviewName}>
        <span style={{ display: 'inline-flex', flexShrink: 0 }}><FileTypeIcon type={file.type} metadata={file.metadata} size={18} /></span>
        <span className={styles.pdOverviewNameText} title={file.name}>{file.name}</span>
      </div>

      {/* Description */}
      <div className={styles.pdOverviewSection}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className={styles.pdOverviewSectionTitle}>Description</span>
          {!descEditing && (
            <span className={styles.pdOverviewSectionAction} onClick={() => { setDescDraft(description); setDescEditing(true); }}>{description ? 'Edit' : 'Add ›'}</span>
          )}
        </div>
        {descEditing ? (
          <div style={{ marginTop: 6 }}>
            <textarea autoFocus className={styles.pdInlineInput} style={editorTextarea} value={descDraft} onChange={(e) => setDescDraft(e.target.value)} placeholder="Enter description…" />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 6 }}>
              <button style={pdEditGhost} onClick={() => setDescEditing(false)} disabled={saving}>Cancel</button>
              <button style={pdEditPrimary} onClick={async () => { if (await saveMeta({ description: descDraft.trim() })) setDescEditing(false); }} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        ) : (
          <div className={styles.pdOverviewSectionValue} style={description ? undefined : pdMuted}>{description || 'Enter description…'}</div>
        )}
      </div>

      {/* Documentation */}
      <div className={styles.pdOverviewSection}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className={styles.pdOverviewSectionTitle}>Documentation</span>
          {!docEditing && (
            <span className={styles.pdOverviewSectionAction} onClick={() => { setDocDraft(documentation); setDocEditing(true); }}>{documentation ? 'Edit ›' : 'Add ›'}</span>
          )}
        </div>
        {docEditing ? (
          <div style={{ marginTop: 6 }}>
            <textarea autoFocus className={styles.pdInlineInput} style={{ ...editorTextarea, minHeight: 84 }} value={docDraft} onChange={(e) => setDocDraft(e.target.value)} placeholder="Add documentation…" />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 6 }}>
              <button style={pdEditGhost} onClick={() => setDocEditing(false)} disabled={saving}>Cancel</button>
              <button style={pdEditPrimary} onClick={async () => { if (await saveMeta({ documentation: docDraft })) setDocEditing(false); }} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        ) : (
          <div className={styles.pdOverviewSectionValue} style={documentation ? undefined : { color: 'var(--ws-text-quaternary)' }}>{documentation ? (documentation.length > 120 ? documentation.slice(0, 120) + '…' : documentation) : 'No documentation'}</div>
        )}
      </div>

      {/* Project point of contact */}
      <div className={styles.pdOverviewSection}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
          <span className={styles.pdOverviewSectionTitle}>Project point of contact</span>
          {!pocPicking && (
            <span className={styles.pdOverviewSectionAction} style={{ flexShrink: 0 }} onClick={() => { setPocValue(''); setPocPicking(true); }}>+ Add</span>
          )}
        </div>
        {contacts.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {contacts.map((c) => (
              <span key={`${c.type}-${c.id}`} style={pdPocChip}>
                {c.name}
                <button style={pocChipX} title="Remove" onClick={() => removeContact(c)} disabled={saving}>×</button>
              </span>
            ))}
          </div>
        )}
        {pocPicking ? (
          <div style={{ marginTop: 8 }}>
            <select autoFocus value={pocValue} onChange={(e) => setPocValue(e.target.value)} style={pocSelect}>
              <option value="">Select a user or group…</option>
              {principals.users.length > 0 && (
                <optgroup label="Users">
                  {principals.users.map((u) => <option key={`u-${u.id}`} value={`user:${u.id}`}>{u.name}</option>)}
                </optgroup>
              )}
              {principals.groups.length > 0 && (
                <optgroup label="Groups">
                  {principals.groups.map((g) => <option key={`g-${g.id}`} value={`group:${g.id}`}>{g.name}</option>)}
                </optgroup>
              )}
            </select>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 8 }}>
              <button style={pdEditGhost} onClick={() => { setPocPicking(false); setPocValue(''); }} disabled={saving}>Cancel</button>
              <button style={pdEditPrimary} onClick={savePoc} disabled={saving || !pocValue}>{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        ) : contacts.length === 0 ? (
          <div className={styles.pdOverviewSectionValue} style={{ color: 'var(--ws-text-tertiary)' }}>
            Add a user or group to act as the point of contact for issues or questions regarding this file.
          </div>
        ) : null}
      </div>

      {/* Metadata — only intrinsic, global properties of the artifact. Foundry
          panel decorations (tags / portfolio / status / collections / views)
          are deliberately excluded. */}
      <div className={styles.pdOverviewMeta}>
        <div className={styles.pdOverviewMetaTitle}>Metadata</div>
        <div className={styles.pdOverviewMetaRow}><span className={styles.pdOverviewMetaLabel}>RID</span><span className={styles.pdOverviewMetaValue}>{rid}<button className={styles.pdOverviewMetaCopy} onClick={() => copy(rid, 'RID')}>Copy</button></span></div>
        <div className={styles.pdOverviewMetaRow}><span className={styles.pdOverviewMetaLabel}>Location</span><span className={styles.pdOverviewMetaValue}>{location}<button className={styles.pdOverviewMetaCopy} onClick={() => copy(location, 'Location')}>Copy</button></span></div>
        <div className={styles.pdOverviewMetaRow}><span className={styles.pdOverviewMetaLabel}>Space</span><span className={styles.pdOverviewMetaValue} style={{ fontFamily: 'inherit' }}>{project.space || 'Default'}</span></div>
        <div className={styles.pdOverviewMetaRow}><span className={styles.pdOverviewMetaLabel}>Created</span><span className={styles.pdOverviewMetaValue} style={{ fontFamily: 'inherit' }}>{formatDate(file.created_at)}</span></div>
        <div className={styles.pdOverviewMetaRow}><span className={styles.pdOverviewMetaLabel}>Last modified</span><span className={styles.pdOverviewMetaValue} style={{ fontFamily: 'inherit' }}>{formatDate(file.updated_at)}</span></div>
      </div>
    </>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ProjectDetailView({
  project, userId, initialFolderId, onBack, onRefresh,
}: ProjectDetailViewProps) {
  const ws = useWorkspace();
  const { trackRecent } = ws;
  const slug = useWorkspaceSlugOptional();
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

  // Cover page (free-text doc stored in project_cover_pages, 1:1 with the project).
  const { organization } = useOrganization();
  const orgName = organization?.name || 'your organization';
  const [coverContent, setCoverContent] = useState<string>('');
  const [coverUpdatedAt, setCoverUpdatedAt] = useState<string | null>(null);
  const [coverLoaded, setCoverLoaded] = useState(false);
  const [coverEditing, setCoverEditing] = useState(false);
  const [coverDraft, setCoverDraft] = useState('');
  const [coverSaving, setCoverSaving] = useState(false);

  // "New web link" modal (replaces the old browser prompt flow).
  const [webLinkOpen, setWebLinkOpen] = useState(false);
  // "Upload files" modal (drag-and-drop zone) — replaces the bare file picker.
  const [uploadOpen, setUploadOpen] = useState(false);
  // "Create media set" wizard — opened from +New › Media set.
  const [mediaSetWizardOpen, setMediaSetWizardOpen] = useState(false);

  // Inline creation state (replaces browser prompt)
  // `ext` (e.g. 'sql', 'py') + `label` are set for code-file entries (SQL /
  // Python file) so the inline create appends the extension and labels right.
  const [inlineCreate, setInlineCreate] = useState<{ type: string; ext?: string; label?: string } | null>(null);
  const [inlineName, setInlineName] = useState('');
  const [inlineError, setInlineError] = useState('');
  const [isInlineCreating, setIsInlineCreating] = useState(false);
  const inlineInputRef = useRef<HTMLInputElement>(null);

  // Context menu state
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; file: ContextMenuFile } | null>(null);
  // Targets for the Move / Share modals opened from the context menu.
  const [moveTarget, setMoveTarget] = useState<ContextMenuFile | null>(null);
  const [shareTarget, setShareTarget] = useState<ContextMenuFile | null>(null);
  // When the Share modal is opened from the Overview ▸ Access "Manage ›" link,
  // jump straight to its Access tab. Bumping the refresh key on close re-reads
  // the per-artifact grants + activity feed in the Overview Access/Activity panes.
  const [shareInitialTab, setShareInitialTab] = useState<'overview' | 'access' | undefined>(undefined);
  const [detailRefreshKey, setDetailRefreshKey] = useState(0);
  // Row selection — the name is the open affordance; clicking the rest of the
  // row just selects it (blue highlight).
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  // Overview sidebar nav rail — which pane is showing (Foundry-style).
  const [detailTab, setDetailTab] = useState<'overview' | 'access' | 'activity'>('overview');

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
  // Drop the row selection when navigating into / out of a folder — the
  // selected file no longer belongs to the visible list.
  useEffect(() => { setSelectedFileId(null); }, [currentParentId]);

  // Click-outside → deselect. A click that doesn't land on a file row, the
  // selection action bar, the Overview pane, or an open modal clears the
  // blue selection.
  useEffect(() => {
    if (!selectedFileId) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('[data-keep-selection]') || t.closest('[role="dialog"]'))) return;
      setSelectedFileId(null);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [selectedFileId]);

  // The selected item (drives the Overview sidebar's item pane) + the folder
  // path that prefixes its Location field.
  const selectedFile = useMemo(
    () => (selectedFileId ? files.find((f) => f.id === selectedFileId) ?? null : null),
    [files, selectedFileId],
  );
  const folderPath = `/${[project.space || 'Default', project.name, ...folderStack.map((f) => f.name)].join('/')}`;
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
      case 'favorites': fetchPinned(); break;
    }
  }, [sidebarSection, fetchSection, fetchPinned]);

  // ── Create file/folder — triggers inline row ──
  const handleNewAction = useCallback(async (action: NewItemAction) => {
    if (action.type === 'upload') { setShowNewDropdown(false); setUploadOpen(true); return; }
    if (action.type === 'media_set') { setShowNewDropdown(false); setMediaSetWizardOpen(true); return; }

    // Data source isn't folder-scoped (a connection doesn't live in a project
    // folder) — open the Data Gateway app straight on its new-source selector.
    if (action.type === 'source') {
      setShowNewDropdown(false);
      prepareIntegrationsDeepLink({ activeView: 'new-source' });
      ws.navigateTo({ type: 'integrations', label: 'Data Gateway' } as any);
      return;
    }

    // App-level artifacts aren't bare project_files rows — creating one opens
    // that application and auto-pops its create modal, seeded with the project
    // + folder where +New was clicked (uniform `create` deepState contract).
    const APP_CREATE: Record<string, { type: string; label: string; create: string }> = {
      notebook:         { type: 'jupyter',    label: 'Jupyter',          create: 'notebook' },
      page:             { type: 'pages',      label: 'Notepad',          create: 'page' },
      dataset:          { type: 'datasets',   label: 'Dataset',          create: 'dataset' },
      pipeline:         { type: 'pipelines',  label: 'Data Pipeline', create: 'pipeline' },
      lineage:          { type: 'graph',      label: 'Lineage',          create: 'lineage' },
      graph:            { type: 'twin',       label: 'Graph Designer',   create: 'graph' },
      map:              { type: 'map',        label: 'Map',              create: 'map' },
      dashboard:        { type: 'dashboards', label: 'Dashboard',        create: 'dashboard' },
      object_type:      { type: 'model',      label: 'Ontology Manager', create: 'object_type' },
      link_type:        { type: 'model',      label: 'Ontology Manager', create: 'link_type' },
      action_type:      { type: 'model',      label: 'Ontology Manager', create: 'action_type' },
      shared_property:  { type: 'model',      label: 'Ontology Manager', create: 'shared_property' },
      trained_model:    { type: 'studio',     label: 'Training Studio',  create: 'trained_model' },
      fine_tuned_model: { type: 'studio',     label: 'Training Studio',  create: 'fine_tuned_model' },
    };
    const nav = APP_CREATE[action.type];
    if (nav) {
      setShowNewDropdown(false);
      ws.navigateTo({
        type: nav.type,
        label: nav.label,
        deepState: {
          create: nav.create,
          locationProjectId: project.id,
          locationFolderId: currentParentId,
          locationFolderName: folderStack.length ? folderStack[folderStack.length - 1].name : null,
        },
      } as any);
      return;
    }

    if (action.type === 'link') {
      setShowNewDropdown(false);
      setWebLinkOpen(true);
      return;
    }

    // SQL / Python files are first-class `sql` / `python` artifact types — reuse
    // the inline-name flow, appending the extension on confirm.
    if (action.type === 'sql' || action.type === 'python') {
      const ext = action.type === 'sql' ? 'sql' : 'py';
      const label = action.type === 'sql' ? 'SQL file' : 'Python file';
      setInlineCreate({ type: action.type, ext, label });
      setInlineName('');
      setInlineError('');
      setShowNewDropdown(false);
      setTimeout(() => inlineInputRef.current?.focus(), 50);
      return;
    }

    setInlineCreate({ type: action.type });
    setInlineName(action.type === 'folder' ? '' : '');
    setInlineError('');
    setShowNewDropdown(false);
    setTimeout(() => inlineInputRef.current?.focus(), 50);
  }, [userId, project.id, currentParentId, fetchFiles, ws, folderStack]);

  // ── Create a web link (from the New web link modal) ──
  const handleCreateWebLink = useCallback(async (name: string, url: string) => {
    try {
      await fetch('/api/projects', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, projectId: project.id, parentId: currentParentId, name, fileType: 'link', url }),
      });
      toast.success('Link created');
      setWebLinkOpen(false);
      fetchFiles(currentParentId);
    } catch { toast.error('Failed to create link'); }
  }, [userId, project.id, currentParentId, fetchFiles]);

  // ── Confirm inline creation ──
  const handleInlineConfirm = useCallback(async () => {
    if (!inlineCreate || !inlineName.trim() || isInlineCreating) return;

    // Code-file entries carry an extension (sql/py) — append it unless the
    // user already typed it.
    const rawName = inlineName.trim();
    const ext = inlineCreate.ext;
    const finalName = ext && !rawName.toLowerCase().endsWith(`.${ext}`) ? `${rawName}.${ext}` : rawName;

    const duplicate = files.some(f => f.name.toLowerCase() === finalName.toLowerCase());
    if (duplicate) {
      setInlineError(`A file or folder named "${finalName}" already exists. Please enter a unique name.`);
      return;
    }

    setIsInlineCreating(true);
    try {
      const resp = await fetch('/api/projects', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId, projectId: project.id, parentId: currentParentId,
          name: finalName, fileType: inlineCreate.type,
        }),
      });
      if (!resp.ok) throw new Error('Failed');
      const data = await resp.json();
      toast.success(`${inlineCreate.label ?? (inlineCreate.type.charAt(0).toUpperCase() + inlineCreate.type.slice(1))} created`);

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

      // SQL / Python files → land straight in the code editor detail view.
      if ((inlineCreate.type === 'sql' || inlineCreate.type === 'python') && data.file?.id) {
        openProjectFile(data.file, { navigateTo: (v) => ws.navigateTo(v as any) });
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
    // Right-clicking also selects the row (blue highlight), like a left click
    // outside the name.
    setSelectedFileId(file.id);
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      file: { id: file.id, name: file.name, type: file.type, pinned: file.pinned },
    });
  }, []);

  // ── Rename confirm ──
  const handleRenameConfirm = useCallback(async () => {
    if (!renamingFileId || !renameValue.trim()) return;
    const id = renamingFileId;
    const next = renameValue.trim();

    // Unchanged name → just close. No request, no toast.
    const cur = files.find(f => f.id === id);
    if (cur && next === cur.name) {
      setRenamingFileId(null);
      setRenameValue('');
      return;
    }

    const duplicate = files.some(f => f.id !== id && f.name.toLowerCase() === next.toLowerCase());
    if (duplicate) {
      toast.error(`"${next}" already exists`);
      return;
    }

    try {
      await fetch('/api/projects', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id, type: 'file', updates: { name: next } }),
      });
      setRenamingFileId(null);
      setRenameValue('');
      // Optimistic: reflect the new name in the local table without a flash.
      setFiles(prev => prev.map(f => (f.id === id ? { ...f, name: next } : f)));
      fetchFiles(currentParentId);
      // Propagate the rename across the app — breadcrumbs, recents and the
      // open artifact's top bar listen for this and update immediately.
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('node:artifact-renamed', { detail: { fileId: id, name: next } }));
      }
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
  // The per-type deep-link dispatch lives in the shared openProjectFile
  // module (reused by "Shared with you"). Only the raw-CSV `file` case is
  // browser-specific (it must parse into a dataset first), so it stays here.
  const handleOpenFile = useCallback(async (file: ProjectFile) => {
    const result = openProjectFile(file, {
      navigateTo: (v) => ws.navigateTo(v as any),
      trackRecent,
      pathLabel: filePath,
      projectName: project.name,
      onError: (m) => toast.error(m),
    });
    if (result !== 'needs-parse') return;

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
        // Land on the integral DataAssetView (kind 'dataset', resolved by
        // file_id) — the same destination an existing dataset opens to, so a
        // freshly-parsed CSV and a clicked dataset share one detail view.
        const ds = { kind: 'dataset', mediaSetFileId: file.id, mediaSetName: file.name, projectId: project.id };
        ws.navigateTo({ type: 'media-set', label: file.name, deepState: ds });
        trackRecent({
          key: `${file.type}:${file.id}`,
          iconType: 'dataset',
          label: file.name,
          path: filePath(file.name),
          nav: { viewType: 'media-set', viewLabel: file.name, deepState: ds },
        });
      } catch (err) {
        toast.error('Failed to parse file');
      } finally {
        setParsingFileId(null);
      }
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
        navigator.clipboard?.writeText(buildArtifactRid(file.type, file.id));
        toast.success('RID copied');
        break;
      case 'copyLink': {
        // A shareable browser link that deep-links straight to this item: the
        // workspace shell reads ?open=<fileId> on load and opens it.
        const path = slug
          ? `${buildWorkspacePath(slug, '/dashboard')}?open=${encodeURIComponent(file.id)}`
          : `/dashboard?open=${encodeURIComponent(file.id)}`;
        navigator.clipboard?.writeText(`${window.location.origin}${path}`);
        toast.success('Link copied');
        break;
      }
      case 'move':
        setMoveTarget(file);
        break;
      case 'share':
        setShareTarget(file);
        break;
      case 'editRequirements':
        // Pop the right Overview rail straight on Access ▸ Requirements for
        // this item (the Access pane defaults to the Requirements sub-tab).
        setSelectedFileId(file.id);
        setShowOverview(true);
        setDetailTab('access');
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
  }, [files, handleOpenFolder, handleOpenFile, project.id, handleTogglePin, handleDeleteFile, slug]);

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

  // ── Cover page (project_cover_pages) — load + edit + save ──
  useEffect(() => {
    if (sidebarSection !== 'cover' || coverLoaded) return;
    setCoverLoaded(true);
    (async () => {
      try {
        const r = await fetch(`/api/projects/cover?projectId=${encodeURIComponent(project.id)}`, { cache: 'no-store' });
        if (r.ok) { const d = await r.json(); setCoverContent(d.content || ''); setCoverUpdatedAt(d.updatedAt || null); }
      } catch { /* non-fatal */ }
    })();
  }, [sidebarSection, coverLoaded, project.id]);

  const startEditCover = useCallback(() => { setCoverDraft(coverContent); setCoverEditing(true); }, [coverContent]);
  const cancelCover = useCallback(() => { setCoverEditing(false); setCoverDraft(''); }, []);
  const saveCover = useCallback(async () => {
    setCoverSaving(true);
    try {
      const r = await fetch('/api/projects/cover', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: project.id, content: coverDraft }),
      });
      if (!r.ok) throw new Error();
      const d = await r.json();
      setCoverContent(coverDraft);
      setCoverUpdatedAt(d.updatedAt || new Date().toISOString());
      setCoverEditing(false);
      toast.success('Cover page saved');
    } catch { toast.error('Failed to save cover page'); }
    finally { setCoverSaving(false); }
  }, [project.id, coverDraft]);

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

  // ── Media set upload (deliberate, browse-visible artifact) ──
  // The staged "Upload to a new media set" path: all picked files go up as a
  // single media set (one multipart request) → project_files type='media_set'
  // + a backing dataset + a manifest row per file. See /api/projects/media-set.
  const createMediaSet = useCallback(async (payload: { files: File[]; schemaLabel?: string; multimodal?: boolean }) => {
    const { files, schemaLabel, multimodal } = payload;
    if (!files.length) return;
    setUploadProgress({ current: 0, total: files.length });
    try {
      const fd = new FormData();
      fd.append('projectId', project.id);
      if (currentParentId) fd.append('parentId', currentParentId);
      if (schemaLabel) fd.append('schemaLabel', schemaLabel);
      fd.append('multimodal', String(!!multimodal));
      files.forEach((f) => fd.append('file', f));
      const resp = await fetch('/api/projects/media-set', { method: 'POST', body: fd });
      if (!resp.ok) throw new Error('Media set upload failed');
      setUploadProgress({ current: files.length, total: files.length });
      toast.success(`Media set created · ${files.length} item${files.length > 1 ? 's' : ''}`);
      fetchFiles(currentParentId);
    } catch {
      toast.error('Error creating media set');
    } finally {
      setUploadProgress(null);
    }
  }, [project.id, currentParentId, fetchFiles]);

  // ── Create media set from the wizard (empty + fully configured) ──
  // The +New › Media set wizard posts JSON (no files); the backend stands up a
  // media set of full standing in the current folder with the chosen schema /
  // transaction / retention config. On success we refresh and open it.
  const createMediaSetFromWizard = useCallback(async (payload: MediaSetCreatePayload) => {
    const resp = await fetch('/api/projects/media-set', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: project.id, parentId: currentParentId, ...payload }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      toast.error(err.message || err.error || 'Failed to create media set');
      throw new Error('create_failed');
    }
    const data = await resp.json().catch(() => ({}));
    toast.success('Media set created');
    setMediaSetWizardOpen(false);
    await fetchFiles(currentParentId);
    if (data.file) handleOpenFile(data.file);
  }, [project.id, currentParentId, fetchFiles, handleOpenFile]);

  // ── Unstructured dataset upload (deliberate, browse-visible artifact) ──
  // The staged "Upload to a new unstructured dataset" path: all picked files go
  // up as a single dataset of arbitrary files → project_files type=
  // 'unstructured_dataset' + a backing dataset + a manifest row per file. See
  // /api/projects/unstructured-dataset (shares the media-set create flow).
  const createUnstructuredDataset = useCallback(async (payload: { files: File[] }) => {
    const { files } = payload;
    if (!files.length) return;
    setUploadProgress({ current: 0, total: files.length });
    try {
      const fd = new FormData();
      fd.append('projectId', project.id);
      if (currentParentId) fd.append('parentId', currentParentId);
      files.forEach((f) => fd.append('file', f));
      const resp = await fetch('/api/projects/unstructured-dataset', { method: 'POST', body: fd });
      if (!resp.ok) throw new Error('Unstructured dataset upload failed');
      setUploadProgress({ current: files.length, total: files.length });
      toast.success(`Unstructured dataset created · ${files.length} file${files.length > 1 ? 's' : ''}`);
      fetchFiles(currentParentId);
    } catch {
      toast.error('Error creating unstructured dataset');
    } finally {
      setUploadProgress(null);
    }
  }, [project.id, currentParentId, fetchFiles]);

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
      {/* ── App top bar (normalized) — icon block goes Home; breadcrumb in content ── */}
      <AppTopBar
        icon="folder-open"
        iconColor="#E8A838"
        onIconClick={onBack}
        strongBorder
        content={
          <div className={styles.pdBreadcrumbRow}>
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
        }
      />

      {/* ── Body ── */}
      <div className={styles.pdBody}>
        {/* ── Left sidebar ── */}
        <nav className={styles.pdSidebar}>
          <div className={styles.pdSidebarHeader}>Preview</div>
          <SidebarBtn id="cover" icon="cover" label="Cover page" current={sidebarSection} onClick={setSidebarSection} badge="1" />

          <div className={styles.pdSidebarHeader}>Project</div>
          <SidebarBtn id="files" icon="files" label="Files" current={sidebarSection} onClick={setSidebarSection} badge={String(totalFiles)} />
          <SidebarBtn id="favorites" icon="favorites" label="Favorites" current={sidebarSection} onClick={setSidebarSection} badge={pinnedCount > 0 ? String(pinnedCount) : undefined} />
          <SidebarBtn id="autosaved" icon="auto" label="Autosaved" current={sidebarSection} onClick={setSidebarSection} />

          <div className={styles.pdSidebarDivider} />
          <SidebarBtn id="trash" icon="trash" label="Trash" current={sidebarSection} onClick={setSidebarSection} badge={trashedCount > 0 ? String(trashedCount) : undefined} />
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
            <div className={styles.pdCover}>
              <div className={styles.pdCoverHead}>
                <div className={styles.pdCoverHeadTop}>
                  <div className={styles.pdCoverTitleRow}>
                    <span className={styles.pdCoverBook}>{renderIconByName('book', 20, '#2d72d2')}</span>
                    <span className={styles.pdCoverVDiv} />
                    <span className={styles.pdCoverName}>{project.name}</span>
                  </div>
                  {coverEditing && (
                    <div className={styles.pdCoverActions}>
                      <button className={styles.pdCoverCancel} onClick={cancelCover} disabled={coverSaving}>Cancel</button>
                      <button className={styles.pdCoverSave} onClick={saveCover} disabled={coverSaving}>
                        {renderIconByName('tick', 13, '#fff')} {coverSaving ? 'Saving…' : 'Save'}
                      </button>
                    </div>
                  )}
                </div>
                <div className={styles.pdCoverSub}>
                  Last updated on {formatDate(coverUpdatedAt || project.updated_at)} · Visible to everyone from{' '}
                  <span className={styles.pdCoverOrg}>{renderIconByName('office', 13, 'currentColor')}<strong>{orgName}</strong></span>.
                </div>
              </div>

              <div className={styles.pdCoverBody}>
                {coverEditing ? (
                  <textarea
                    className={styles.pdCoverEditor}
                    value={coverDraft}
                    onChange={(e) => setCoverDraft(e.target.value)}
                    placeholder="Write something about this project…"
                    autoFocus
                  />
                ) : coverContent ? (
                  <div className={styles.pdCoverContent} onClick={startEditCover} title="Click to edit">{coverContent}</div>
                ) : (
                  <div className={styles.pdCoverEmpty}>
                    <span className={styles.pdCoverEmptyIcon}>{renderIconByName('book', 44, 'var(--ws-text-quaternary)')}</span>
                    <div className={styles.pdCoverEmptyText}>Write something about this project.</div>
                    <button className={styles.pdCoverCta} onClick={startEditCover}>
                      {renderIconByName('plus', 14, '#fff')} Add cover page
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ══ SECTION: FILES (with pinned banner) ══ */}
          {sidebarSection === 'files' && (
            <>
              <div className={styles.pdMainToolbar}>
                <h2 className={styles.pdMainTitle}>Files</h2>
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
                      <span style={{ color: '#2d72d2', cursor: 'pointer', fontWeight: 500 }} onClick={() => setUploadOpen(true)}>upload files</span>.
                    </div>
                  </div>
                ) : (
                  <table className={styles.pdFilesTable}>
                    <thead><tr>
                      {selectedFile ? (
                        <th colSpan={4} className={styles.pdSelectionBar} data-keep-selection>
                          <div className={styles.pdSelectionInner}>
                            <span className={styles.pdSelectionName} title={selectedFile.name}>{selectedFile.name}</span>
                            <div className={styles.pdSelectionActions}>
                              {fileMenuItems({ id: selectedFile.id, name: selectedFile.name, type: selectedFile.type, pinned: selectedFile.pinned }).map((it) =>
                                it.divider ? (
                                  <span key={it.id} className={styles.pdSelectionSep} />
                                ) : (
                                  <button
                                    key={it.id}
                                    type="button"
                                    title={it.label}
                                    aria-label={it.label}
                                    className={`${styles.pdSelectionBtn} ${it.danger ? styles.pdSelectionBtnDanger : ''}`}
                                    onClick={() => {
                                      if (it.id === 'changeStatus') { toast('Coming soon', { description: 'Changing status will be available soon.' }); return; }
                                      handleContextAction(it.id as ContextAction, { id: selectedFile.id, name: selectedFile.name, type: selectedFile.type, pinned: selectedFile.pinned });
                                    }}
                                  >
                                    {renderIconByName(it.iconName ?? 'circle', 15, 'currentColor')}
                                  </button>
                                ),
                              )}
                            </div>
                          </div>
                        </th>
                      ) : (
                        <>
                          <th onClick={() => handleSort('name')}>Name {sortCol === 'name' && <span className={styles.pdSortArrow}>{sortAsc ? '▲' : '▼'}</span>}</th>
                          <th onClick={() => handleSort('updated_at')}>Last updated {sortCol === 'updated_at' && <span className={styles.pdSortArrow}>{sortAsc ? '▲' : '▼'}</span>}</th>
                          <th>Tags</th>
                          <th style={{ width: 40 }}></th>
                        </>
                      )}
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
                                  placeholder={`New ${inlineCreate.label ?? inlineCreate.type} name…`}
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
                          data-keep-selection
                          className={`${styles.pdFileRow}${selectedFileId === file.id ? ` ${styles.pdFileRowSelected}` : ''}`}
                          onClick={() => {
                            if (renamingFileId) return;
                            setSelectedFileId(file.id);
                          }}
                          onDoubleClick={() => {
                            if (renamingFileId || parsingFileId === file.id) return;
                            if (file.type === 'folder') handleOpenFolder(file);
                            else handleOpenFile(file);
                          }}
                          onContextMenu={(e) => handleContextMenu(e, file)}
                          style={{
                            cursor: parsingFileId === file.id ? 'wait' : undefined,
                            opacity: parsingFileId === file.id ? 0.6 : undefined,
                          }}
                        >
                          <td>
                            <div className={styles.pdFileName}>
                              <FileTypeIcon type={file.type} metadata={file.metadata} />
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
                                  <button
                                    type="button"
                                    className={styles.pdFileNameLink}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (parsingFileId === file.id) return;
                                      if (file.type === 'folder') handleOpenFolder(file);
                                      else handleOpenFile(file);
                                    }}
                                  >
                                    {file.name}
                                  </button>
                                  {parsingFileId === file.id && <span style={{ marginLeft: 8, fontSize: 11, color: '#2d72d2', fontWeight: 500 }}>Parsing…</span>}
                                  {file.pinned && (
                                    <span className={styles.pdRowPin} title="Pinned to project">
                                      {renderIconByName('pin', 13, '#2d72d2')}
                                    </span>
                                  )}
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

          {/* ══ SECTION: FAVORITES ══ */}
          {sidebarSection === 'favorites' && (
            <>
              <div className={styles.pdMainToolbar}><h2 className={styles.pdMainTitle}>Favorites</h2></div>
              <div className={styles.pdFilesScroll}>
                {pinnedFiles.length === 0 ? (
                  <div className={styles.pdFilesEmpty}>
                    <SidebarIcon type="favorites" />
                    <div style={{ marginTop: 8 }}>No favorites yet</div>
                    <div style={{ fontSize: 13, marginTop: 4, color: 'var(--ws-text-tertiary)' }}>Star a folder or item to add it here.</div>
                  </div>
                ) : (
                  <table className={styles.pdFilesTable}>
                    <thead><tr><th>Name</th><th>Last updated</th><th>Type</th></tr></thead>
                    <tbody>
                      {pinnedFiles.map(f => {
                        const open = () => { if (f.type === 'folder') { setSidebarSection('files'); handleOpenFolder(f); } else handleOpenFile(f); };
                        return (
                          <tr key={f.id} className={styles.pdFileRow} onDoubleClick={open}>
                            <td>
                              <div className={styles.pdFileName}>
                                <FileTypeIcon type={f.type} metadata={f.metadata} />
                                <button type="button" className={styles.pdFileNameLink} onClick={open}>{f.name}</button>
                              </div>
                            </td>
                            <td>{formatDate(f.updated_at)}</td>
                            <td>{f.type}</td>
                          </tr>
                        );
                      })}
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
                        <tr key={f.id}><td><div className={styles.pdFileName}><FileTypeIcon type={f.type} metadata={f.metadata} />{f.name}</div></td><td>{formatDate(f.updated_at)}</td><td>{f.type}</td></tr>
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
                          <td><div className={styles.pdFileName}><FileTypeIcon type={f.type} metadata={f.metadata} />{f.name}</div></td>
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

        {/* ── Overview sidebar (right) — nav rail + content pane ── */}
        {showOverview && (
          <aside className={styles.pdOverview} data-keep-selection>
            {/* Navigation sub-rail: Overview · Access · Activity */}
            <nav className={styles.swRail}>
              {([
                { id: 'overview', icon: 'info-sign', label: 'Overview' },
                { id: 'access', icon: 'lock', label: 'Access' },
                { id: 'activity', icon: 'feed', label: 'Activity' },
              ] as const).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  title={t.label}
                  aria-label={t.label}
                  className={`${styles.swRailBtn} ${detailTab === t.id ? styles.swRailBtnActive : ''}`}
                  onClick={() => setDetailTab(t.id)}
                >
                  {renderIconByName(t.icon, 15, 'currentColor')}
                </button>
              ))}
            </nav>

            <div className={styles.pdOverviewContent}>
            <div className={styles.pdOverviewHeader}>
              <span className={styles.pdOverviewTitle}>
                {renderIconByName(detailTab === 'overview' ? 'info-sign' : detailTab === 'access' ? 'lock' : 'feed', 15, '#2d72d2')}
                {detailTab === 'overview' ? 'Overview' : detailTab === 'access' ? 'Access' : 'Activity'}
              </span>
              <button className={styles.pdOverviewClose} onClick={() => setShowOverview(false)}>✕</button>
            </div>
            {detailTab === 'access' ? (
              selectedFile ? (
                <ArtifactAccessPanel
                  key={`${selectedFile.id}:${detailRefreshKey}`}
                  fileId={selectedFile.id}
                  fileType={selectedFile.type}
                  onManageRoles={() => { setShareInitialTab('access'); setShareTarget({ id: selectedFile.id, name: selectedFile.name, type: selectedFile.type }); }}
                />
              ) : (
                <div className={styles.pdOverviewEmpty}>Select an item to view its access.</div>
              )
            ) : detailTab === 'activity' ? (
              selectedFile ? (
                <ArtifactActivityPanel
                  key={`${selectedFile.id}:${detailRefreshKey}`}
                  fileId={selectedFile.id}
                  fileType={selectedFile.type}
                  name={selectedFile.name}
                />
              ) : (
                <div className={styles.pdOverviewEmpty}>Select an item to view its activity.</div>
              )
            ) : selectedFile ? (
              <FileOverviewPane
                key={selectedFile.id}
                file={selectedFile}
                project={project}
                folderPath={folderPath}
                userId={userId}
                onMetaSaved={(id, patch) => setFiles((prev) => prev.map((x) => (x.id === id ? { ...x, metadata: { ...(x.metadata ?? {}), ...patch } } : x)))}
              />
            ) : (
            <>
            <div className={styles.pdOverviewName}>
              <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('projects', 18, '#E8A838')}</span>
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
            </>
            )}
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

      {/* ── Move / Share modals (from the context menu) ── */}
      {moveTarget && (
        <MoveArtifactModal
          userId={userId}
          fileId={moveTarget.id}
          name={moveTarget.name}
          fileType={moveTarget.type}
          onMoved={() => fetchFiles(currentParentId)}
          onClose={() => setMoveTarget(null)}
        />
      )}
      {shareTarget && (
        <ShareResourceModal
          fileId={shareTarget.id}
          name={shareTarget.name}
          fileType={shareTarget.type}
          initialTab={shareInitialTab}
          onClose={() => { setShareTarget(null); setShareInitialTab(undefined); setDetailRefreshKey((k) => k + 1); }}
        />
      )}

      {webLinkOpen && (
        <NewWebLinkModal
          onCancel={() => setWebLinkOpen(false)}
          onCreate={handleCreateWebLink}
        />
      )}

      {uploadOpen && (
        <UploadFilesModal
          staged
          onCancel={() => setUploadOpen(false)}
          onFiles={(files) => { setUploadOpen(false); uploadFiles(files); }}
          onStagedUpload={(p) => {
            setUploadOpen(false);
            if (p.kind === 'media-set') createMediaSet({ files: p.files, schemaLabel: p.schemaLabel, multimodal: p.multimodal });
            else createUnstructuredDataset({ files: p.files });
          }}
        />
      )}

      {mediaSetWizardOpen && (
        <CreateMediaSetModal
          locationName={folderStack.length ? folderStack[folderStack.length - 1].name : project.name}
          onCancel={() => setMediaSetWizardOpen(false)}
          onCreate={createMediaSetFromWizard}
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
                body: JSON.stringify({ userId, credentialId: sourceDeleteTarget.source_id }),
              });
              if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data.error || 'Failed to permanently delete source');
              }
              const data: { datasetsFrozen?: number } =
                await response.json().catch(() => ({}));
              const frozen = data.datasetsFrozen ?? 0;
              const summary = frozen === 0
                ? 'Its tables remain in the Warehouse.'
                : `${frozen} table${frozen === 1 ? '' : 's'} kept in the Warehouse (auto-refresh stopped).`;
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
