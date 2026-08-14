// components/workspace-carbon/files/FilesTab.tsx
// Vista nueva de "Files" (Project & Files) construida desde cero sobre
// Carbon Design System — sidebar de navegacion + breadcrumb/acciones +
// filtros + tabla ordenable, siguiendo el patron de referencia de
// exploradores de workspace (carpetas, pipelines, experiments, dashboards,
// files). No reutiliza ningun componente FilesTab existente: UI construida
// desde cero.
//
// Persistencia: cuando el caller NO pasa `entries` (el caso real —
// WorkspaceShell renderiza `<FilesTab />` sin props), el componente entra en
// modo "live" y habla directamente con /api/files (file_items, ver
// supabase/migrations/20261272_file_items.sql). Pasar `entries` explicito
// sigue sirviendo para preview/testing con datos estaticos, sin red.
'use client';

import { useCallback, useContext, useEffect, useMemo, useState, type ComponentType, type CSSProperties } from 'react';
import { useUser } from '@clerk/nextjs';
import { WorkspaceContext } from '@/components/workspace/WorkspaceShell';
import { openProjectFile } from '@/components/workspace/tabs/projects/openProjectFile';
import {
  Breadcrumb, BreadcrumbItem, Button, IconButton, MenuButton, MenuItem,
  OverflowMenu, OverflowMenuItem, Search, Dropdown, Tag, TextInput,
  DataTable, Table, TableContainer, TableHead, TableRow, TableHeader, TableBody, TableCell,
  DataTableSkeleton, ActionableNotification,
} from '@carbon/react';
import {
  Home, Share, Folder, FolderMoveTo, Star, StarFilled, TrashCan,
  ChevronRight, ChevronDown, OverflowMenuVertical, Add, Checkmark, Close,
  User, Dashboard as DashboardIcon, Document, Column, DataBase, Renew,
  IbmCloudPakMantaAutomatedDataLineage, Launch, Edit, Link,
} from '@carbon/icons-react';
import FileContextMenu from './FileContextMenu';
import styles from './files.module.css';

// ============================================================================
// TYPES
// ============================================================================

export type FileKind = 'folder' | 'pipeline' | 'experiment' | 'dashboard' | 'file' | 'source' | 'sync' | 'lineage_exploration';

export interface FileEntry {
  id: string;
  name: string;
  kind: FileKind;
  owner: string;
  createdAt: string;
  updatedAt: string | null;
  /** Containing folder's id, or null for items at the root. */
  parentId: string | null;
  /** kind='source'|'sync' only — the credential this pointer belongs to,
   *  read off metadata.credentialId. Needed to deep-link into Data Gateway. */
  credentialId?: string | null;
  /** kind='source'|'sync' only — the integration service (postgresql, s3, …). */
  service?: string | null;
}

interface FilesTabProps {
  /**
   * Static/offline entries — when provided, the component renders exactly
   * this list and never talks to the network (used by the QA preview page
   * with SAMPLE_ENTRIES). Omit it (the real usage — WorkspaceShell renders
   * `<FilesTab />` bare) to fetch live from /api/files instead.
   */
  entries?: FileEntry[];
  ownerEmail?: string;
  /** Deep-link — land straight inside this folder (e.g. "Location" links
   *  from a source/sync's detail view). Only honored in live mode; a
   *  file_items id that doesn't resolve (wrong workspace, trashed, or a
   *  stray legacy project_files id from an un-migrated caller) fails
   *  silently back to the root, same as no deep-link at all. */
  deepState?: { folderId?: string | null } | null;
  onOpenEntry?: (entry: FileEntry) => void;
  onCreate?: (kind: FileKind | 'upload') => void;
  onShare?: () => void;
}

// ============================================================================
// SAMPLE DATA
// ============================================================================

const OWNER = 'user@paladio.dev';

function entry(
  id: string, name: string, kind: FileKind, createdAt: string,
  updatedAt: string | null = null, parentId: string | null = null,
): FileEntry {
  return { id, name, kind, owner: OWNER, createdAt, updatedAt: updatedAt ?? createdAt, parentId };
}

