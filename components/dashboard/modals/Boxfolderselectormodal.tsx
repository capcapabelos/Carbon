// components/dashboard/modals/BoxFolderSelectorModal.tsx
/**
 * Box File Browser Modal
 *
 * Navigable file browser — browse folders, select files/folders individually.
 *
 * Features:
 * - Breadcrumb navigation with click-to-jump
 * - Folder drill-down (click folder → navigate into it)
 * - Individual file and folder selection (checkboxes)
 * - Select-all for current view
 * - Search/filter within current folder
 * - Selection summary bar with aggregated stats
 * - Inline ingestion with per-item results
 *
 * v2.0: Navigable file browser replacing flat folder list
 */

'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import styles from '@/styles/modals/BoxFolderSelectorModal.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface BoxItem {
  id: string;
  type: 'file' | 'folder';
  name: string;
  size: number;
  extension: string;
  modified_at: string;
  created_at: string;
  item_count?: number;
  extractable?: boolean;
}

interface BreadcrumbEntry {
  id: string;
  name: string;
}

interface FolderContents {
  folderId: string;
  folderName: string;
  path: BreadcrumbEntry[];
  folders: BoxItem[];
  files: BoxItem[];
  totalItems: number;
}

interface SelectedItem {
  id: string;
  type: 'file' | 'folder';
  name: string;
  size?: number;
  extension?: string;
  modified_at?: string;
  created_at?: string;
}

interface ItemResult {
  id: string;
  type: string;
  name: string;
  filesIngested: number;
  errors: number;
}

interface BoxFolderSelectorModalProps {
  userId: string;
  onClose: () => void;
  onSyncStarted?: (itemCount: number, fileCount: number) => void;
}

// ============================================================================
// HELPERS
// ============================================================================

function formatFileSize(bytes: number): string {
  if (!bytes || bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let size = bytes;
  while (size >= 1024 && idx < units.length - 1) {
    size /= 1024;
    idx++;
  }
  return `${size.toFixed(1)} ${units[idx]}`;
}

function getFileIcon(ext: string, type: 'file' | 'folder'): string {
  if (type === 'folder') return '📁';
  const docExts = ['pdf', 'doc', 'docx', 'txt', 'md', 'rtf', 'odt'];
  const imgExts = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'ico'];
  const sheetExts = ['csv', 'xlsx', 'xls', 'tsv', 'ods'];
  const codeExts = ['js', 'ts', 'py', 'rb', 'java', 'go', 'rs', 'css', 'html', 'json', 'xml', 'yaml', 'yml', 'sh'];
  const slideExts = ['ppt', 'pptx', 'odp'];
  const videoExts = ['mp4', 'mov', 'avi', 'mkv', 'webm'];
  const audioExts = ['mp3', 'wav', 'flac', 'aac', 'ogg'];
  const archiveExts = ['zip', 'tar', 'gz', 'rar', '7z'];

  const e = ext.toLowerCase();
  if (docExts.includes(e)) return '📄';
  if (e === 'pdf') return '📕';
  if (imgExts.includes(e)) return '🖼️';
  if (sheetExts.includes(e)) return '📊';
  if (codeExts.includes(e)) return '💻';
  if (slideExts.includes(e)) return '📽️';
  if (videoExts.includes(e)) return '🎬';
  if (audioExts.includes(e)) return '🎵';
  if (archiveExts.includes(e)) return '🗜️';
  return '📄';
}

