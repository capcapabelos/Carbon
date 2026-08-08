// components/workspace-carbon/files/FilesTab.tsx
// Vista nueva de "Files" (Project & Files) construida desde cero sobre
// Carbon Design System — sidebar de navegacion + breadcrumb/acciones +
// filtros + tabla ordenable, siguiendo el patron de referencia de
// exploradores de workspace (carpetas, pipelines, experiments, dashboards,
// files). No reutiliza ningun componente FilesTab existente: UI construida
// desde cero, con datos de muestra mientras no se conecta a datos reales.
'use client';

import { useCallback, useMemo, useState, type ComponentType, type CSSProperties } from 'react';
import {
  Breadcrumb, BreadcrumbItem, Button, IconButton, MenuButton, MenuItem,
  OverflowMenu, OverflowMenuItem, Search, Dropdown, Tag, TextInput,
  DataTable, Table, TableContainer, TableHead, TableRow, TableHeader, TableBody, TableCell,
} from '@carbon/react';
import {
  Home, Share, Folder, FolderMoveTo, Star, StarFilled, TrashCan,
  ChevronRight, ChevronDown, Chat, OverflowMenuVertical, Add, Checkmark, Close,
  User, Dashboard as DashboardIcon, Document, Column,
} from '@carbon/icons-react';
import styles from './files.module.css';

// ============================================================================
// TYPES
// ============================================================================

export type FileKind = 'folder' | 'pipeline' | 'experiment' | 'dashboard' | 'file';

export interface FileEntry {
  id: string;
  name: string;
  kind: FileKind;
  owner: string;
  createdAt: string;
  updatedAt: string | null;
  /** Containing folder's id, or null for items at the root. */
  parentId: string | null;
}

interface FilesTabProps {
  /** Falls back to sample data when omitted — this is a fresh UI build, not yet wired to real data. */
  entries?: FileEntry[];
  ownerEmail?: string;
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

const SAMPLE_ENTRIES: FileEntry[] = [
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
};

const KIND_ICON: Record<FileKind, { Icon: ComponentType<{ size?: number; style?: CSSProperties }>; color: string }> = {
  folder: { Icon: Folder, color: 'var(--cds-support-info)' },
  pipeline: { Icon: FolderMoveTo, color: 'var(--cds-support-info)' },
  experiment: { Icon: User, color: 'var(--cds-support-info)' },
  dashboard: { Icon: DashboardIcon, color: 'var(--cds-support-info)' },
  file: { Icon: Document, color: 'var(--cds-icon-secondary)' },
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

const TYPE_FILTER_ITEMS = [
  { id: 'all', label: 'All types' },
  { id: 'folder', label: 'Folder' },
  { id: 'pipeline', label: 'Pipeline' },
  { id: 'experiment', label: 'Experiment' },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'file', label: 'File' },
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

export default function FilesTab({ entries = SAMPLE_ENTRIES, ownerEmail = OWNER, onOpenEntry, onCreate, onShare }: FilesTabProps) {
  const [sidebarKey, setSidebarKey] = useState<SidebarKey>('files');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState(TYPE_FILTER_ITEMS[0]);
  const [modifiedFilter, setModifiedFilter] = useState(MODIFIED_FILTER_ITEMS[0]);
  const [favorited, setFavorited] = useState(false);

  // Folder navigation — the path of folders currently drilled into. The last
  // entry is the folder being viewed; everything before it is the breadcrumb
  // trail. Empty stack = root (the owner's personal space).
  const [folderStack, setFolderStack] = useState<Array<{ id: string; name: string }>>([]);
  const currentFolder = folderStack.length ? folderStack[folderStack.length - 1] : null;
  const currentParentId = currentFolder?.id ?? null;
  const ancestors = folderStack.slice(0, -1);

  const navigateToRoot = useCallback(() => { setFolderStack([]); setSearch(''); }, []);
  const navigateToDepth = useCallback((depth: number) => {
    setFolderStack((prev) => prev.slice(0, depth));
    setSearch('');
  }, []);
  const navigateIntoFolder = useCallback((folder: FileEntry) => {
    setFolderStack((prev) => [...prev, { id: folder.id, name: folder.name }]);
    setSearch('');
  }, []);

  // Optimistic entries created inline (e.g. "New folder") — merged ahead of
  // whatever the caller passed in, until a real create round-trip replaces them.
  const [createdEntries, setCreatedEntries] = useState<FileEntry[]>([]);
  const [inlineCreate, setInlineCreate] = useState<{ kind: FileKind; label: string } | null>(null);
  const [inlineName, setInlineName] = useState('');
  const [inlineError, setInlineError] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  const allEntries = useMemo(() => [...createdEntries, ...entries], [createdEntries, entries]);

  // Only what actually lives in the folder currently open — this is what
  // duplicate-name checks and the empty-folder state reason about.
  const folderEntries = useMemo(
    () => allEntries.filter((e) => e.parentId === currentParentId),
    [allEntries, currentParentId],
  );

  const startInlineCreate = useCallback((kind: FileKind, label: string) => {
    setInlineCreate({ kind, label });
    setInlineName('');
    setInlineError('');
  }, []);

  const handleInlineConfirm = useCallback(() => {
    if (!inlineCreate || isCreating) return;
    const name = inlineName.trim();
    if (!name) return;

    const duplicate = folderEntries.some((e) => e.name.toLowerCase() === name.toLowerCase());
    if (duplicate) {
      setInlineError(`A file or folder named "${name}" already exists. Please choose a unique name.`);
      return;
    }

    setIsCreating(true);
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
  }, [inlineCreate, inlineName, isCreating, folderEntries, ownerEmail, currentParentId, onCreate]);

  const handleInlineCancel = useCallback(() => {
    setInlineCreate(null);
    setInlineName('');
    setInlineError('');
  }, []);

  const handleRowOpen = useCallback((e: FileEntry) => {
    if (e.kind === 'folder') { navigateIntoFolder(e); return; }
    onOpenEntry?.(e);
  }, [navigateIntoFolder, onOpenEntry]);

  const filtered = useMemo(() => {
    return folderEntries.filter((e) => {
      const matchSearch = !search || e.name.toLowerCase().includes(search.toLowerCase());
      const matchType = typeFilter.id === 'all' || e.kind === typeFilter.id;
      return matchSearch && matchType;
    });
  }, [folderEntries, search, typeFilter]);

  const byId = useMemo(() => new Map(filtered.map((e) => [e.id, e])), [filtered]);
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
              <Button kind="ghost" size="sm" renderIcon={Chat}>Send feedback</Button>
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
          </div>
        </div>

        <div className={styles.tableWrap}>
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
                        <TableRow {...getRowProps({ row })} key={row.id}>
                          {row.cells.map((cell) => {
                            if (cell.info.header === 'name') {
                              return (
                                <TableCell key={cell.id}>
                                  <button type="button" className={styles.nameCell} onClick={() => handleRowOpen(e)}>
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

          {filtered.length === 0 && !inlineCreate && (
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
    </div>
  );
}