export const SAMPLE_ENTRIES: FileEntry[] = [
  // ── Root ──
  entry('f1', 'Drafts', 'folder', 'Jul 05, 2026, 11:55 AM'),
  entry('f2', '.assistant', 'folder', 'Mar 15, 2026, 06:32 PM'),
  entry('f3', 'Build Data Pipeline Demo', 'folder', 'Jul 01, 2026, 09:24 AM'),
  entry('f4', 'shared_utils', 'folder', 'Mar 09, 2026, 05:20 AM'),
  entry('p3', 'New Pipeline 2026-07-11 07:36', 'pipeline', 'Jul 11, 2026, 07:36 AM'),
  entry('p4', 'New Pipeline 2026-07-11 08:07', 'pipeline', 'Jul 11, 2026, 08:07 AM'),
  entry('f5', 'Sample Dashboards', 'folder', 'Mar 15, 2026, 04:57 PM'),
  entry('e1', 'a', 'experiment', 'Apr 04, 2026, 05:47 PM'),
  entry('e3', 'test1', 'experiment', 'Mar 10, 2026, 07:02 PM'),
  entry('e4', 'ui', 'experiment', 'Apr 04, 2026, 12:10 PM'),
  entry('d4', 'Workspace Usage Dashboard V1', 'dashboard', 'Mar 08, 2026, 05:58 PM', 'Mar 09, 2026, 05:07 PM'),

  // ── Inside "Drafts" (f1) ──
  entry('sql1', 'New File 2026-07-12 08:10:20.sql', 'file', 'Jul 12, 2026, 08:10 AM', null, 'f1'),
  entry('e2', 'test', 'experiment', 'Mar 09, 2026, 05:16 PM', null, 'f1'),

  // ── Inside ".assistant" (f2) → "logs" (f2a), two levels deep ──
  entry('f2a', 'logs', 'folder', 'Mar 16, 2026, 09:00 AM', null, 'f2'),
  entry('log1', 'session-2026-03-16.log', 'file', 'Mar 16, 2026, 09:04 AM', null, 'f2a'),

  // ── Inside "Build Data Pipeline Demo" (f3) ──
  entry('p1', 'New Pipeline 2026-07-05 09:52', 'pipeline', 'Jul 05, 2026, 09:52 AM', null, 'f3'),
  entry('p2', 'New Pipeline 2026-07-11 07:33', 'pipeline', 'Jul 11, 2026, 07:33 AM', null, 'f3'),

  // "shared_utils" (f4) is intentionally left empty — exercises the empty-folder state.

  // ── Inside "Sample Dashboards" (f5) ──
  entry('d1', 'customer_churn_2026-07-05', 'dashboard', 'Jul 05, 2026, 10:57 AM', 'Jul 05, 2026, 10:58 AM', 'f5'),
  entry('d2', 'New Dashboard 2026-03-09 17:14:54', 'dashboard', 'Mar 09, 2026, 05:14 PM', null, 'f5'),
  entry('d3', 'New Dashboard 2026-03-15 17:46:07', 'dashboard', 'Mar 15, 2026, 05:46 PM', null, 'f5'),
];

// ============================================================================
// HELPERS
// ============================================================================

const KIND_LABEL: Record<FileKind, string> = {
  folder: 'Folder',
  pipeline: 'Folder',
  experiment: 'Experiment',
  dashboard: 'Dashboard',
  file: 'File',
  source: 'Source',
  sync: 'Sync',
  lineage_exploration: 'Lineage exploration',
};

const KIND_ICON: Record<FileKind, { Icon: ComponentType<{ size?: number; style?: CSSProperties }>; color: string }> = {
  folder: { Icon: Folder, color: 'var(--cds-support-info)' },
  pipeline: { Icon: FolderMoveTo, color: 'var(--cds-support-info)' },
  experiment: { Icon: User, color: 'var(--cds-support-info)' },
  dashboard: { Icon: DashboardIcon, color: 'var(--cds-support-info)' },
  file: { Icon: Document, color: 'var(--cds-icon-secondary)' },
  source: { Icon: DataBase, color: 'var(--cds-support-info)' },
  sync: { Icon: Renew, color: 'var(--cds-support-info)' },
  // Mismo icono + color que LineageShellView (components/workspace-carbon/lineage) —
  // una exploración de lineage guardada es la misma entidad vista desde Files.
  lineage_exploration: { Icon: IbmCloudPakMantaAutomatedDataLineage, color: '#C9A227' },
};

