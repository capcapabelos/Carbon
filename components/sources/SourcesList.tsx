// components/sources/SourcesList.tsx
// Table of user's connected sources — Palantir Foundry style
// Filter sidebar + sortable table with Name, Sync Count, Connection type, Actions, Favorite

'use client';

import React, { useState, useMemo, useCallback } from 'react';
import Image from 'next/image';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { SearchIcon, StarIcon, MoreDotsIcon, SyncIcon, PlusIcon } from './Icons';
import type { ConnectedSource } from './ConnectionOverview';
import SourceRowMenu from './SourceRowMenu';
import MoveSourceToTrashModal from './MoveSourceToTrashModal';

// ============================================================================
// TYPES
// ============================================================================

interface SourcesListProps {
  sources: ConnectedSource[];
  onNewSource: () => void;
  onSelectSource: (source: ConnectedSource) => void;
  /**
   * Triggered by the row menu "Edit" action. Same destination as
   * onSelectSource but lands directly on Connection settings instead of
   * Overview. Falls back to onSelectSource if not provided.
   */
  onEditSource?: (source: ConnectedSource) => void;
  /**
   * Triggered by the row menu "Remove" action. Soft-trashes the source's
   * filesystem entry — reversible from Project & Files trash. The actual
   * destructive disconnect happens later, when the user permanently
   * deletes the source from trash. Async-aware: the modal awaits this
   * promise and shows an inline error on failure.
   */
  onMoveToTrash?: (source: ConnectedSource) => Promise<void>;
  /**
   * Permanent disconnect (orphan datasets/syncs, delete credential).
   * Currently invoked from Project & Files trash, NOT from this list.
   * Kept here so the prop signature stays compatible with parents that
   * also wire the destructive flow.
   */
  onDisconnect?: (source: ConnectedSource) => void;
  onToggleFavorite?: (sourceId: string) => void;
  onConfigureTables?: (source: ConnectedSource) => void;
  onOpenContentSelector?: (source: ConnectedSource) => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function SourcesList({
  sources,
  onNewSource,
  onSelectSource,
  onEditSource,
  onMoveToTrash,
  onDisconnect,
  onToggleFavorite,
  onConfigureTables,
  onOpenContentSelector,
}: SourcesListProps) {
  const [searchName, setSearchName] = useState('');
  const [searchType, setSearchType] = useState('');
  const [sortField, setSortField] = useState<'name' | 'syncCount'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // ── Row action menu state ──
  // Holds the source whose menu is open + the trigger button rect used to
  // anchor the floating menu. `null` means no menu is currently open.
  const [openMenu, setOpenMenu] = useState<{ source: ConnectedSource; anchor: DOMRect } | null>(null);

  // ── Remove confirmation modal state ──
  // Decoupled from the row menu so the menu can close as soon as the user
  // picks "Remove source" while the modal stays mounted on top.
  const [removeTarget, setRemoveTarget] = useState<ConnectedSource | null>(null);

  const handleOpenMenu = useCallback((e: React.MouseEvent<HTMLButtonElement>, source: ConnectedSource) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    setOpenMenu(prev => (prev?.source.id === source.id ? null : { source, anchor: rect }));
  }, []);

  const closeMenu = useCallback(() => setOpenMenu(null), []);

  const filtered = useMemo(() => {
    return sources.filter(s => {
      const matchName = !searchName || s.name.toLowerCase().includes(searchName.toLowerCase());
      const matchType = !searchType || s.type.toLowerCase().includes(searchType.toLowerCase());
      return matchName && matchType;
    }).sort((a, b) => {
      if (sortField === 'name') {
        return sortDir === 'asc'
          ? a.name.localeCompare(b.name)
          : b.name.localeCompare(a.name);
      }
      return sortDir === 'asc'
        ? a.syncCount - b.syncCount
        : b.syncCount - a.syncCount;
    });
  }, [sources, searchName, searchType, sortField, sortDir]);

