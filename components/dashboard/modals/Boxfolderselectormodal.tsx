// components/dashboard/modals/BoxFolderSelectorModal.tsx
/**
 * Box Folder Selector Modal
 *
 * Shown after Box OAuth completes successfully.
 * Fetches folder discovery from GET /api/integrations/box/folders
 * and lets the user pick which folders the system should learn from.
 *
 * Flow:
 * 1. GET /api/integrations/box/folders?userId=xxx → discovers folders
 * 2. Shows folder list with file counts, sizes, types
 * 3. User selects folders (max 20) → PUT /api/integrations/box/folders
 * 4. Inline ingestion persists files to data_signals
 *
 * v1.0: Initial — inline discovery, Apple-inspired glassmorphic UI
 */

'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import styles from '@/styles/modals/BoxFolderSelectorModal.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface BoxFolder {
  id: string;
  name: string;
  fileCount: number;
  totalSize: number;
  fileTypes: Record<string, number>;
  modifiedRange: { oldest: string | null; newest: string | null };
  sampleFiles: Array<{
    id: string;
    name: string;
    size: number;
    extension: string;
    modified_at: string;
  }>;
}

interface FolderResult {
  id: string;
  name: string;
  filesIngested: number;
  errors: number;
}

interface BoxFolderSelectorModalProps {
  userId: string;
  onClose: () => void;
  onSyncStarted?: (folderCount: number, fileCount: number) => void;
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

function getTopFileTypes(types: Record<string, number>, max = 4): string {
  return Object.entries(types)
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([ext, count]) => `${ext} (${count})`)
    .join(', ');
}