function truncateOwner(owner: string): string {
  return owner.length > 20 ? `${owner.slice(0, 18)}…` : owner;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Matches the sample data's "Aug 08, 2026, 03:45 PM" formatting. */
function formatTimestamp(d: Date): string {
  const hour24 = d.getHours();
  const hour12 = String(hour24 % 12 || 12).padStart(2, '0');
  const minute = String(d.getMinutes()).padStart(2, '0');
  const ampm = hour24 >= 12 ? 'PM' : 'AM';
  return `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2, '0')}, ${d.getFullYear()}, ${hour12}:${minute} ${ampm}`;
}

/** Raw /api/files row (file_items, snake_case) → the FileEntry shape the table renders. */
function rowToEntry(row: any, currentUserId: string | null, currentUserEmail: string): FileEntry {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    // Per-row creator resolution stops at "is this me?" — resolving other
    // members' Clerk ids to a name/email needs a workspace-members lookup
    // that doesn't exist here yet, so their rows show the raw id.
    owner: currentUserId && row.created_by === currentUserId ? currentUserEmail : row.created_by,
    createdAt: formatTimestamp(new Date(row.created_at)),
    updatedAt: row.updated_at ? formatTimestamp(new Date(row.updated_at)) : null,
    parentId: row.parent_id,
    credentialId: row.metadata?.credentialId ?? null,
    service: row.metadata?.service ?? null,
  };
}

const TYPE_FILTER_ITEMS = [
  { id: 'all', label: 'All types' },
  { id: 'folder', label: 'Folder' },
  { id: 'pipeline', label: 'Pipeline' },
  { id: 'experiment', label: 'Experiment' },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'file', label: 'File' },
  { id: 'source', label: 'Source' },
  { id: 'sync', label: 'Sync' },
  { id: 'lineage_exploration', label: 'Lineage exploration' },
];

const MODIFIED_FILTER_ITEMS = [
  { id: 'any', label: 'Any time' },
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
];

const HEADERS = [
  { key: 'name', header: 'Name', isSortable: true },
  { key: 'type', header: 'Type', isSortable: true },
  { key: 'owner', header: 'Owner' },
  { key: 'createdAt', header: 'Created at', isSortable: true },
  { key: 'updatedAt', header: 'Last updated at', isSortable: true },
  { key: 'cols', header: '' },
];

// ============================================================================
// SIDEBAR
// ============================================================================

type SidebarKey = 'home' | 'shared' | 'files' | 'favorites' | 'trash';