function formatDate(dateStr: string): string {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr);
    return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return dateStr.split('T')[0] || '';
  }
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function BoxFolderSelectorModal({
  userId,
  onClose,
  onSyncStarted,
}: BoxFolderSelectorModalProps) {
  // ── Navigation state ──
  const [currentFolderId, setCurrentFolderId] = useState('0');
  const [folderContents, setFolderContents] = useState<FolderContents | null>(null);
  const [navigationHistory, setNavigationHistory] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  // ── Selection state (persisted across navigation) ──
  const [selectedItems, setSelectedItems] = useState<Map<string, SelectedItem>>(new Map());

  // ── UI state ──
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'empty' | 'error' | 'expired'>('loading');
  const [ingestionResults, setIngestionResults] = useState<ItemResult[] | null>(null);

  const listRef = useRef<HTMLDivElement>(null);
  const MAX_SELECTION = 200;

  // ══════════════════════════════════════════════════════════════════════════
  // FETCH FOLDER CONTENTS
  // ══════════════════════════════════════════════════════════════════════════

  const fetchFolder = useCallback(
    async (folderId: string) => {
      try {
        setLoading(true);
        setError(null);
        setSearchQuery('');

        const res = await fetch(
          `/api/integrations/box/folders?userId=${userId}&folderId=${folderId}`,
        );
        const data = await res.json();

        if (res.status === 401) {
          setStatus('expired');
          setError(data.error || 'Box token expired. Please reconnect.');
          setLoading(false);
          return;
        }

        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }

        if (data.status === 'ready') {
          setFolderContents({
            folderId: data.folderId,
            folderName: data.folderName,
            path: data.path || [],
            folders: data.folders || [],
            files: data.files || [],
            totalItems: data.totalItems || 0,
          });
          setStatus(
            data.folders?.length > 0 || data.files?.length > 0 ? 'ready' : 'empty',
          );

          // Restore previous selection from server
          if (data.selectedItems?.length > 0 && selectedItems.size === 0) {
            const restored = new Map<string, SelectedItem>();
            for (const item of data.selectedItems) {
              restored.set(item.id, item);
            }
            setSelectedItems(restored);
          }
        } else {
          setStatus('empty');
        }
      } catch (err: any) {
        console.error('[BoxBrowser] Fetch error:', err);
        setError(err.message || 'Error loading folder');
        setStatus('error');
      } finally {
        setLoading(false);
      }
    },
    [userId, selectedItems.size],
  );

  // Initial load
  useEffect(() => {
    fetchFolder('0');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ══════════════════════════════════════════════════════════════════════════
  // NAVIGATION
  // ══════════════════════════════════════════════════════════════════════════

  const navigateToFolder = useCallback(
    (folderId: string) => {
      setNavigationHistory((prev) => [...prev, currentFolderId]);
      setCurrentFolderId(folderId);
      fetchFolder(folderId);
      // Scroll list to top
      listRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [currentFolderId, fetchFolder],
  );

  const navigateBack = useCallback(() => {
    if (navigationHistory.length === 0) return;
    const prev = navigationHistory[navigationHistory.length - 1];
    setNavigationHistory((h) => h.slice(0, -1));
    setCurrentFolderId(prev);
    fetchFolder(prev);
  }, [navigationHistory, fetchFolder]);

  const navigateToBreadcrumb = useCallback(
    (folderId: string) => {
      if (folderId === currentFolderId) return;
      // Replace history up to this point
      setNavigationHistory([]);
      setCurrentFolderId(folderId);
      fetchFolder(folderId);
    },
    [currentFolderId, fetchFolder],
  );

  // ══════════════════════════════════════════════════════════════════════════
  // SELECTION
  // ══════════════════════════════════════════════════════════════════════════

  const toggleItem = useCallback(
    (item: BoxItem) => {
      setSelectedItems((prev) => {
        const next = new Map(prev);
        if (next.has(item.id)) {
          next.delete(item.id);
        } else if (next.size < MAX_SELECTION) {
          next.set(item.id, {
            id: item.id,
            type: item.type,
            name: item.name,
            size: item.size,
            extension: item.extension,
            modified_at: item.modified_at,
            created_at: item.created_at,
          });
        }
        return next;
      });
    },
    [],
  );

  const selectAllVisible = useCallback(() => {
    if (!folderContents) return;
    const allVisible = [...filteredFolders, ...filteredFiles];
    setSelectedItems((prev) => {
      const next = new Map(prev);
      for (const item of allVisible) {
        if (next.size >= MAX_SELECTION) break;
        if (!next.has(item.id)) {
          next.set(item.id, {
            id: item.id,
            type: item.type,
            name: item.name,
            size: item.size,
            extension: item.extension,
            modified_at: item.modified_at,
            created_at: item.created_at,
          });
        }
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderContents, searchQuery]);

  const deselectAllVisible = useCallback(() => {
    if (!folderContents) return;
    const visibleIds = new Set(
      [...(folderContents.folders || []), ...(folderContents.files || [])].map((i) => i.id),
    );
    setSelectedItems((prev) => {
      const next = new Map(prev);
      for (const id of visibleIds) {
        next.delete(id);
      }
      return next;
    });
  }, [folderContents]);

  const clearSelection = useCallback(() => {
    setSelectedItems(new Map());
  }, []);

  // ══════════════════════════════════════════════════════════════════════════
  // FILTERING
  // ══════════════════════════════════════════════════════════════════════════

  const filteredFolders = useMemo(() => {
    if (!folderContents) return [];
    if (!searchQuery.trim()) return folderContents.folders;
    const q = searchQuery.toLowerCase();
    return folderContents.folders.filter((f) => f.name.toLowerCase().includes(q));
  }, [folderContents, searchQuery]);

  const filteredFiles = useMemo(() => {
    if (!folderContents) return [];
    if (!searchQuery.trim()) return folderContents.files;
    const q = searchQuery.toLowerCase();
    return folderContents.files.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        f.extension.toLowerCase().includes(q),
    );
  }, [folderContents, searchQuery]);

  // ── How many visible items are currently selected? ──
  const visibleSelectedCount = useMemo(() => {
    const all = [...filteredFolders, ...filteredFiles];
    return all.filter((i) => selectedItems.has(i.id)).length;
  }, [filteredFolders, filteredFiles, selectedItems]);

  const allVisibleSelected = useMemo(() => {
    const all = [...filteredFolders, ...filteredFiles];
    return all.length > 0 && all.every((i) => selectedItems.has(i.id));
  }, [filteredFolders, filteredFiles, selectedItems]);

  // ══════════════════════════════════════════════════════════════════════════
  // SELECTION STATS
  // ══════════════════════════════════════════════════════════════════════════

  const selectionStats = useMemo(() => {
    let totalSize = 0;
    let fileCount = 0;
    let folderCount = 0;
    for (const item of selectedItems.values()) {
      if (item.type === 'file') {
        fileCount++;
        totalSize += item.size || 0;
      } else {
        folderCount++;
      }
    }
    return { fileCount, folderCount, totalSize, total: selectedItems.size };
  }, [selectedItems]);

  // ══════════════════════════════════════════════════════════════════════════
  // SAVE / INGEST
  // ══════════════════════════════════════════════════════════════════════════

  const handleSave = async () => {
    if (selectedItems.size === 0) return;
    setSaving(true);
    setError(null);
    setIngestionResults(null);

    try {
      const res = await fetch('/api/integrations/box/folders', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          selectedItems: Array.from(selectedItems.values()),
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Ingestion failed');
      }

      setIngestionResults(data.itemResults || []);
      onSyncStarted?.(selectedItems.size, data.totalFilesIngested || 0);
    } catch (err: any) {
      setError(err.message || 'Error saving selection');
    } finally {
      setSaving(false);
    }
  };

  // ══════════════════════════════════════════════════════════════════════════
  // REFRESH
  // ══════════════════════════════════════════════════════════════════════════

  const handleRefresh = async () => {
    try {
      await fetch('/api/integrations/box/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, folderId: currentFolderId }),
      });
      fetchFolder(currentFolderId);
    } catch {
      // ignore
    }
  };

  // ══════════════════════════════════════════════════════════════════════════
  // RENDER: INGESTION RESULTS
  // ══════════════════════════════════════════════════════════════════════════

  if (ingestionResults) {
    const totalFiles = ingestionResults.reduce((s, r) => s + r.filesIngested, 0);
    const totalErrors = ingestionResults.reduce((s, r) => s + r.errors, 0);

    return (
      <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && onClose()}>
        <div className={styles.modal}>
          <div className={styles.header}>
            <div>
              <h2 className={styles.title}>
                <span className={styles.titleIcon}>✅</span>
                Contenido aprendido
              </h2>
              <p className={styles.subtitle}>
                Box ha sido incorporado a la base de conocimiento.
              </p>
            </div>
            <button onClick={onClose} className={styles.closeBtn}>✕</button>
          </div>

          <div className={styles.resultsBody}>
            <div className={styles.resultsSummary}>
              <div className={styles.resultStat}>
                <span className={styles.resultNumber}>{totalFiles}</span>
                <span className={styles.resultLabel}>archivos aprendidos</span>
              </div>
              <div className={styles.resultStat}>
                <span className={styles.resultNumber}>{ingestionResults.length}</span>
                <span className={styles.resultLabel}>items procesados</span>
              </div>
              {totalErrors > 0 && (
                <div className={styles.resultStat}>
                  <span className={`${styles.resultNumber} ${styles.resultError}`}>
                    {totalErrors}
                  </span>
                  <span className={styles.resultLabel}>errores</span>
                </div>
              )}
            </div>

            <div className={styles.resultsList}>
              {ingestionResults.map((r) => (
                <div key={r.id} className={styles.resultRow}>
                  <span className={styles.resultFolderIcon}>
                    {r.type === 'folder' ? '📁' : '📄'}
                  </span>
                  <span className={styles.resultFolderName}>{r.name}</span>
                  <span className={styles.resultFiles}>
                    {r.filesIngested} archivo{r.filesIngested !== 1 ? 's' : ''}
                  </span>
                  {r.errors > 0 && (
                    <span className={styles.resultErrorBadge}>
                      {r.errors} error{r.errors > 1 ? 'es' : ''}
                    </span>
                  )}
                </div>
              ))}
            </div>

            <div className={styles.footer}>
              <button onClick={onClose} className={styles.doneBtn}>
                Listo
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════════════════
  // RENDER: MAIN FILE BROWSER
  // ══════════════════════════════════════════════════════════════════════════

  const isRoot = currentFolderId === '0';
  const breadcrumbs: BreadcrumbEntry[] = [
    { id: '0', name: 'Box' },
    ...(folderContents?.path || []),
  ];

  return (
    <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={styles.modal}>
        {/* ── Header ── */}
        <div className={styles.header}>
          <div>
            <h2 className={styles.title}>
              <span className={styles.titleIcon}>📦</span>
              Explorador — Box
            </h2>
            <p className={styles.subtitle}>
              Navega y selecciona archivos o carpetas para aprender.
            </p>
          </div>
          <button onClick={onClose} className={styles.closeBtn}>✕</button>
        </div>

        {/* ── Breadcrumb Navigation ── */}
        {status === 'ready' && (
          <div className={styles.breadcrumbBar}>
            {!isRoot && (
              <button
                onClick={navigateBack}
                className={styles.backBtn}
                title="Atrás"
              >
                ←
              </button>
            )}
            <div className={styles.breadcrumbs}>
              {breadcrumbs.map((crumb, i) => {
                const isLast = i === breadcrumbs.length - 1;
                return (
                  <React.Fragment key={crumb.id}>
                    {i > 0 && <span className={styles.breadcrumbSep}>/</span>}
                    <button
                      className={[
                        styles.breadcrumbItem,
                        isLast ? styles.breadcrumbCurrent : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => !isLast && navigateToBreadcrumb(crumb.id)}
                      disabled={isLast}
                    >
                      {i === 0 ? '📦' : '📁'} {crumb.name}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}

        {/* ── Loading ── */}
        {loading && (
          <div className={styles.discoveryLoading}>
            <div className={styles.spinner} />
            <p className={styles.discoveryText}>Cargando carpeta…</p>
          </div>
        )}

        {/* ── Error ── */}
        {error && !loading && status !== 'expired' && (
          <div className={styles.errorBanner}>
            <span>⚠️</span> {error}
            <button onClick={() => fetchFolder(currentFolderId)} className={styles.retryBtn}>
              Reintentar
            </button>
          </div>
        )}

        {/* ── Token expired ── */}
        {status === 'expired' && (
          <div className={styles.emptyState}>
            <div className={styles.emptyIcon}>🔑</div>
            <h3 className={styles.emptyTitle}>Sesión de Box expirada</h3>
            <p className={styles.emptyText}>
              Reconecta Box para continuar explorando tus archivos.
            </p>
            <button onClick={onClose} className={styles.emptyCloseBtn}>Cerrar</button>
          </div>
        )}

        {/* ── Empty folder ── */}
        {!loading && status === 'empty' && (
          <div className={styles.emptyState}>
            <div className={styles.emptyIcon}>📭</div>
            <h3 className={styles.emptyTitle}>Carpeta vacía</h3>
            <p className={styles.emptyText}>
              {isRoot
                ? 'Tu cuenta de Box parece estar vacía.'
                : 'Esta carpeta no contiene archivos ni subcarpetas.'}
            </p>
            {!isRoot && (
              <button onClick={navigateBack} className={styles.emptyCloseBtn}>
                ← Volver
              </button>
            )}
          </div>
        )}

        {/* ── File Browser Content ── */}
        {!loading && status === 'ready' && folderContents && (
          <>
            {/* ── Toolbar ── */}
            <div className={styles.toolbar}>
              <div className={styles.searchWrapper}>
                <svg
                  className={styles.searchIcon}
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  type="text"
                  placeholder="Filtrar en esta carpeta…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className={styles.searchInput}
                />
              </div>
              <div className={styles.toolbarActions}>
                <button
                  onClick={allVisibleSelected ? deselectAllVisible : selectAllVisible}
                  className={styles.toolbarBtn}
                >
                  {allVisibleSelected ? 'Deseleccionar' : 'Todo'}
                </button>
                <button onClick={handleRefresh} className={styles.toolbarBtn} title="Refrescar">
                  🔄
                </button>
                <span className={styles.counter}>
                  {selectedItems.size}/{MAX_SELECTION}
                </span>
              </div>
            </div>

            {/* ── Item List ── */}
            <div className={styles.folderList} ref={listRef}>
              {/* Subfolders */}
              {filteredFolders.map((folder) => {
                const isSelected = selectedItems.has(folder.id);
                const isDisabled = !isSelected && selectedItems.size >= MAX_SELECTION;

                return (
                  <div key={folder.id} className={styles.browserRow}>
                    {/* Checkbox area */}
                    <button
                      className={styles.rowCheckbox}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!isDisabled) toggleItem(folder);
                      }}
                      disabled={isDisabled}
                    >
                      <div
                        className={[
                          styles.checkbox,
                          isSelected ? styles.checkboxChecked : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        {isSelected && '✓'}
                      </div>
                    </button>

                    {/* Navigable folder row */}
                    <button
                      className={styles.rowContent}
                      onClick={() => navigateToFolder(folder.id)}
                      title={`Abrir "${folder.name}"`}
                    >
                      <span className={styles.rowIcon}>📁</span>
                      <div className={styles.rowInfo}>
                        <span className={styles.rowName}>{folder.name}</span>
                        <span className={styles.rowMeta}>
                          {folder.item_count !== undefined
                            ? `${folder.item_count} items`
                            : 'Carpeta'}
                          {folder.modified_at && ` · ${formatDate(folder.modified_at)}`}
                        </span>
                      </div>
                      <span className={styles.rowChevron}>›</span>
                    </button>
                  </div>
                );
              })}

              {/* Separator between folders and files */}
              {filteredFolders.length > 0 && filteredFiles.length > 0 && (
                <div className={styles.sectionSeparator}>
                  <span className={styles.sectionLabel}>
                    Archivos ({filteredFiles.length})
                  </span>
                </div>
              )}

              {/* Files */}
              {filteredFiles.map((file) => {
                const isSelected = selectedItems.has(file.id);
                const isDisabled = !isSelected && selectedItems.size >= MAX_SELECTION;

                return (
                  <div key={file.id} className={styles.browserRow}>
                    {/* Checkbox */}
                    <button
                      className={styles.rowCheckbox}
                      onClick={() => !isDisabled && toggleItem(file)}
                      disabled={isDisabled}
                    >
                      <div
                        className={[
                          styles.checkbox,
                          isSelected ? styles.checkboxChecked : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        {isSelected && '✓'}
                      </div>
                    </button>

                    {/* File row (not navigable, toggles selection) */}
                    <button
                      className={[
                        styles.rowContent,
                        styles.rowContentFile,
                        isSelected ? styles.rowContentSelected : '',
                        isDisabled ? styles.rowContentDisabled : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => !isDisabled && toggleItem(file)}
                      disabled={isDisabled}
                    >
                      <span className={styles.rowIcon}>
                        {getFileIcon(file.extension, 'file')}
                      </span>
                      <div className={styles.rowInfo}>
                        <span className={styles.rowName}>{file.name}</span>
                        <span className={styles.rowMeta}>
                          {file.extension && `.${file.extension}`}
                          {' · '}
                          {formatFileSize(file.size)}
                          {file.modified_at && ` · ${formatDate(file.modified_at)}`}
                          {file.extractable && (
                            <span className={styles.extractableBadge} title="Contenido extraíble">
                              ✦
                            </span>
                          )}
                        </span>
                      </div>
                    </button>
                  </div>
                );
              })}

              {/* No results after filter */}
              {filteredFolders.length === 0 && filteredFiles.length === 0 && searchQuery && (
                <div className={styles.emptyFilter}>
                  Sin resultados para "{searchQuery}"
                </div>
              )}
            </div>

            {/* ── Selection Summary Bar ── */}
            {selectedItems.size > 0 && (
              <div className={styles.selectionBar}>
                <span className={styles.selectionInfo}>
                  {selectionStats.total} seleccionado{selectionStats.total !== 1 ? 's' : ''}
                  {selectionStats.folderCount > 0 &&
                    ` · ${selectionStats.folderCount} carpeta${selectionStats.folderCount !== 1 ? 's' : ''}`}
                  {selectionStats.fileCount > 0 &&
                    ` · ${selectionStats.fileCount} archivo${selectionStats.fileCount !== 1 ? 's' : ''}`}
                  {selectionStats.totalSize > 0 && ` · ${formatFileSize(selectionStats.totalSize)}`}
                </span>
                <button onClick={clearSelection} className={styles.clearSelectionBtn}>
                  Limpiar
                </button>
              </div>
            )}

            {/* ── Info ── */}
            <div className={styles.infoBar}>
              <span className={styles.infoIcon}>💡</span>
              <span className={styles.infoText}>
                Selecciona archivos individuales o carpetas enteras. Los archivos con ✦ tienen
                contenido extraíble (texto, PDF, Office {'<'}10MB).
              </span>
            </div>

            {/* ── Footer ── */}
            <div className={styles.footer}>
              <button onClick={onClose} className={styles.cancelBtn}>
                Cancelar
              </button>
              <button
                onClick={handleSave}
                disabled={selectedItems.size === 0 || saving}
                className={[
                  styles.saveBtn,
                  selectedItems.size === 0 || saving ? styles.saveBtnDisabled : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {saving
                  ? '📥 Aprendiendo…'
                  : `📦 Aprender ${selectedItems.size} item${selectedItems.size !== 1 ? 's' : ''}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}