/** Icon for file extension */
function getFileTypeIcon(types: Record<string, number>): string {
  const keys = Object.keys(types);
  if (keys.length === 0) return '📁';

  const top = Object.entries(types).sort((a, b) => b[1] - a[1])[0][0];
  const docExts = ['pdf', 'doc', 'docx', 'txt', 'md', 'rtf'];
  const imgExts = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'];
  const sheetExts = ['csv', 'xlsx', 'xls', 'tsv'];
  const codeExts = ['js', 'ts', 'py', 'rb', 'java', 'go', 'rs', 'css', 'html', 'json'];
  const videoExts = ['mp4', 'mov', 'avi', 'mkv'];

  if (docExts.includes(top)) return '📄';
  if (imgExts.includes(top)) return '🖼️';
  if (sheetExts.includes(top)) return '📊';
  if (codeExts.includes(top)) return '💻';
  if (videoExts.includes(top)) return '🎬';
  return '📁';
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function BoxFolderSelectorModal({
  userId,
  onClose,
  onSyncStarted,
}: BoxFolderSelectorModalProps) {
  const [folders, setFolders] = useState<BoxFolder[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [discoveryStatus, setDiscoveryStatus] = useState<
    'discovering' | 'ready' | 'empty' | 'error' | 'expired'
  >('discovering');
  const [ingestionResults, setIngestionResults] = useState<FolderResult[] | null>(null);
  const [expandedFolder, setExpandedFolder] = useState<string | null>(null);

  const MAX_FOLDERS = 20;

  // ── FETCH FOLDERS ──
  const fetchFolders = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const res = await fetch(`/api/integrations/box/folders?userId=${userId}`);
      const data = await res.json();

      if (res.status === 401) {
        setDiscoveryStatus('expired');
        setError(data.error || 'Box token expired. Please reconnect.');
        setLoading(false);
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      if (data.status === 'ready' && data.folders?.length > 0) {
        setFolders(data.folders);
        setDiscoveryStatus('ready');

        // Restore previous selection
        if (data.selectedFolders?.length > 0) {
          setSelected(new Set(data.selectedFolders));
        }
      } else {
        setFolders([]);
        setDiscoveryStatus('empty');
      }
    } catch (err: any) {
      console.error('[BoxFolderSelector] Fetch error:', err);
      setError(err.message || 'Error discovering folders');
      setDiscoveryStatus('error');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    fetchFolders();
  }, [fetchFolders]);

  // ── SELECTION ──
  const toggle = (folderId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else if (next.size < MAX_FOLDERS) {
        next.add(folderId);
      }
      return next;
    });
  };

  const selectAll = () => {
    const ids = filteredFolders.slice(0, MAX_FOLDERS).map((f) => f.id);
    setSelected(new Set(ids));
  };

  const deselectAll = () => setSelected(new Set());

  // ── SEARCH ──
  const filteredFolders = useMemo(() => {
    if (!searchQuery.trim()) return folders;
    const q = searchQuery.toLowerCase();
    return folders.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        Object.keys(f.fileTypes).some((ext) => ext.includes(q))
    );
  }, [folders, searchQuery]);

  // ── TOTALS ──
  const selectionStats = useMemo(() => {
    let totalFiles = 0;
    let totalSize = 0;
    for (const folder of folders) {
      if (selected.has(folder.id)) {
        totalFiles += folder.fileCount;
        totalSize += folder.totalSize;
      }
    }
    return { totalFiles, totalSize };
  }, [folders, selected]);

  // ── SAVE SELECTION ──
  const handleSave = async () => {
    if (selected.size === 0) return;
    setSaving(true);
    setError(null);
    setIngestionResults(null);

    try {
      const res = await fetch('/api/integrations/box/folders', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          selectedFolders: Array.from(selected),
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Ingestion failed');
      }

      setIngestionResults(data.folderResults || []);
      onSyncStarted?.(selected.size, data.totalFilesIngested || 0);
    } catch (err: any) {
      setError(err.message || 'Error saving selection');
    } finally {
      setSaving(false);
    }
  };

  // ── RE-DISCOVER ──
  const handleRediscover = async () => {
    try {
      await fetch('/api/integrations/box/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      });
      setDiscoveryStatus('discovering');
      setFolders([]);
      setSelected(new Set());
      setIngestionResults(null);
      fetchFolders();
    } catch {
      // Ignore
    }
  };

  // ============================================================================
  // RENDER: INGESTION RESULTS (success state)
  // ============================================================================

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
                <span className={styles.resultLabel}>carpetas procesadas</span>
              </div>
              {totalErrors > 0 && (
                <div className={styles.resultStat}>
                  <span className={`${styles.resultNumber} ${styles.resultError}`}>{totalErrors}</span>
                  <span className={styles.resultLabel}>errores</span>
                </div>
              )}
            </div>

            <div className={styles.resultsList}>
              {ingestionResults.map((r) => (
                <div key={r.id} className={styles.resultRow}>
                  <span className={styles.resultFolderIcon}>📁</span>
                  <span className={styles.resultFolderName}>{r.name}</span>
                  <span className={styles.resultFiles}>{r.filesIngested} archivos</span>
                  {r.errors > 0 && (
                    <span className={styles.resultErrorBadge}>{r.errors} error{r.errors > 1 ? 'es' : ''}</span>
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

  // ============================================================================
  // RENDER: MAIN
  // ============================================================================

  return (
    <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={styles.modal}>
        {/* Header */}
        <div className={styles.header}>
          <div>
            <h2 className={styles.title}>
              <span className={styles.titleIcon}>📦</span>
              Selecciona carpetas — Box
            </h2>
            <p className={styles.subtitle}>
              Elige qué carpetas debe aprender el sistema. Se extraerá contenido de PDFs, documentos Office, código y archivos de texto.
            </p>
          </div>
          <button onClick={onClose} className={styles.closeBtn}>✕</button>
        </div>

        {/* Discovery Loading */}
        {loading && discoveryStatus === 'discovering' && (
          <div className={styles.discoveryLoading}>
            <div className={styles.spinner} />
            <p className={styles.discoveryText}>Explorando tu Box…</p>
            <p className={styles.discoverySubtext}>Descubriendo carpetas y archivos</p>
          </div>
        )}

        {/* Error */}
        {error && !loading && discoveryStatus !== 'expired' && (
          <div className={styles.errorBanner}>
            <span>⚠️</span> {error}
            <button onClick={fetchFolders} className={styles.retryBtn}>Reintentar</button>
          </div>
        )}

        {/* Token expired */}
        {discoveryStatus === 'expired' && (
          <div className={styles.emptyState}>
            <div className={styles.emptyIcon}>🔑</div>
            <h3 className={styles.emptyTitle}>Sesión de Box expirada</h3>
            <p className={styles.emptyText}>
              Reconecta Box para continuar explorando tus archivos.
            </p>
            <button onClick={onClose} className={styles.emptyCloseBtn}>Cerrar</button>
          </div>
        )}

        {/* No folders */}
        {!loading && discoveryStatus === 'empty' && (
          <div className={styles.emptyState}>
            <div className={styles.emptyIcon}>📭</div>
            <h3 className={styles.emptyTitle}>No se encontraron carpetas</h3>
            <p className={styles.emptyText}>
              Tu cuenta de Box parece estar vacía o no tiene carpetas accesibles.
            </p>
            <button onClick={onClose} className={styles.emptyCloseBtn}>Entendido</button>
          </div>
        )}

        {/* Folder List */}
        {!loading && folders.length > 0 && (
          <>
            {/* Toolbar */}
            <div className={styles.toolbar}>
              <div className={styles.searchWrapper}>
                <svg className={styles.searchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  type="text"
                  placeholder="Buscar carpeta o tipo de archivo…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className={styles.searchInput}
                />
              </div>
              <div className={styles.toolbarActions}>
                <button onClick={selectAll} className={styles.toolbarBtn}>Todo</button>
                <button onClick={deselectAll} className={styles.toolbarBtn}>Limpiar</button>
                <button onClick={handleRediscover} className={styles.toolbarBtn} title="Re-explorar">🔄</button>
                <span className={styles.counter}>{selected.size}/{MAX_FOLDERS}</span>
              </div>
            </div>

            {/* Folder Grid */}
            <div className={styles.folderList}>
              {filteredFolders.map((folder) => {
                const isSelected = selected.has(folder.id);
                const isDisabled = !isSelected && selected.size >= MAX_FOLDERS;
                const isOpen = expandedFolder === folder.id;
                const icon = getFileTypeIcon(folder.fileTypes);

                return (
                  <div key={folder.id} className={styles.folderCardWrapper}>
                    <button
                      onClick={() => !isDisabled && toggle(folder.id)}
                      className={[
                        styles.folderCard,
                        isSelected ? styles.folderCardSelected : '',
                        isDisabled ? styles.folderCardDisabled : '',
                      ].filter(Boolean).join(' ')}
                      disabled={isDisabled}
                    >
                      <div className={styles.folderCardHeader}>
                        <div className={[
                          styles.checkbox,
                          isSelected ? styles.checkboxChecked : '',
                        ].filter(Boolean).join(' ')}>
                          {isSelected && '✓'}
                        </div>
                        <span className={styles.folderIcon}>{icon}</span>
                        <span className={styles.folderName}>
                          {folder.name === '__root_files__' ? 'Archivos raíz' : folder.name}
                        </span>
                      </div>

                      <div className={styles.folderMeta}>
                        <span className={styles.metaItem}>{folder.fileCount} archivos</span>
                        <span className={styles.metaDot}>·</span>
                        <span className={styles.metaItem}>{formatFileSize(folder.totalSize)}</span>
                        {folder.modifiedRange.newest && (
                          <>
                            <span className={styles.metaDot}>·</span>
                            <span className={styles.metaItem}>↻ {folder.modifiedRange.newest}</span>
                          </>
                        )}
                      </div>

                      {Object.keys(folder.fileTypes).length > 0 && (
                        <div className={styles.fileTypeTags}>
                          {Object.entries(folder.fileTypes)
                            .sort((a, b) => b[1] - a[1])
                            .slice(0, 5)
                            .map(([ext, count]) => (
                              <span key={ext} className={styles.fileTypeTag}>
                                .{ext} <span className={styles.fileTypeCount}>{count}</span>
                              </span>
                            ))}
                          {Object.keys(folder.fileTypes).length > 5 && (
                            <span className={styles.fileTypeTag}>
                              +{Object.keys(folder.fileTypes).length - 5}
                            </span>
                          )}
                        </div>
                      )}
                    </button>

                    {/* Preview toggle */}
                    {folder.sampleFiles.length > 0 && (
                      <button
                        className={styles.previewToggle}
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedFolder(isOpen ? null : folder.id);
                        }}
                      >
                        {isOpen ? '▾ Ocultar archivos' : '▸ Ver archivos'}
                      </button>
                    )}

                    {/* Sample files preview */}
                    {isOpen && (
                      <div className={styles.sampleFiles}>
                        {folder.sampleFiles.map((file) => (
                          <div key={file.id} className={styles.sampleFile}>
                            <span className={styles.sampleFileExt}>.{file.extension}</span>
                            <span className={styles.sampleFileName}>{file.name}</span>
                            <span className={styles.sampleFileSize}>{formatFileSize(file.size)}</span>
                          </div>
                        ))}
                        {folder.fileCount > folder.sampleFiles.length && (
                          <div className={styles.sampleFileMore}>
                            … y {folder.fileCount - folder.sampleFiles.length} archivos más
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Selection summary */}
            {selected.size > 0 && (
              <div className={styles.selectionBar}>
                <span className={styles.selectionInfo}>
                  {selected.size} carpeta{selected.size !== 1 ? 's' : ''} · ~{selectionStats.totalFiles} archivos · {formatFileSize(selectionStats.totalSize)}
                </span>
              </div>
            )}

            {/* Info */}
            <div className={styles.infoBar}>
              <span className={styles.infoIcon}>💡</span>
              <span className={styles.infoText}>
                El sistema extraerá contenido de documentos de texto, código, CSV, PDFs y archivos Office ({'<'}10MB).
              Las imágenes y archivos binarios se indexan como metadatos.
              </span>
            </div>

            {/* Footer */}
            <div className={styles.footer}>
              <button onClick={onClose} className={styles.cancelBtn}>Cancelar</button>
              <button
                onClick={handleSave}
                disabled={selected.size === 0 || saving}
                className={[
                  styles.saveBtn,
                  selected.size === 0 || saving ? styles.saveBtnDisabled : '',
                ].filter(Boolean).join(' ')}
              >
                {saving
                  ? '📥 Aprendiendo…'
                  : `📦 Aprender ${selected.size} carpeta${selected.size !== 1 ? 's' : ''}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}