// components/sources/explore/ExploreSource.tsx
// "Explore source" tab — 3-panel Foundry layout
// Left: folder/path selector | Center: resource preview table | Right: SyncPanel
// Resources load asynchronously; skeletons shown while connecting

'use client';

import React, { useState, useMemo } from 'react';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import SyncPanel from './SyncPanel';

// ============================================================================
// TYPES (exported for reuse)
// ============================================================================

export interface SourceResource {
  id: string;
  name: string;
  path: string;
  size: string;
  lastUpdated: string;
  type: 'table' | 'file' | 'folder' | 'page' | 'channel' | 'label';
}

interface ExploreSourceProps {
  serviceName: string;
  resources: SourceResource[];
  isLoading: boolean;
  outputFolder: string | null;
  onCreateSync: (resourceIds: string[]) => void;
  isSyncing: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ExploreSource({
  serviceName,
  resources,
  isLoading,
  outputFolder,
  onCreateSync,
  isSyncing,
}: ExploreSourceProps) {
  const [filter, setFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sortField, setSortField] = useState<'name' | 'path' | 'size' | 'lastUpdated'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Filter + sort
  const filtered = useMemo(() => {
    let list = resources;
    if (filter.trim()) {
      const q = filter.toLowerCase();
      list = list.filter(r => r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q));
    }
    return [...list].sort((a, b) => {
      const va = a[sortField];
      const vb = b[sortField];
      return sortDir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
    });
  }, [resources, filter, sortField, sortDir]);

  const selectedResources = useMemo(
    () => resources.filter(r => selectedIds.has(r.id)),
    [resources, selectedIds]
  );

  const toggleSort = (field: typeof sortField) => {
    if (sortField === field) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortField(field); setSortDir('asc'); }
  };

  const toggleResource = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const removeResource = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const handleCreateSync = () => {
    onCreateSync(Array.from(selectedIds));
  };

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div className={styles.expLayout}>
      {/* ══ LEFT SIDEBAR ══ */}
      <aside className={styles.expLeftSidebar}>
        <h4 className={styles.expLeftTitle}>Explorar este source</h4>
        <p className={styles.expLeftDesc}>
          Estás previsualizando recursos del sistema remoto que aún no han sido sincronizados.
          Añade los archivos deseados a un sync para importarlos.
        </p>

        <div className={styles.expFolderSection}>
          <div className={styles.expFolderLabel}>
            <span className={styles.expFolderNumber}>1</span>
            <span>Seleccionar carpeta</span>
          </div>
          <div className={styles.expFolderInput}>
            <input type="text" value="/" readOnly className={styles.expFolderPath} />
            <span className={styles.expFolderCheck}>✓</span>
          </div>
          <div className={styles.expFolderTree}>
            <div className={styles.expFolderTreeItem + ' ' + styles.expFolderTreeItemActive}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className={styles.expFolderTreeIcon}>
                <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/>
              </svg>
              <span>/</span>
            </div>
          </div>
        </div>
      </aside>

      {/* ══ CENTER PREVIEW ══ */}
      <main className={styles.expCenter}>
        <div className={styles.expPreviewHeader}>
          <div className={styles.expPreviewLabel}>
            <span className={styles.expPreviewNumber}>2</span>
            <span className={styles.expPreviewTitle}>Preview</span>
          </div>
          <div className={styles.expPreviewActions}>
            <span className={styles.expPreviewMeta}>
              Create a sync with <span className={styles.expPreviewBadge}>📁 root</span> and <span className={styles.expPreviewBadge}>🔽 0 filters</span>
            </span>
            <button
              className={styles.expAddSyncBtn}
              onClick={() => {
                // Select all visible resources
                const allIds = new Set(filtered.map(r => r.id));
                setSelectedIds(allIds);
              }}
            >
              Add sync →
            </button>
          </div>
        </div>

        {/* Filter bar */}
        <div className={styles.expFilterBar}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
          </svg>
          <input
            type="text"
            placeholder="Filter files..."
            value={filter}
            onChange={e => setFilter(e.target.value)}
            className={styles.expFilterInput}
          />
        </div>

        {/* Table */}
        <div className={styles.expTable}>
          <div className={styles.expTableHead}>
            <span className={styles.expColAdd}></span>
            <button className={styles.expColName} onClick={() => toggleSort('name')}>
              NAME {sortField === 'name' && (sortDir === 'asc' ? '▲' : '▼')}
            </button>
            <button className={styles.expColPath} onClick={() => toggleSort('path')}>
              PATH {sortField === 'path' && (sortDir === 'asc' ? '▲' : '▼')}
            </button>
            <button className={styles.expColSize} onClick={() => toggleSort('size')}>
              SIZE {sortField === 'size' && (sortDir === 'asc' ? '▲' : '▼')}
            </button>
            <button className={styles.expColUpdated} onClick={() => toggleSort('lastUpdated')}>
              LAST UPDATED {sortField === 'lastUpdated' && (sortDir === 'asc' ? '▲' : '▼')}
            </button>
          </div>

          {isLoading ? (
            /* ── Skeleton rows ── */
            Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className={styles.expTableRow}>
                <span className={styles.expColAdd} />
                <span className={styles.expColName}><span className={styles.expSkeleton} style={{ width: `${60 + Math.random() * 80}px` }} /></span>
                <span className={styles.expColPath}><span className={styles.expSkeleton} style={{ width: `${80 + Math.random() * 60}px` }} /></span>
                <span className={styles.expColSize}><span className={styles.expSkeleton} style={{ width: '40px' }} /></span>
                <span className={styles.expColUpdated}><span className={styles.expSkeleton} style={{ width: '100px' }} /></span>
              </div>
            ))
          ) : filtered.length === 0 ? (
            <div className={styles.expTableEmpty}>
              {resources.length === 0
                ? 'Conectando al source… Los recursos aparecerán aquí.'
                : 'No se encontraron recursos con ese filtro.'
              }
            </div>
          ) : (
            filtered.map(resource => {
              const isSelected = selectedIds.has(resource.id);
              return (
                <div
                  key={resource.id}
                  className={`${styles.expTableRow} ${isSelected ? styles.expTableRowSelected : ''}`}
                >
                  <span className={styles.expColAdd}>
                    <button
                      className={`${styles.expAddBtn} ${isSelected ? styles.expAddBtnActive : ''}`}
                      onClick={() => toggleResource(resource.id)}
                      title={isSelected ? 'Quitar del sync' : 'Añadir al sync'}
                    >
                      {isSelected ? (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      ) : (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <circle cx="12" cy="12" r="10" />
                          <line x1="12" y1="8" x2="12" y2="16" />
                          <line x1="8" y1="12" x2="16" y2="12" />
                        </svg>
                      )}
                    </button>
                  </span>
                  <span className={styles.expColName}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={styles.expResourceIcon}>
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                    </svg>
                    <span>{resource.name}</span>
                  </span>
                  <span className={styles.expColPath}>{resource.path}</span>
                  <span className={styles.expColSize}>{resource.size}</span>
                  <span className={styles.expColUpdated}>{resource.lastUpdated}</span>
                </div>
              );
            })
          )}
        </div>
      </main>

      {/* ══ RIGHT PANEL ══ */}
      <SyncPanel
        selectedResources={selectedResources}
        outputFolder={outputFolder}
        onRemoveResource={removeResource}
        onCreateSync={handleCreateSync}
        isSyncing={isSyncing}
      />
    </div>
  );
}