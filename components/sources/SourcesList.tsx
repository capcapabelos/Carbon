// components/sources/SourcesList.tsx
// Table of user's connected sources — Palantir Foundry style
// Filter sidebar + sortable table with Name, Sync Count, Connection type, Actions, Favorite

'use client';

import React, { useState, useMemo } from 'react';
import Image from 'next/image';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import { SearchIcon, StarIcon, MoreDotsIcon, SyncIcon, PlusIcon } from './Icons';
import type { ConnectedSource } from './ConnectionOverview';

// ============================================================================
// TYPES
// ============================================================================

interface SourcesListProps {
  sources: ConnectedSource[];
  onNewSource: () => void;
  onSelectSource: (source: ConnectedSource) => void;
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
  onDisconnect,
  onToggleFavorite,
  onConfigureTables,
  onOpenContentSelector,
}: SourcesListProps) {
  const [searchName, setSearchName] = useState('');
  const [searchType, setSearchType] = useState('');
  const [sortField, setSortField] = useState<'name' | 'syncCount'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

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
                  <span className={styles.sourceRowName}>{source.name}</span>
                  <span className={styles.sourceRowType}>{source.type}</span>
                </div>
              </button>

              {/* Sync count */}
              <span className={styles.sourcesColSync}>
                <SyncIcon size={12} />
                <span>{source.syncCount}</span>
                <span className={styles.syncLabel}>
                  {source.syncCount === 1 ? '1 sync' : `${source.syncCount} syncs`}
                </span>
              </span>

              {/* Connection type */}
              <span className={styles.sourcesColType}>
                <span className={styles.connectionTypeBadge}>{source.connectionType}</span>
              </span>

              {/* Actions */}
              <span className={styles.sourcesColActions}>
                <button className={styles.dotsBtn} onClick={(e) => e.stopPropagation()}>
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
    </div>
  );
}