function Sidebar({ active, onSelect }: { active: SidebarKey; onSelect: (k: SidebarKey) => void }) {
  const [filesOpen, setFilesOpen] = useState(true);

  const item = (key: SidebarKey, label: string, Icon: ComponentType<{ size?: number }>) => (
    <button
      type="button"
      className={`${styles.navItem} ${active === key ? styles.navItemActive : ''}`}
      onClick={() => onSelect(key)}
    >
      <Icon size={16} />
      <span>{label}</span>
    </button>
  );

  return (
    <aside className={styles.sidebar}>
      <div className={styles.sidebarHeader}>Files</div>
      <nav className={styles.navList}>
        {item('home', 'Home', Home)}
        {item('shared', 'Shared with me', Share)}

        <div className={styles.navGroup}>
          <div
            role="button"
            tabIndex={0}
            className={`${styles.navItem} ${styles.navItemExpandable} ${active === 'files' ? styles.navItemActive : ''}`}
            onClick={() => onSelect('files')}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect('files'); } }}
          >
            <button
              type="button"
              className={styles.navChevron}
              onClick={(e) => { e.stopPropagation(); setFilesOpen((v) => !v); }}
              aria-label={filesOpen ? 'Collapse' : 'Expand'}
            >
              {filesOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
            <Folder size={16} />
            <span>Files</span>
          </div>
          {filesOpen && (
            <div className={styles.navChildren}>
              <span className={styles.navChild}>Users</span>
              <span className={styles.navChildLeaf}>{OWNER}</span>
            </div>
          )}
        </div>

        {item('favorites', 'Favorites', Star)}
        {item('trash', 'Trash', TrashCan)}
      </nav>
    </aside>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function FilesTab({ entries: staticEntries, ownerEmail: ownerEmailProp, deepState, onOpenEntry, onCreate, onShare }: FilesTabProps) {
  const isLive = staticEntries === undefined;
  const { user } = useUser();
  const ownerEmail = ownerEmailProp ?? (isLive ? (user?.primaryEmailAddress?.emailAddress ?? OWNER) : OWNER);
  // Plain useContext (not the throwing useWorkspace()) — the QA preview page
  // renders FilesTab outside WorkspaceShell, so this must degrade gracefully
  // to null there instead of crashing. Only needed to deep-link source/sync
  // rows into Data Gateway; every other interaction works without it.
  const workspaceCtx = useContext(WorkspaceContext);

  const [sidebarKey, setSidebarKey] = useState<SidebarKey>('files');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState(TYPE_FILTER_ITEMS[0]);
  const [modifiedFilter, setModifiedFilter] = useState(MODIFIED_FILTER_ITEMS[0]);
  const [favorited, setFavorited] = useState(false);

  // ── Selección de fila — mismo criterio que el legacy ProjectDetailView:
  //    click en cualquier parte de la fila (salvo el link del nombre, que
  //    abre) selecciona; un solo id a la vez, sin multi-seleccion.
  //    Se limpia al navegar de carpeta o al hacer click fuera. `selectedEntry`
  //    (derivado de `byId`) se resuelve mas abajo, junto a `byId`. ──
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedEntryId) return;
    const onMouseDown = (ev: MouseEvent) => {
      if (!(ev.target as HTMLElement).closest('[data-keep-selection]')) setSelectedEntryId(null);
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [selectedEntryId]);

  // ── Menu de click derecho (carpetas e items por igual) ──
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; entry: FileEntry } | null>(null);
  const handleRowContextMenu = useCallback((e: React.MouseEvent, entry: FileEntry) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, entry });
  }, []);

  // Folder navigation — the path of folders currently drilled into. The last
  // entry is the folder being viewed; everything before it is the breadcrumb
  // trail. Empty stack = root (the owner's personal space).
  const [folderStack, setFolderStack] = useState<Array<{ id: string; name: string }>>([]);
  const currentFolder = folderStack.length ? folderStack[folderStack.length - 1] : null;
  const currentParentId = currentFolder?.id ?? null;
  const ancestors = folderStack.slice(0, -1);

  useEffect(() => { setSelectedEntryId(null); }, [currentParentId]);

  // Deep-link — resolve `deepState.folderId` into a full breadcrumb via the
  // same `scope=path` endpoint the modal/UI could use for the same purpose,
  // and seed folderStack with it so we land inside that folder directly.
  const deepLinkFolderId = deepState?.folderId ?? null;
  useEffect(() => {
    if (!isLive || !deepLinkFolderId) return;
    let cancelled = false;
    (async () => {
      try {
        const resp = await fetch(`/api/files?scope=path&id=${encodeURIComponent(deepLinkFolderId)}`);
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || cancelled) return;
        const path = (data.path ?? []).map((row: any) => ({ id: row.id, name: row.name }));
        if (path.length > 0) setFolderStack(path);
      } catch { /* stray/foreign id — silently stay at root */ }
    })();
    return () => { cancelled = true; };
    // Only re-run if the target folder actually changes — not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLive, deepLinkFolderId]);

  const navigateToRoot = useCallback(() => { setFolderStack([]); setSearch(''); }, []);
  const navigateToDepth = useCallback((depth: number) => {
    setFolderStack((prev) => prev.slice(0, depth));
    setSearch('');
  }, []);
  const navigateIntoFolder = useCallback((folder: FileEntry) => {
    setFolderStack((prev) => [...prev, { id: folder.id, name: folder.name }]);
    setSearch('');
  }, []);

  // ── Live mode — fetch the open folder's children from /api/files ──
  const [liveEntries, setLiveEntries] = useState<FileEntry[]>([]);
  const [liveLoading, setLiveLoading] = useState(isLive);
  const [liveError, setLiveError] = useState<string | null>(null);

  const fetchFolder = useCallback(async (parentId: string | null) => {
    if (!isLive) return;
    setLiveLoading(true);
    setLiveError(null);
    try {
      const qs = parentId ? `?parentId=${encodeURIComponent(parentId)}` : '';
      const resp = await fetch(`/api/files${qs}`);
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.message || data?.error || 'Failed to load files');
      setLiveEntries((data.items ?? []).map((row: any) => rowToEntry(row, user?.id ?? null, ownerEmail)));
    } catch (err: any) {
      setLiveError(err.message || 'Failed to load files');
      setLiveEntries([]);
    } finally {
      setLiveLoading(false);
    }
  }, [isLive, user?.id, ownerEmail]);

  useEffect(() => {
    if (isLive) fetchFolder(currentParentId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLive, currentParentId]);

  // Optimistic entries created inline (e.g. "New folder") — only used in
  // static/offline mode. Live mode refetches the folder after a real create
  // round-trip instead of splicing a guessed row into place.
  const [createdEntries, setCreatedEntries] = useState<FileEntry[]>([]);
  const [inlineCreate, setInlineCreate] = useState<{ kind: FileKind; label: string } | null>(null);
  const [inlineName, setInlineName] = useState('');
  const [inlineError, setInlineError] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  const entries = staticEntries ?? SAMPLE_ENTRIES;
  const allEntries = useMemo(() => [...createdEntries, ...entries], [createdEntries, entries]);

  // Only what actually lives in the folder currently open — this is what
  // duplicate-name checks and the empty-folder state reason about. Live mode
  // gets this straight from the API (already server-scoped to the folder);
  // static mode filters the flat client-side list by parentId.
  const folderEntries = useMemo(
    () => (isLive ? liveEntries : allEntries.filter((e) => e.parentId === currentParentId)),
    [isLive, liveEntries, allEntries, currentParentId],
  );

  const startInlineCreate = useCallback((kind: FileKind, label: string) => {
    setInlineCreate({ kind, label });
    setInlineName('');
    setInlineError('');
  }, []);

  const handleInlineConfirm = useCallback(async () => {
    if (!inlineCreate || isCreating) return;
    const name = inlineName.trim();
    if (!name) return;

    const duplicate = folderEntries.some((e) => e.name.toLowerCase() === name.toLowerCase());
    if (duplicate) {
      setInlineError(`A file or folder named "${name}" already exists. Please choose a unique name.`);
      return;
    }

    setIsCreating(true);

    if (isLive) {
      try {
        const resp = await fetch('/api/files', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, kind: inlineCreate.kind, parentId: currentParentId }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          setInlineError(data?.error === 'name_in_use'
            ? `A file or folder named "${name}" already exists. Please choose a unique name.`
            : (data?.message || data?.error || 'Failed to create.'));
          setIsCreating(false);
          return;
        }
        onCreate?.(inlineCreate.kind);
        setInlineCreate(null);
        setInlineName('');
        setInlineError('');
        setIsCreating(false);
        fetchFolder(currentParentId);
      } catch (err: any) {
        setInlineError(err.message || 'Failed to create.');
        setIsCreating(false);
      }
      return;
    }

    const timestamp = formatTimestamp(new Date());
    setCreatedEntries((prev) => [
      { id: `local-${prev.length}-${name}`, name, kind: inlineCreate.kind, owner: ownerEmail, createdAt: timestamp, updatedAt: timestamp, parentId: currentParentId },
      ...prev,
    ]);
    onCreate?.(inlineCreate.kind);
    setInlineCreate(null);
    setInlineName('');
    setInlineError('');
    setIsCreating(false);
  }, [inlineCreate, inlineName, isCreating, folderEntries, ownerEmail, currentParentId, onCreate, isLive, fetchFolder]);

  const handleInlineCancel = useCallback(() => {
    setInlineCreate(null);
    setInlineName('');
    setInlineError('');
  }, []);

  const handleRowOpen = useCallback((e: FileEntry) => {
    if (e.kind === 'folder') { navigateIntoFolder(e); return; }
    // Source/sync/lineage_exploration rows are pointers into their owning
    // app, not documents this tab can render — deep-link straight there
    // (SourceDetailView for source/sync, the Lineage shell for
    // lineage_exploration) via the same canonical dispatcher the legacy
    // Files browser and global search use.
    if ((e.kind === 'source' || e.kind === 'sync' || e.kind === 'lineage_exploration') && workspaceCtx) {
      const result = openProjectFile(
        { id: e.id, type: e.kind, name: e.name, metadata: { credentialId: e.credentialId, service: e.service } },
        { navigateTo: (v) => workspaceCtx.navigateTo(v as any), trackRecent: workspaceCtx.trackRecent },
      );
      if (result === 'opened') return;
    }
    onOpenEntry?.(e);
  }, [navigateIntoFolder, onOpenEntry, workspaceCtx]);

  const filtered = useMemo(() => {
    return folderEntries.filter((e) => {
      const matchSearch = !search || e.name.toLowerCase().includes(search.toLowerCase());
      const matchType = typeFilter.id === 'all' || e.kind === typeFilter.id;
      return matchSearch && matchType;
    });
  }, [folderEntries, search, typeFilter]);

  const byId = useMemo(() => new Map(filtered.map((e) => [e.id, e])), [filtered]);
  const selectedEntry = selectedEntryId ? (byId.get(selectedEntryId) ?? null) : null;
  const rows = useMemo(
    () => filtered.map((e) => ({
      id: e.id, name: e.name, type: KIND_LABEL[e.kind], owner: e.owner, createdAt: e.createdAt, updatedAt: e.updatedAt ?? '', cols: '',
    })),
    [filtered],
  );

  return (
    <div className={styles.container}>
      <Sidebar active={sidebarKey} onSelect={setSidebarKey} />

      <div className={styles.main}>
        <div className={styles.header}>
          <Breadcrumb noTrailingSlash className={styles.breadcrumb}>
            <BreadcrumbItem href="#" onClick={(e: React.MouseEvent) => { e.preventDefault(); navigateToRoot(); }}>Files</BreadcrumbItem>
            <BreadcrumbItem href="#" onClick={(e: React.MouseEvent) => { e.preventDefault(); navigateToRoot(); }}>Users</BreadcrumbItem>
            {folderStack.length > 0 && (
              <BreadcrumbItem href="#" onClick={(e: React.MouseEvent) => { e.preventDefault(); navigateToRoot(); }}>{ownerEmail}</BreadcrumbItem>
            )}
            {ancestors.map((f, i) => (
              <BreadcrumbItem key={f.id} href="#" onClick={(e: React.MouseEvent) => { e.preventDefault(); navigateToDepth(i + 1); }}>
                {f.name}
              </BreadcrumbItem>
            ))}
          </Breadcrumb>

          <div className={styles.titleRow}>
            <h1 className={styles.title}>{currentFolder?.name ?? ownerEmail}</h1>
            <IconButton
              kind="ghost"
              size="sm"
              label={favorited ? 'Unfavorite' : 'Favorite'}
              onClick={() => setFavorited((v) => !v)}
            >
              {favorited ? <StarFilled size={16} /> : <Star size={16} />}
            </IconButton>

            <div className={styles.titleActions}>
              <OverflowMenu size="md" aria-label="More actions" renderIcon={OverflowMenuVertical}>
                <OverflowMenuItem itemText="Rename" />
                <OverflowMenuItem itemText="Move" />
                <OverflowMenuItem itemText="Copy path" />
                <OverflowMenuItem itemText="Delete" isDelete hasDivider />
              </OverflowMenu>
              <Button kind="tertiary" size="sm" onClick={onShare}>Share</Button>
              <MenuButton label="Create" kind="primary" size="sm">
                <MenuItem label="Folder" renderIcon={Folder} onClick={() => startInlineCreate('folder', 'Folder')} />
                <MenuItem label="Pipeline" renderIcon={FolderMoveTo} onClick={() => onCreate?.('pipeline')} />
                <MenuItem label="Dashboard" renderIcon={DashboardIcon} onClick={() => onCreate?.('dashboard')} />
                <MenuItem label="Experiment" renderIcon={User} onClick={() => onCreate?.('experiment')} />
                <MenuItem label="File" renderIcon={Document} onClick={() => onCreate?.('file')} />
                <MenuItem label="Upload files" onClick={() => onCreate?.('upload')} />
              </MenuButton>
            </div>
          </div>

          <div className={styles.filterRow}>
            <Search
              size="md"
              labelText="Search"
              placeholder="Search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={styles.filterSearch}
            />
            <Dropdown
              id="type-filter"
              type="inline"
              titleText=""
              label="Type"
              items={TYPE_FILTER_ITEMS}
              itemToString={(i: typeof TYPE_FILTER_ITEMS[number] | null) => i?.label ?? ''}
              selectedItem={typeFilter}
              onChange={(d: { selectedItem: typeof TYPE_FILTER_ITEMS[number] | null }) => setTypeFilter(d.selectedItem ?? TYPE_FILTER_ITEMS[0])}
            />
            <Dropdown
              id="owner-filter"
              type="inline"
              titleText=""
              label="Owner"
              items={[{ id: 'me', label: 'Me' }]}
              itemToString={(i: { id: string; label: string } | null) => i?.label ?? ''}
              selectedItem={null}
              onChange={() => {}}
            />
            <Dropdown
              id="modified-filter"
              type="inline"
              titleText=""
              label="Last modified"
              items={MODIFIED_FILTER_ITEMS}
              itemToString={(i: typeof MODIFIED_FILTER_ITEMS[number] | null) => i?.label ?? ''}
              selectedItem={modifiedFilter}
              onChange={(d: { selectedItem: typeof MODIFIED_FILTER_ITEMS[number] | null }) => setModifiedFilter(d.selectedItem ?? MODIFIED_FILTER_ITEMS[0])}
            />

            {selectedEntry && (
              <div className={styles.selectionActions} data-keep-selection>
                <IconButton kind="ghost" size="sm" label="Open" align="bottom" onClick={() => handleRowOpen(selectedEntry)}>
                  <Launch size={16} />
                </IconButton>
                <span className={styles.selectionSep} />
                <IconButton kind="ghost" size="sm" label="Rename" align="bottom">
                  <Edit size={16} />
                </IconButton>
                <IconButton kind="ghost" size="sm" label="Move…" align="bottom">
                  <FolderMoveTo size={16} />
                </IconButton>
                <IconButton kind="ghost" size="sm" label="Copy link" align="bottom">
                  <Link size={16} />
                </IconButton>
                <span className={styles.selectionSep} />
                <IconButton kind="ghost" size="sm" label="Share…" align="bottom">
                  <Share size={16} />
                </IconButton>
                <IconButton kind="ghost" size="sm" label="Add to favorites" align="bottom">
                  <Star size={16} />
                </IconButton>
                <span className={styles.selectionSep} />
                <IconButton kind="ghost" size="sm" label="Move to trash…" align="bottom" className={styles.selectionBtnDanger}>
                  <TrashCan size={16} />
                </IconButton>
              </div>
            )}
          </div>
        </div>

        <div className={styles.tableWrap}>
          {isLive && liveError && (
            <ActionableNotification
              inline
              kind="error"
              lowContrast
              title="Couldn't load this folder."
              subtitle={liveError}
              actionButtonLabel="Retry"
              onActionButtonClick={() => fetchFolder(currentParentId)}
            />
          )}

          {isLive && liveLoading ? (
            <DataTableSkeleton headers={HEADERS} rowCount={6} showToolbar={false} />
          ) : (
          <DataTable rows={rows} headers={HEADERS} isSortable size="md">
            {({ rows: tRows, headers: tHeaders, getHeaderProps, getRowProps, getTableProps }) => (
              <TableContainer>
                <Table {...getTableProps()}>
                  <TableHead>
                    <TableRow>
                      {tHeaders.map((header) => (
                        <TableHeader {...getHeaderProps({ header })} key={header.key}>
                          {header.key === 'cols' ? <Column size={16} /> : header.header}
                        </TableHeader>
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {inlineCreate && (
                      <TableRow>
                        <TableCell>
                          <div className={styles.inlineCreateName}>
                            <Folder size={16} style={{ fill: 'var(--cds-support-info)', flexShrink: 0 }} />
                            <TextInput
                              id="inline-create-name"
                              labelText=""
                              hideLabel
                              size="sm"
                              autoFocus
                              placeholder={`New ${inlineCreate.label.toLowerCase()} name…`}
                              value={inlineName}
                              invalid={!!inlineError}
                              invalidText={inlineError}
                              onChange={(e) => { setInlineName(e.target.value); setInlineError(''); }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && inlineName.trim() && !isCreating) handleInlineConfirm();
                                if (e.key === 'Escape') handleInlineCancel();
                              }}
                              className={styles.inlineCreateInput}
                            />
                          </div>
                        </TableCell>
                        <TableCell><Tag type="gray" size="sm">{inlineCreate.label}</Tag></TableCell>
                        <TableCell title={ownerEmail}>{truncateOwner(ownerEmail)}</TableCell>
                        <TableCell>–</TableCell>
                        <TableCell>–</TableCell>
                        <TableCell>
                          <div className={styles.inlineCreateActions}>
                            <IconButton kind="ghost" size="sm" label="Confirm" disabled={!inlineName.trim() || isCreating} onClick={handleInlineConfirm}>
                              <Checkmark size={16} />
                            </IconButton>
                            <IconButton kind="ghost" size="sm" label="Cancel" onClick={handleInlineCancel}>
                              <Close size={16} />
                            </IconButton>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                    {tRows.map((row) => {
                      const e = byId.get(row.id);
                      // Carbon's DataTable resyncs its internal `tRows` from the
                      // `rows` prop via a useEffect (not synchronously during
                      // render) — for one frame after navigating to a folder
                      // whose entries don't overlap with the previous view,
                      // `tRows` can still hold the old folder's row ids while
                      // `byId` (derived fresh from `filtered` this render) no
                      // longer has them. Skip that stale row; Carbon's effect
                      // fires immediately after and re-renders with the
                      // corrected set.
                      if (!e) return null;
                      const { Icon, color } = KIND_ICON[e.kind];
                      return (
                        <TableRow
                          {...getRowProps({ row })}
                          key={row.id}
                          data-keep-selection
                          className={e.id === selectedEntryId ? styles.rowSelected : undefined}
                          onClick={() => setSelectedEntryId(e.id)}
                          onContextMenu={(ev: React.MouseEvent) => { setSelectedEntryId(e.id); handleRowContextMenu(ev, e); }}
                        >
                          {row.cells.map((cell) => {
                            if (cell.info.header === 'name') {
                              return (
                                <TableCell key={cell.id}>
                                  <button type="button" className={styles.nameCell} onClick={(ev) => { ev.stopPropagation(); handleRowOpen(e); }}>
                                    <Icon size={16} style={{ fill: color, flexShrink: 0 }} />
                                    <span className={styles.nameText}>{e.name}</span>
                                  </button>
                                </TableCell>
                              );
                            }
                            if (cell.info.header === 'owner') {
                              return <TableCell key={cell.id} title={e.owner}>{truncateOwner(e.owner)}</TableCell>;
                            }
                            if (cell.info.header === 'updatedAt') {
                              return <TableCell key={cell.id}>{e.updatedAt || '–'}</TableCell>;
                            }
                            if (cell.info.header === 'cols') {
                              return <TableCell key={cell.id} />;
                            }
                            return <TableCell key={cell.id}>{String(cell.value ?? '')}</TableCell>;
                          })}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </DataTable>
          )}

          {!(isLive && liveLoading) && filtered.length === 0 && !inlineCreate && (
            <div className={styles.emptyState}>
              <Tag type="gray" size="md">{folderEntries.length === 0 ? 'Carpeta vacía' : 'Sin resultados'}</Tag>
              <p className={styles.emptyStateDesc}>
                {folderEntries.length === 0
                  ? 'Esta carpeta no tiene archivos todavía.'
                  : 'No se encontraron archivos con esos filtros.'}
              </p>
            </div>
          )}
        </div>
      </div>

      <FileContextMenu
        open={!!contextMenu}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        entry={contextMenu?.entry ?? null}
        onClose={() => setContextMenu(null)}
        onOpen={handleRowOpen}
      />
    </div>
  );
}