  const toggleSort = (field: 'name' | 'syncCount') => {
    if (sortField === field) {
      setSortDir(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  // ── EMPTY STATE ──
  if (sources.length === 0) {
    return (
      <div className={styles.sourcesEmptyContainer}>
        <div className={styles.sourcesEmptyContent}>
          <div className={styles.sourcesEmptyIcon}>
            <SyncIcon size={32} />
          </div>
          <h3 className={styles.sourcesEmptyTitle}>No hay sources configurados</h3>
          <p className={styles.sourcesEmptyDesc}>
            Conecta tu primer source para sincronizar datos con la plataforma.
            Soportamos bases de datos, APIs REST, servicios cloud y más.
          </p>
          <button className={styles.ctaBtn} onClick={onNewSource}>
            <PlusIcon size={14} />
            New source
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.sourcesContainer}>
      <div className={styles.sourcesLayout}>
        {/* ── FILTER SIDEBAR ── */}
        <aside className={styles.sourcesSidebar}>
          <span className={styles.filterTitle}>Filtrar por</span>

          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Nombre</label>
            <div className={styles.filterInputWrap}>
              <SearchIcon size={13} />
              <input
                type="text"
                placeholder="Buscar por nombre…"
                value={searchName}
                onChange={e => setSearchName(e.target.value)}
                className={styles.filterInput}
              />
            </div>
          </div>

          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Tipo</label>
            <div className={styles.filterInputWrap}>
              <SearchIcon size={13} />
              <input
                type="text"
                placeholder="Buscar tipo…"
                value={searchType}
                onChange={e => setSearchType(e.target.value)}
                className={styles.filterInput}
              />
            </div>
          </div>
        </aside>

        {/* ── TABLE ── */}
        <div className={styles.sourcesTableWrap}>
          <div className={styles.sourcesTableHead}>
            <button
              className={`${styles.sourcesColName} ${styles.sourcesColSortable}`}
              onClick={() => toggleSort('name')}
            >
              Nombre {sortField === 'name' && (sortDir === 'asc' ? '↑' : '↓')}
            </button>
            <button
              className={`${styles.sourcesColSync} ${styles.sourcesColSortable}`}
              onClick={() => toggleSort('syncCount')}
            >
              Sync Count {sortField === 'syncCount' && (sortDir === 'asc' ? '↑' : '↓')}
            </button>
            <span className={styles.sourcesColType}>Tipo de conexión</span>
            <span className={styles.sourcesColActions}>Acciones</span>
            <span className={styles.sourcesColFav}>Favorito</span>
          </div>

          {filtered.map(source => (
            <div key={source.id} className={styles.sourcesTableRow}>
              {/* Name + logo */}
              <button
                className={styles.sourcesColName}
                onClick={() => onSelectSource(source)}
              >
                <div className={styles.sourceRowLogo}>
                  <Image src={source.logo} alt={source.name} fill style={{ objectFit: 'contain', transform: source.id === 'azure' ? 'scale(2.2)' : undefined }} />
                </div>
                <div className={styles.sourceRowInfo}>
                  <span className={styles.sourceRowName}>
                    {source.name}
                    {source.trashed && (
                      <span
                        className={styles.trashedBadge}
                        title="This source's filesystem entry is in Project & Files trash. Restore it from there to bring it back."
                      >
                        Trashed
                      </span>
                    )}
                  </span>
                  <span className={styles.sourceRowType}>{source.type}</span>
                </div>
              </button>

              {/* Sync count */}
              <span className={styles.sourcesColSync}>
                <SyncIcon size={12} />
                <span className={styles.syncLabel}>
                  {source.syncCount === 0
                    ? 'No syncs'
                    : source.syncCount === 1
                      ? '1 sync'
                      : `${source.syncCount} syncs`}
                </span>
              </span>

              {/* Connection type */}
              <span className={styles.sourcesColType}>
                <span className={styles.connectionTypeBadge}>{source.connectionType}</span>
              </span>

              {/* Actions */}
              <span className={styles.sourcesColActions}>
                <button
                  className={styles.dotsBtn}
                  onClick={(e) => handleOpenMenu(e, source)}
                  aria-haspopup="menu"
                  aria-expanded={openMenu?.source.id === source.id}
                >
                  <MoreDotsIcon size={14} />
                </button>
              </span>

              {/* Favorite */}
              <span className={styles.sourcesColFav}>
                <button
                  className={`${styles.favBtn} ${source.isFavorite ? styles.favBtnActive : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleFavorite?.(source.id);
                  }}
                >
                  <StarIcon size={14} filled={source.isFavorite} />
                </button>
              </span>
            </div>
          ))}

          {filtered.length === 0 && sources.length > 0 && (
            <div className={styles.sourcesNoResults}>
              No se encontraron sources con esos filtros.
            </div>
          )}
        </div>
      </div>

      {/* Row action menu — anchored to the trigger button, portal-rendered.
          When the source is already in trash, the "Move to trash" item is
          replaced by a static "Already in trash" hint via the `trashed`
          prop — re-trashing makes no sense, the destructive permanent
          delete lives in the project trash UI. */}
      {openMenu && (
        <SourceRowMenu
          anchor={openMenu.anchor}
          trashed={openMenu.source.trashed}
          onEdit={() => {
            // Deep-link straight to Connection settings. Fallback to the
            // generic select handler if the parent didn't provide one.
            (onEditSource ?? onSelectSource)(openMenu.source);
          }}
          onRemove={() => {
            // Open the destructive-confirm modal. The menu closes itself
            // via SourceRowMenu's onClose; the modal lives in its own state.
            setRemoveTarget(openMenu.source);
          }}
          onClose={closeMenu}
        />
      )}

      {/* Soft-trash modal — reversible move to project trash. The actual
          destructive disconnect (orphan datasets/syncs + delete credential)
          happens later, when the user permanently deletes the source from
          Project & Files trash. */}
      {removeTarget && (
        <MoveSourceToTrashModal
          sourceName={removeTarget.name}
          onCancel={() => setRemoveTarget(null)}
          onConfirm={async () => {
            if (!onMoveToTrash) {
              setRemoveTarget(null);
              return;
            }
            // onMoveToTrash throws on failure (see IntegracionesClient).
            // The modal catches the throw, renders an inline error, and
            // re-arms its submit button. We only close on success.
            await onMoveToTrash(removeTarget);
            setRemoveTarget(null);
          }}
        />
      )}
    </div>
  );
}