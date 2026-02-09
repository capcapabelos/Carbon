// components/dashboard/modals/DriveFileSelectorModal.tsx
/**
 * Google Drive File Selector Modal
 *
 * Browse Drive folder tree, select files for content ingestion.
 * Adapted from NotionPageSelectorModal with Drive-specific changes:
 * - Folder navigation (not page hierarchy)
 * - File type icons and extractability indicators
 * - Size display for files
 * - Only extractable files can be selected (images/video greyed out)
 *
 * v1.0
 */

'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import styles from '@/styles/modals/DriveFileSelectorModal.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  type: 'file' | 'folder';
  icon?: string;
  size?: number;
  modifiedTime: string;
  extractable: boolean;
  fileTypeLabel: string;
  hasChildren: boolean;
}

interface SelectedFile {
  id: string;
  name: string;
  mimeType: string;
  icon?: string;
  fileTypeLabel?: string;
  modifiedTime?: string;
}

interface IngestedFile {
  fileId: string;
  fileName: string;
  mimeType?: string;
  wordCount?: number;
}

interface ItemResult {
  id: string;
  title: string;
  words: number;
  success: boolean;
  type: string;
}

interface BreadcrumbEntry {
  id: string;
  name: string;
}

interface DriveFileSelectorModalProps {
  userId: string;
  onClose: () => void;
  onSyncStarted?: (fileCount: number) => void;
}

// ============================================================================
// HELPERS
// ============================================================================

function formatSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function timeAgo(dateStr: string): string {
  if (!dateStr) return '';
  try {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `hace ${mins}min`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `hace ${hours}h`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `hace ${days}d`;
    if (days < 30) return `hace ${Math.floor(days / 7)}sem`;
    return new Date(dateStr).toLocaleDateString('es-ES', { day: '2-digit', month: 'short' });
  } catch { return ''; }
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function DriveFileSelectorModal({
  userId,
  onClose,
  onSyncStarted,
}: DriveFileSelectorModalProps) {
  // ── Navigation ──
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');

  // ── Selection ──
  const [selectedFiles, setSelectedFiles] = useState<Map<string, SelectedFile>>(new Map());
  const [ingestedFiles, setIngestedFiles] = useState<IngestedFile[]>([]);

  // ── UI ──
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'empty' | 'error' | 'expired'>('loading');
  const [ingestionResults, setIngestionResults] = useState<ItemResult[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>();

  const listRef = useRef<HTMLDivElement>(null);
  const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const MAX_SELECTION = 100;

  // ══════════════════════════════════════════════════════════════════════════
  // FETCH FILES
  // ══════════════════════════════════════════════════════════════════════════

  const fetchFiles = useCallback(
    async (folderId: string | null, query?: string, pageToken?: string) => {
      try {
        setLoading(true);
        setError(null);

        const params = new URLSearchParams({ userId });
        if (folderId) params.set('folderId', folderId);
        if (query) params.set('query', query);
        if (pageToken) params.set('pageToken', pageToken);

        const res = await fetch(`/api/integrations/drive/files?${params}`);
        const data = await res.json();

        if (res.status === 401) {
          setStatus('expired');
          setError(data.error || 'Drive token expired.');
          setLoading(false);
          return;
        }
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

        if (data.status === 'ready') {
          if (pageToken) {
            setFiles(prev => [...prev, ...(data.files || [])]);
          } else {
            setFiles(data.files || []);
          }
          if (data.email) setEmail(data.email);
          setHasMore(data.hasMore || false);
          setNextPageToken(data.nextPageToken);
          setStatus(data.files?.length > 0 || pageToken ? 'ready' : 'empty');

          if (data.ingestedFiles?.length > 0) setIngestedFiles(data.ingestedFiles);
        } else {
          setStatus('empty');
        }
      } catch (err: any) {
        console.error('[DriveBrowser] Fetch error:', err);
        setError(err.message || 'Error loading files');
        setStatus('error');
      } finally {
        setLoading(false);
      }
    },
    [userId],
  );

  useEffect(() => { fetchFiles(null); }, []); // eslint-disable-line

  // ══════════════════════════════════════════════════════════════════════════
  // NAVIGATION
  // ══════════════════════════════════════════════════════════════════════════

  const navigateToFolder = useCallback((folder: DriveFile) => {
    setBreadcrumbs(prev => [...prev, { id: folder.id, name: folder.name }]);
    setCurrentFolderId(folder.id);
    setSearchQuery(''); setSearchInput('');
    fetchFiles(folder.id);
    listRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [fetchFiles]);

  const navigateBack = useCallback(() => {
    if (breadcrumbs.length === 0) return;
    const newCrumbs = breadcrumbs.slice(0, -1);
    setBreadcrumbs(newCrumbs);
    const folderId = newCrumbs.length > 0 ? newCrumbs[newCrumbs.length - 1].id : null;
    setCurrentFolderId(folderId);
    setSearchQuery(''); setSearchInput('');
    fetchFiles(folderId);
  }, [breadcrumbs, fetchFiles]);

  const navigateToBreadcrumb = useCallback((index: number) => {
    if (index < 0) {
      setBreadcrumbs([]); setCurrentFolderId(null); fetchFiles(null);
    } else {
      const newCrumbs = breadcrumbs.slice(0, index + 1);
      setBreadcrumbs(newCrumbs); setCurrentFolderId(newCrumbs[index].id);
      fetchFiles(newCrumbs[index].id);
    }
    setSearchQuery(''); setSearchInput('');
  }, [breadcrumbs, fetchFiles]);

  // ══════════════════════════════════════════════════════════════════════════
  // SEARCH
  // ══════════════════════════════════════════════════════════════════════════

  const handleSearchChange = useCallback((value: string) => {
    setSearchInput(value);
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    searchTimeoutRef.current = setTimeout(() => {
      if (value.trim().length >= 2) {
        setSearchQuery(value.trim());
        setBreadcrumbs([]); setCurrentFolderId(null);
        fetchFiles(null, value.trim());
      } else if (value.trim().length === 0 && searchQuery) {
        setSearchQuery('');
        fetchFiles(currentFolderId);
      }
    }, 400);
  }, [currentFolderId, fetchFiles, searchQuery]);

  // ══════════════════════════════════════════════════════════════════════════
  // SELECTION (only extractable files, never folders)
  // ══════════════════════════════════════════════════════════════════════════

  const canSelect = useCallback((file: DriveFile) => {
    return file.type === 'file' && file.extractable;
  }, []);

  const toggleFile = useCallback((file: DriveFile) => {
    if (!canSelect(file)) return;
    setSelectedFiles(prev => {
      const next = new Map(prev);
      if (next.has(file.id)) { next.delete(file.id); }
      else if (next.size < MAX_SELECTION) {
        next.set(file.id, {
          id: file.id, name: file.name, mimeType: file.mimeType,
          icon: file.icon, fileTypeLabel: file.fileTypeLabel,
          modifiedTime: file.modifiedTime,
        });
      }
      return next;
    });
  }, [canSelect]);

  const selectAllExtractable = useCallback(() => {
    setSelectedFiles(prev => {
      const next = new Map(prev);
      for (const f of files) {
        if (next.size >= MAX_SELECTION) break;
        if (canSelect(f) && !next.has(f.id)) {
          next.set(f.id, { id: f.id, name: f.name, mimeType: f.mimeType, icon: f.icon, fileTypeLabel: f.fileTypeLabel, modifiedTime: f.modifiedTime });
        }
      }
      return next;
    });
  }, [files, canSelect]);

  const deselectAllVisible = useCallback(() => {
    const visibleIds = new Set(files.map(f => f.id));
    setSelectedFiles(prev => {
      const next = new Map(prev);
      for (const id of visibleIds) next.delete(id);
      return next;
    });
  }, [files]);

  const clearSelection = useCallback(() => setSelectedFiles(new Map()), []);

  const extractableFiles = useMemo(() => files.filter(f => canSelect(f)), [files, canSelect]);
  const allExtractableSelected = useMemo(() =>
    extractableFiles.length > 0 && extractableFiles.every(f => selectedFiles.has(f.id)),
  [extractableFiles, selectedFiles]);

  const isIngested = useCallback((fileId: string) =>
    ingestedFiles.some(f => f.fileId === fileId), [ingestedFiles]);

  // ══════════════════════════════════════════════════════════════════════════
  // SAVE / INGEST
  // ══════════════════════════════════════════════════════════════════════════

  const handleSave = async () => {
    if (selectedFiles.size === 0) return;
    setSaving(true); setError(null); setIngestionResults(null);
    try {
      const res = await fetch('/api/integrations/drive/files', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, selectedFiles: Array.from(selectedFiles.values()) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ingestion failed');

      if (data.async) {
        setIngestionResults([]);
        onSyncStarted?.(selectedFiles.size);
      } else {
        setIngestionResults(data.itemResults || []);
        onSyncStarted?.(data.filesIngested || 0);
      }
    } catch (err: any) {
      setError(err.message || 'Error saving selection');
    } finally {
      setSaving(false);
    }
  };

  const handleRefresh = async () => {
    try {
      await fetch('/api/integrations/drive/files', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      });
      fetchFiles(currentFolderId);
    } catch { /**/ }
  };

  const handleLoadMore = useCallback(() => {
    if (hasMore && nextPageToken) fetchFiles(currentFolderId, searchQuery || undefined, nextPageToken);
  }, [hasMore, nextPageToken, currentFolderId, searchQuery, fetchFiles]);

  // ══════════════════════════════════════════════════════════════════════════
  // RENDER: RESULTS
  // ══════════════════════════════════════════════════════════════════════════

  if (ingestionResults !== null) {
    const isAsync = ingestionResults.length === 0;
    const totalSuccess = ingestionResults.filter(r => r.success).length;
    const totalFailed = ingestionResults.filter(r => !r.success).length;
    const totalWords = ingestionResults.reduce((s, r) => s + r.words, 0);

    return (
      <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && onClose()}>
        <div className={styles.modal}>
          <div className={styles.header}>
            <div>
              <h2 className={styles.title}>
                <span className={styles.titleIcon}>✅</span>
                {isAsync ? 'Ingesta en progreso' : 'Contenido aprendido'}
              </h2>
              <p className={styles.subtitle}>
                {isAsync
                  ? 'Los archivos se están procesando en segundo plano.'
                  : 'Los archivos de Drive han sido incorporados a la base de conocimiento.'}
              </p>
            </div>
            <button onClick={onClose} className={styles.closeBtn}>✕</button>
          </div>

          {!isAsync && (
            <div className={styles.resultsBody}>
              <div className={styles.resultsSummary}>
                <div className={styles.resultStat}>
                  <span className={styles.resultNumber}>{totalSuccess}</span>
                  <span className={styles.resultLabel}>archivos aprendidos</span>
                </div>
                <div className={styles.resultStat}>
                  <span className={styles.resultNumber}>{totalWords.toLocaleString()}</span>
                  <span className={styles.resultLabel}>palabras</span>
                </div>
                {totalFailed > 0 && (
                  <div className={styles.resultStat}>
                    <span className={`${styles.resultNumber} ${styles.resultError}`}>{totalFailed}</span>
                    <span className={styles.resultLabel}>errores</span>
                  </div>
                )}
              </div>
              <div className={styles.resultsList}>
                {ingestionResults.map((r) => (
                  <div key={r.id} className={styles.resultRow}>
                    <span className={styles.resultIcon}>{r.success ? '📄' : '⚠️'}</span>
                    <span className={styles.resultFileName}>{r.title}</span>
                    <span className={styles.resultType}>{r.type}</span>
                    <span className={styles.resultWords}>
                      {r.success ? `${r.words.toLocaleString()} palabras` : 'Error'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className={styles.footer}>
            <button onClick={onClose} className={styles.doneBtn}>Listo</button>
          </div>
        </div>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════════════════
  // RENDER: FILE BROWSER
  // ══════════════════════════════════════════════════════════════════════════

  const isRoot = breadcrumbs.length === 0 && !searchQuery;

  return (
    <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={styles.modal}>
        {/* Header */}
        <div className={styles.header}>
          <div>
            <h2 className={styles.title}>
              <span className={styles.titleIcon}>
                <svg width="20" height="20" viewBox="0 0 87.3 78" xmlns="http://www.w3.org/2000/svg">
                  <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/>
                  <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0-1.2 4.5h27.5z" fill="#00ac47"/>
                  <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.5l5.4 13.8z" fill="#ea4335"/>
                  <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/>
                  <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/>
                  <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/>
                </svg>
              </span>
              Google Drive{email ? ` — ${email}` : ''}
            </h2>
            <p className={styles.subtitle}>Selecciona archivos de texto para que el sistema aprenda.</p>
          </div>
          <button onClick={onClose} className={styles.closeBtn}>✕</button>
        </div>

        {/* Breadcrumbs */}
        {(status === 'ready' || status === 'empty') && !searchQuery && (
          <div className={styles.breadcrumbBar}>
            {breadcrumbs.length > 0 && (
              <button onClick={navigateBack} className={styles.backBtn}>←</button>
            )}
            <div className={styles.breadcrumbs}>
              <button
                className={`${styles.breadcrumbItem} ${isRoot ? styles.breadcrumbCurrent : ''}`}
                onClick={() => !isRoot && navigateToBreadcrumb(-1)}
                disabled={isRoot}
              >📁 Mi Drive</button>
              {breadcrumbs.map((crumb, i) => {
                const isLast = i === breadcrumbs.length - 1;
                return (
                  <React.Fragment key={crumb.id}>
                    <span className={styles.breadcrumbSep}>/</span>
                    <button
                      className={`${styles.breadcrumbItem} ${isLast ? styles.breadcrumbCurrent : ''}`}
                      onClick={() => !isLast && navigateToBreadcrumb(i)}
                      disabled={isLast}
                    >{crumb.name}</button>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}

        {/* Search indicator */}
        {searchQuery && (
          <div className={styles.searchIndicator}>
            <span>🔍 Resultados para "{searchQuery}"</span>
            <button onClick={() => { setSearchInput(''); setSearchQuery(''); fetchFiles(null); }} className={styles.clearSearchBtn}>Limpiar</button>
          </div>
        )}

        {/* Loading */}
        {loading && files.length === 0 && (
          <div className={styles.loadingState}>
            <div className={styles.spinner} />
            <p className={styles.loadingText}>{searchQuery ? 'Buscando archivos…' : 'Cargando archivos…'}</p>
          </div>
        )}

        {/* Error */}
        {error && !loading && status !== 'expired' && (
          <div className={styles.errorBanner}>
            <span>⚠️</span> {error}
            <button onClick={() => fetchFiles(currentFolderId)} className={styles.retryBtn}>Reintentar</button>
          </div>
        )}

        {/* Expired */}
        {status === 'expired' && (
          <div className={styles.emptyState}>
            <div className={styles.emptyIcon}>🔑</div>
            <h3 className={styles.emptyTitle}>Sesión de Drive expirada</h3>
            <p className={styles.emptyText}>Reconecta Google Drive para continuar.</p>
            <button onClick={onClose} className={styles.emptyCloseBtn}>Cerrar</button>
          </div>
        )}

        {/* Empty */}
        {!loading && status === 'empty' && (
          <div className={styles.emptyState}>
            <div className={styles.emptyIcon}>{searchQuery ? '🔍' : '📭'}</div>
            <h3 className={styles.emptyTitle}>{searchQuery ? 'Sin resultados' : 'Carpeta vacía'}</h3>
            <p className={styles.emptyText}>
              {searchQuery ? `No se encontraron archivos para "${searchQuery}".` : isRoot ? 'Tu Drive está vacío o sin permisos.' : 'Esta carpeta no tiene archivos.'}
            </p>
            {!isRoot && !searchQuery && <button onClick={navigateBack} className={styles.emptyCloseBtn}>← Volver</button>}
          </div>
        )}

        {/* File Browser */}
        {!loading && status === 'ready' && (
          <>
            {/* Toolbar */}
            <div className={styles.toolbar}>
              <div className={styles.searchWrapper}>
                <svg className={styles.searchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                <input type="text" placeholder="Buscar en Drive…" value={searchInput} onChange={(e) => handleSearchChange(e.target.value)} className={styles.searchInput} />
              </div>
              <div className={styles.toolbarActions}>
                <button onClick={allExtractableSelected ? deselectAllVisible : selectAllExtractable} className={styles.toolbarBtn}>
                  {allExtractableSelected ? 'Deseleccionar' : 'Todo'}
                </button>
                <button onClick={handleRefresh} className={styles.toolbarBtn} title="Refrescar">🔄</button>
                <span className={styles.counter}>{selectedFiles.size}/{MAX_SELECTION}</span>
              </div>
            </div>

            {/* File list */}
            <div className={styles.fileList} ref={listRef}>
              {files.map((file) => {
                const isFolder = file.type === 'folder';
                const isSelected = selectedFiles.has(file.id);
                const selectable = canSelect(file);
                const isDisabled = !selectable || (!isSelected && selectedFiles.size >= MAX_SELECTION);
                const alreadyIngested = isIngested(file.id);

                return (
                  <div key={file.id} className={styles.browserRow}>
                    {/* Checkbox — only for extractable files */}
                    {!isFolder ? (
                      <button
                        className={styles.rowCheckbox}
                        onClick={(e) => { e.stopPropagation(); if (!isDisabled) toggleFile(file); }}
                        disabled={isDisabled}
                      >
                        <div className={`${styles.checkbox} ${isSelected ? styles.checkboxChecked : ''} ${!selectable ? styles.checkboxHidden : ''}`}>
                          {isSelected && '✓'}
                        </div>
                      </button>
                    ) : (
                      <div className={styles.rowCheckboxSpacer} />
                    )}

                    {/* Row content */}
                    <button
                      className={`${styles.rowContent} ${isFolder ? styles.rowContentFolder : ''} ${isSelected ? styles.rowContentSelected : ''} ${!selectable && !isFolder ? styles.rowContentDimmed : ''}`}
                      onClick={() => {
                        if (isFolder) navigateToFolder(file);
                        else if (!isDisabled) toggleFile(file);
                      }}
                    >
                      <span className={styles.rowIcon}>{file.icon || (isFolder ? '📁' : '📄')}</span>
                      <div className={styles.rowInfo}>
                        <span className={styles.rowName}>
                          {file.name}
                          {alreadyIngested && <span className={styles.ingestedBadge} title="Ya aprendido">✦</span>}
                        </span>
                        <span className={styles.rowMeta}>
                          {file.fileTypeLabel}
                          {file.size ? ` · ${formatSize(file.size)}` : ''}
                          {file.modifiedTime ? ` · ${timeAgo(file.modifiedTime)}` : ''}
                          {!selectable && !isFolder && <span className={styles.notExtractable}> · No extraíble</span>}
                        </span>
                      </div>
                      {isFolder && <span className={styles.rowChevron}>›</span>}
                    </button>
                  </div>
                );
              })}

              {hasMore && (
                <div className={styles.loadMoreWrapper}>
                  <button onClick={handleLoadMore} className={styles.loadMoreBtn} disabled={loading}>
                    {loading ? 'Cargando…' : 'Cargar más archivos'}
                  </button>
                </div>
              )}
            </div>

            {/* Selection bar */}
            {selectedFiles.size > 0 && (
              <div className={styles.selectionBar}>
                <span className={styles.selectionInfo}>
                  {selectedFiles.size} archivo{selectedFiles.size !== 1 ? 's' : ''} seleccionado{selectedFiles.size !== 1 ? 's' : ''}
                </span>
                <button onClick={clearSelection} className={styles.clearSelectionBtn}>Limpiar</button>
              </div>
            )}

            {/* Info */}
            <div className={styles.infoBar}>
              <span className={styles.infoIcon}>💡</span>
              <span className={styles.infoText}>
                Solo archivos de texto son extraíbles (Docs, Sheets, Slides, PDF, TXT, MD, CSV, JSON).
                Las imágenes, videos y binarios aparecen atenuados. Archivos con ✦ ya están aprendidos.
              </span>
            </div>

            {/* Footer */}
            <div className={styles.footer}>
              <button onClick={onClose} className={styles.cancelBtn}>Cancelar</button>
              <button
                onClick={handleSave}
                disabled={selectedFiles.size === 0 || saving}
                className={`${styles.saveBtn} ${selectedFiles.size === 0 || saving ? styles.saveBtnDisabled : ''}`}
              >
                {saving ? '📥 Aprendiendo…' : `📝 Aprender ${selectedFiles.size} archivo${selectedFiles.size !== 1 ? 's' : ''}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}