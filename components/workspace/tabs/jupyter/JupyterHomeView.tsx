// components/workspace/tabs/jupyter/JupyterHomeView.tsx
//
// Notebook artifacts home — mirrors the NodeTab / FilesTab layout
// pattern (homeScroll → homeInner → header → searchRow → tabs →
// table) so Jupyter feels native to the workspace shell rather than
// an inline-iframe outlier.
//
// CRUD is API-mediated:
//   list    GET    /api/notebooks?state=active
//   create  POST   /api/notebooks
//   rename  PATCH  /api/notebooks/:id  body { name }
//   archive DELETE /api/notebooks/:id           (soft)
//   delete  DELETE /api/notebooks/:id?hard=1    (rare, confirms)

'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { MoreHorizontal, Pencil, Archive, ArchiveRestore, Trash2 } from 'lucide-react';
import type { Notebook, NotebookState } from '@/lib/notebooks/types';
import NewNotebookDialog from './NewNotebookDialog';
import styles from './jupyter.module.css';


type HomeTab = 'recents' | 'all' | 'archived';

interface JupyterHomeViewProps {
  userId: string;
  onOpen: (notebook: Notebook) => void;
}

export default function JupyterHomeView({ userId, onOpen }: JupyterHomeViewProps) {
  const [tab, setTab] = useState<HomeTab>('recents');
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState<string>('');
  const [dialogOpen, setDialogOpen] = useState<boolean>(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);

  const stateFor = (t: HomeTab): NotebookState =>
    t === 'archived' ? 'archived' : 'active';

  const refresh = useCallback(async (t: HomeTab) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/notebooks?state=${stateFor(t)}&limit=200`,
        { cache: 'no-store' },
      );
      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      setNotebooks(Array.isArray(body?.notebooks) ? body.notebooks : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'List failed');
      setNotebooks([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(tab); }, [tab, refresh]);

  // Close any open row menu on outside click
  useEffect(() => {
    if (!menuFor) return;
    const onDocClick = () => setMenuFor(null);
    window.addEventListener('click', onDocClick);
    return () => window.removeEventListener('click', onDocClick);
  }, [menuFor]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = notebooks;
    if (q) {
      list = list.filter((n) =>
        n.name.toLowerCase().includes(q) ||
        (n.description ?? '').toLowerCase().includes(q),
      );
    }
    if (tab === 'recents') {
      list = [...list].sort((a, b) => {
        const ax = new Date(a.lastOpenedAt ?? a.updatedAt).getTime();
        const bx = new Date(b.lastOpenedAt ?? b.updatedAt).getTime();
        return bx - ax;
      }).slice(0, 20);
    }
    return list;
  }, [notebooks, search, tab]);

  function handleCreated(nb: Notebook) {
    setDialogOpen(false);
    onOpen(nb);
  }

  async function handleRename(id: string, nextName: string) {
    const trimmed = nextName.trim();
    if (!trimmed) { setRenamingId(null); return; }
    try {
      const res = await fetch(`/api/notebooks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      setNotebooks((curr) => curr.map((n) => (n.id === id ? body.notebook : n)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rename failed');
    } finally {
      setRenamingId(null);
    }
  }

  async function handleArchive(id: string) {
    try {
      const res = await fetch(`/api/notebooks/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      }
      setNotebooks((curr) => curr.filter((n) => n.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Archive failed');
    }
  }

  async function handleUnarchive(id: string) {
    try {
      const res = await fetch(`/api/notebooks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: 'active' }),
      });
      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      setNotebooks((curr) => curr.filter((n) => n.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unarchive failed');
    }
  }

  async function handleHardDelete(id: string) {
    const confirmed = window.confirm(
      'Permanently delete this notebook? The .ipynb file may persist on disk until reconciliation runs.',
    );
    if (!confirmed) return;
    try {
      const res = await fetch(`/api/notebooks/${id}?hard=1`, { method: 'DELETE' });
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      }
      setNotebooks((curr) => curr.filter((n) => n.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  return (
    <div className={styles.homeScroll}>
      <div className={styles.homeInner}>
        {/* ── Header ─────────────────────────────────────────────── */}
        <div className={styles.homeHeader}>
          <div>
            <h1 className={styles.homeTitle}>Welcome to Jupyter</h1>
            <p className={styles.homeSubtitle}>
              Notebooks for analytics, ML and reports.
            </p>
          </div>
        </div>

        {/* ── Search + New row ───────────────────────────────────── */}
        <div className={styles.homeSearchRow}>
          <div className={styles.homeSearchWrap}>
            <span className={styles.homeSearchIcon}>
              <SearchIcon />
            </span>
            <input
              className={styles.homeSearchInput}
              placeholder="Search notebooks…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <span className={styles.homeOr}>OR</span>
          <button
            className={styles.homeNewBtn}
            type="button"
            onClick={() => setDialogOpen(true)}
          >
            + New notebook
          </button>
        </div>

        {error && (
          <div className={styles.homeError}>
            <span>{error}</span>
            <button
              type="button"
              className={styles.homeErrorRetry}
              onClick={() => refresh(tab)}
            >
              Retry
            </button>
          </div>
        )}

        {/* ── Tabs ───────────────────────────────────────────────── */}
        <div className={styles.homeTabs}>
          {(['recents', 'all', 'archived'] as HomeTab[]).map((t) => (
            <button
              key={t}
              type="button"
              className={`${styles.homeTab} ${tab === t ? styles.homeTabActive : ''}`}
              onClick={() => setTab(t)}
            >
              {tabLabel(t)}
            </button>
          ))}
        </div>

        {/* ── Table ──────────────────────────────────────────────── */}
        <div className={styles.homeTable}>
          <div className={styles.homeTableHead}>
            <span>Notebook</span>
            <span>Creator</span>
            <span>Last modified</span>
          </div>

          {loading ? (
            <div className={styles.loadingState}>
              <div className={styles.spinner} /> Loading…
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState tab={tab} hasSearch={!!search.trim()} onNew={() => setDialogOpen(true)} />
          ) : (
            filtered.map((nb) => (
              <NotebookRow
                key={nb.id}
                notebook={nb}
                viewerUserId={userId}
                menuOpen={menuFor === nb.id}
                renaming={renamingId === nb.id}
                onOpen={() => onOpen(nb)}
                onMenuToggle={(e) => {
                  e.stopPropagation();
                  setMenuFor((curr) => (curr === nb.id ? null : nb.id));
                }}
                onRenameStart={() => { setRenamingId(nb.id); setMenuFor(null); }}
                onRenameSubmit={(name) => handleRename(nb.id, name)}
                onRenameCancel={() => setRenamingId(null)}
                onArchive={() => { handleArchive(nb.id); setMenuFor(null); }}
                onUnarchive={() => { handleUnarchive(nb.id); setMenuFor(null); }}
                onHardDelete={() => { handleHardDelete(nb.id); setMenuFor(null); }}
              />
            ))
          )}
        </div>
      </div>

      {dialogOpen && (
        <NewNotebookDialog
          userId={userId}
          onClose={() => setDialogOpen(false)}
          onCreated={handleCreated}
        />
      )}
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// Row + sub-components
// ─────────────────────────────────────────────────────────────────

interface NotebookRowProps {
  notebook: Notebook;
  /** Clerk user_id of the current viewer — used to render "You" vs
   *  another teammate as the artifact creator. */
  viewerUserId: string;
  menuOpen: boolean;
  renaming: boolean;
  onOpen: () => void;
  onMenuToggle: (e: React.MouseEvent) => void;
  onRenameStart: () => void;
  onRenameSubmit: (name: string) => void;
  onRenameCancel: () => void;
  onArchive: () => void;
  onUnarchive: () => void;
  onHardDelete: () => void;
}

function NotebookRow({
  notebook, viewerUserId, menuOpen, renaming,
  onOpen, onMenuToggle,
  onRenameStart, onRenameSubmit, onRenameCancel,
  onArchive, onUnarchive, onHardDelete,
}: NotebookRowProps) {
  const isArchived = notebook.state === 'archived';
  // The creator label gracefully degrades: "You" when the viewer is the
  // creator (most common case), "Teammate" for everyone else (we don't
  // resolve the Clerk user_id → display name client-side; that's
  // workspace-members territory and adds a fetch we don't need yet).
  const creatorLabel = !notebook.createdBy
    ? '—'
    : notebook.createdBy === viewerUserId ? 'You' : 'Teammate';
  const modifiedIso = notebook.lastOpenedAt ?? notebook.updatedAt;

  return (
    <div
      className={isArchived ? `${styles.notebookRow} ${styles.notebookRowArchived}` : styles.notebookRow}
      onClick={renaming ? undefined : onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (renaming) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); }
      }}
    >
      <div className={styles.notebookCell}>
        <span className={styles.notebookIcon}>
          <img src="/logos/jupyter.svg" alt="" width={18} height={18} />
        </span>
        <div className={styles.notebookInfo}>
          {renaming ? (
            <RenameInput
              initial={notebook.name}
              onSubmit={onRenameSubmit}
              onCancel={onRenameCancel}
            />
          ) : (
            <div className={styles.notebookName} title={notebook.name}>{notebook.name}</div>
          )}
          {notebook.description && (
            <div className={styles.notebookMeta} title={notebook.description}>
              {notebook.description}
            </div>
          )}
        </div>
      </div>
      <span className={styles.notebookCellMuted}>{creatorLabel}</span>
      <div className={styles.notebookActionsCell}>
        <span className={styles.notebookCellMuted}>{formatRelative(modifiedIso)}</span>
        <button
          type="button"
          className={styles.notebookActionBtn}
          aria-label="Notebook actions"
          onClick={onMenuToggle}
        >
          <MoreHorizontal size={16} />
        </button>
      </div>

      {menuOpen && (
        <div className={styles.notebookMenu} onClick={(e) => e.stopPropagation()}>
          {!isArchived && (
            <button type="button" className={styles.notebookMenuItem} onClick={onRenameStart}>
              <Pencil size={13} /> Rename
            </button>
          )}
          {isArchived ? (
            <button type="button" className={styles.notebookMenuItem} onClick={onUnarchive}>
              <ArchiveRestore size={13} /> Restore
            </button>
          ) : (
            <button type="button" className={styles.notebookMenuItem} onClick={onArchive}>
              <Archive size={13} /> Archive
            </button>
          )}
          <button type="button" className={styles.notebookMenuItemDanger} onClick={onHardDelete}>
            <Trash2 size={13} /> Delete permanently
          </button>
        </div>
      )}
    </div>
  );
}


function RenameInput({
  initial, onSubmit, onCancel,
}: { initial: string; onSubmit: (v: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(initial);
  const ref = React.useRef<HTMLInputElement | null>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  return (
    <input
      ref={ref}
      className={styles.notebookRenameInput}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => {
        if (value.trim() && value.trim() !== initial) onSubmit(value);
        else onCancel();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSubmit(value);
        if (e.key === 'Escape') onCancel();
      }}
    />
  );
}


function EmptyState({
  tab, hasSearch, onNew,
}: { tab: HomeTab; hasSearch: boolean; onNew: () => void }) {
  if (hasSearch) {
    return (
      <div className={styles.homeTableEmpty}>
        <EmptyTableIcon />
        <span className={styles.homeTableEmptyText}>No notebooks match</span>
        <span className={styles.homeTableEmptyHint}>Try a different search.</span>
      </div>
    );
  }
  if (tab === 'archived') {
    return (
      <div className={styles.homeTableEmpty}>
        <EmptyTableIcon />
        <span className={styles.homeTableEmptyText}>No archived notebooks</span>
        <span className={styles.homeTableEmptyHint}>Notebooks you archive land here.</span>
      </div>
    );
  }
  return (
    <div className={styles.homeTableEmpty}>
      <EmptyTableIcon />
      <span className={styles.homeTableEmptyText}>No notebooks yet</span>
      <span className={styles.homeTableEmptyHint}>
        Create your first notebook to start exploring data.
      </span>
      <button
        type="button"
        className={styles.stateAction}
        onClick={onNew}
        style={{ marginTop: 8 }}
      >
        + New notebook
      </button>
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// Inline SVG icons (no extra deps; matches NodeTab/FilesTab style)
// ─────────────────────────────────────────────────────────────────

function SearchIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="7" cy="7" r="5" />
      <path d="M11 11l3 3" />
    </svg>
  );
}

function EmptyTableIcon() {
  return (
    <svg
      className={styles.homeTableEmptyIcon}
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
    >
      <rect x="6" y="8" width="36" height="32" rx="3" />
      <path d="M6 16h36" />
      <path d="M14 24h20M14 30h14M14 36h8" />
    </svg>
  );
}


// ─────────────────────────────────────────────────────────────────
// Formatting
// ─────────────────────────────────────────────────────────────────

function tabLabel(t: HomeTab): string {
  return ({ recents: 'Recents', all: 'All', archived: 'Archived' } as const)[t];
}

function formatRelative(iso: string | null): string {
  if (!iso) return 'Never opened';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 'Recently';
  const diff = Math.max(0, Date.now() - then);
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}
