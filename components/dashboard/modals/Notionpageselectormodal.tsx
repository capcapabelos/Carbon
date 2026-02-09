// components/dashboard/modals/NotionPageSelectorModal.tsx
/**
 * Notion Page Selector Modal
 *
 * Browse workspace pages, drill into sub-pages, select pages for ingestion.
 *
 * Features:
 * - Breadcrumb navigation with click-to-jump
 * - Page drill-down (click page with children → navigate into it)
 * - Individual page selection (checkboxes)
 * - Search across workspace
 * - Selection summary bar
 * - Inline ingestion with per-page results
 * - Shows previously ingested pages
 *
 * v1.0: Adapted from BoxFolderSelectorModal for Notion's page hierarchy
 */

'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import styles from '@/styles/modals/NotionPageSelectorModal.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface NotionPage {
  id: string;
  title: string;
  type: 'page' | 'database';
  icon?: string;
  parentType: 'workspace' | 'page' | 'database';
  parentId?: string;
  lastEditedAt: string;
  hasChildren: boolean;
}

interface SelectedPage {
  id: string;
  title: string;
  type: 'page' | 'database';
  icon?: string;
  lastEditedAt?: string;
}

interface IngestedPage {
  pageId: string;
  title: string;
  lastEditedAt?: string;
  wordCount?: number;
}

interface ItemResult {
  id: string;
  title: string;
  words: number;
  success: boolean;
}

interface BreadcrumbEntry {
  id: string;
  title: string;
}

interface NotionPageSelectorModalProps {
  userId: string;
  onClose: () => void;
  onSyncStarted?: (pageCount: number) => void;
}

// ============================================================================
// HELPERS
// ============================================================================

function getPageIcon(page: NotionPage): string {
  if (page.icon) return page.icon;
  if (page.type === 'database') return '🗃️';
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

function timeAgo(dateStr: string): string {
  if (!dateStr) return '';
  try {
    const now = Date.now();
    const then = new Date(dateStr).getTime();
    const diff = now - then;
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `hace ${mins}min`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `hace ${hours}h`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `hace ${days}d`;
    return formatDate(dateStr);
  } catch {
    return '';
  }
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function NotionPageSelectorModal({
  userId,
  onClose,
  onSyncStarted,
}: NotionPageSelectorModalProps) {
  // ── Navigation state ──
  const [currentParentId, setCurrentParentId] = useState<string | null>(null);
  const [pages, setPages] = useState<NotionPage[]>([]);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [workspaceName, setWorkspaceName] = useState('Notion');

  // ── Selection state (persisted across navigation) ──
  const [selectedPages, setSelectedPages] = useState<Map<string, SelectedPage>>(new Map());
  const [ingestedPages, setIngestedPages] = useState<IngestedPage[]>([]);

  // ── UI state ──
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'empty' | 'error' | 'expired'>('loading');
  const [ingestionResults, setIngestionResults] = useState<ItemResult[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | undefined>();

  const listRef = useRef<HTMLDivElement>(null);
  const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const MAX_SELECTION = 100;

  // ══════════════════════════════════════════════════════════════════════════
  // FETCH PAGES
  // ══════════════════════════════════════════════════════════════════════════

  const fetchPages = useCallback(
    async (parentId: string | null, query?: string, cursor?: string) => {
      try {
        setLoading(true);
        setError(null);

        const params = new URLSearchParams({ userId });
        if (parentId) params.set('parentId', parentId);
        if (query) params.set('query', query);
        if (cursor) params.set('cursor', cursor);

        const res = await fetch(`/api/integrations/notion/pages?${params}`);
        const data = await res.json();

        if (res.status === 401) {
          setStatus('expired');
          setError(data.error || 'Notion token expired. Please reconnect.');
          setLoading(false);
          return;
        }

        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }

        if (data.status === 'ready') {
          if (cursor) {
            // Appending to existing results
            setPages(prev => [...prev, ...(data.pages || [])]);
          } else {
            setPages(data.pages || []);
          }

          setWorkspaceName(data.workspaceName || 'Notion');
          setHasMore(data.hasMore || false);
          setNextCursor(data.nextCursor);
          setStatus(data.pages?.length > 0 || cursor ? 'ready' : 'empty');

          // Restore ingested pages
          if (data.ingestedPages?.length > 0) {
            setIngestedPages(data.ingestedPages);
          }

          // Restore selection from server (first load only)
          if (data.selectedPages?.length > 0 && selectedPages.size === 0) {
            const restored = new Map<string, SelectedPage>();
            for (const page of data.selectedPages) {
              restored.set(page.id, page);
            }
            setSelectedPages(restored);
          }
        } else {
          setStatus('empty');
        }
      } catch (err: any) {
        console.error('[NotionBrowser] Fetch error:', err);
        setError(err.message || 'Error loading pages');
        setStatus('error');
      } finally {
        setLoading(false);
      }
    },
    [userId, selectedPages.size],
  );

  // Initial load
  useEffect(() => {
    fetchPages(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ══════════════════════════════════════════════════════════════════════════
  // NAVIGATION
  // ══════════════════════════════════════════════════════════════════════════

  const navigateToPage = useCallback(
    (page: NotionPage) => {
      setBreadcrumbs(prev => [...prev, { id: page.id, title: page.title }]);
      setCurrentParentId(page.id);
      setSearchQuery('');
      setSearchInput('');
      fetchPages(page.id);
      listRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [fetchPages],
  );

  const navigateBack = useCallback(() => {
    if (breadcrumbs.length === 0) return;
    const newBreadcrumbs = breadcrumbs.slice(0, -1);
    setBreadcrumbs(newBreadcrumbs);
    const parentId = newBreadcrumbs.length > 0
      ? newBreadcrumbs[newBreadcrumbs.length - 1].id
      : null;
    setCurrentParentId(parentId);
    setSearchQuery('');
    setSearchInput('');
    fetchPages(parentId);
  }, [breadcrumbs, fetchPages]);

  const navigateToBreadcrumb = useCallback(
    (index: number) => {
      if (index < 0) {
        // Root
        setBreadcrumbs([]);
        setCurrentParentId(null);
        fetchPages(null);
      } else {
        const newBreadcrumbs = breadcrumbs.slice(0, index + 1);
        setBreadcrumbs(newBreadcrumbs);
        setCurrentParentId(newBreadcrumbs[index].id);
        fetchPages(newBreadcrumbs[index].id);
      }
      setSearchQuery('');
      setSearchInput('');
    },
    [breadcrumbs, fetchPages],
  );

  // ══════════════════════════════════════════════════════════════════════════
  // SEARCH (debounced)
  // ══════════════════════════════════════════════════════════════════════════

  const handleSearchChange = useCallback((value: string) => {
    setSearchInput(value);
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);

    searchTimeoutRef.current = setTimeout(() => {
      if (value.trim().length >= 2) {
        setSearchQuery(value.trim());
        setBreadcrumbs([]);
        setCurrentParentId(null);
        fetchPages(null, value.trim());
      } else if (value.trim().length === 0 && searchQuery) {
        setSearchQuery('');
        fetchPages(currentParentId);
      }
    }, 400);
  }, [currentParentId, fetchPages, searchQuery]);

  // ══════════════════════════════════════════════════════════════════════════
  // SELECTION
  // ══════════════════════════════════════════════════════════════════════════

  const togglePage = useCallback((page: NotionPage) => {
    setSelectedPages(prev => {
      const next = new Map(prev);
      if (next.has(page.id)) {
        next.delete(page.id);
      } else if (next.size < MAX_SELECTION) {
        next.set(page.id, {
          id: page.id,
          title: page.title,
          type: page.type,
          icon: page.icon,
          lastEditedAt: page.lastEditedAt,
        });
      }
      return next;
    });
  }, []);

  const selectAllVisible = useCallback(() => {
    setSelectedPages(prev => {
      const next = new Map(prev);
      for (const page of filteredPages) {
        if (next.size >= MAX_SELECTION) break;
        if (!next.has(page.id)) {
          next.set(page.id, {
            id: page.id,
            title: page.title,
            type: page.type,
            icon: page.icon,
            lastEditedAt: page.lastEditedAt,
          });
        }
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages]);

  const deselectAllVisible = useCallback(() => {
    const visibleIds = new Set(pages.map(p => p.id));
    setSelectedPages(prev => {
      const next = new Map(prev);
      for (const id of visibleIds) next.delete(id);
      return next;
    });
  }, [pages]);

  const clearSelection = useCallback(() => {
    setSelectedPages(new Map());
  }, []);

  // ══════════════════════════════════════════════════════════════════════════
  // FILTERING (local, on already-fetched pages)
  // ══════════════════════════════════════════════════════════════════════════

  const filteredPages = useMemo(() => {
    // When searchQuery is active, pages are already server-filtered
    return pages;
  }, [pages]);

  const visibleSelectedCount = useMemo(() => {
    return filteredPages.filter(p => selectedPages.has(p.id)).length;
  }, [filteredPages, selectedPages]);

  const allVisibleSelected = useMemo(() => {
    return filteredPages.length > 0 && filteredPages.every(p => selectedPages.has(p.id));
  }, [filteredPages, selectedPages]);

  // Check if a page was already ingested
  const isIngested = useCallback((pageId: string) => {
    return ingestedPages.some(p => p.pageId === pageId);
  }, [ingestedPages]);

  // ══════════════════════════════════════════════════════════════════════════
  // SAVE / INGEST
  // ══════════════════════════════════════════════════════════════════════════

  const handleSave = async () => {
    if (selectedPages.size === 0) return;
    setSaving(true);
    setError(null);
    setIngestionResults(null);

    try {
      const res = await fetch('/api/integrations/notion/pages', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          selectedPages: Array.from(selectedPages.values()),
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Ingestion failed');
      }

      if (data.async) {
        // Large batch — queued for background processing
        setIngestionResults([]);
        onSyncStarted?.(selectedPages.size);
      } else {
        setIngestionResults(data.itemResults || []);
        onSyncStarted?.(data.pagesIngested || 0);
      }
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
      await fetch('/api/integrations/notion/pages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      });
      fetchPages(currentParentId);
    } catch { /* ignore */ }
  };

  // Load more pages
  const handleLoadMore = useCallback(() => {
    if (hasMore && nextCursor) {
      fetchPages(currentParentId, searchQuery || undefined, nextCursor);
    }
  }, [hasMore, nextCursor, currentParentId, searchQuery, fetchPages]);

  // ══════════════════════════════════════════════════════════════════════════
  // RENDER: INGESTION RESULTS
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
                  ? 'Las páginas se están procesando en segundo plano.'
                  : 'Las páginas de Notion han sido incorporadas a la base de conocimiento.'}
              </p>
            </div>
            <button onClick={onClose} className={styles.closeBtn}>✕</button>
          </div>

          {!isAsync && (
            <div className={styles.resultsBody}>
              <div className={styles.resultsSummary}>
                <div className={styles.resultStat}>
                  <span className={styles.resultNumber}>{totalSuccess}</span>
                  <span className={styles.resultLabel}>páginas aprendidas</span>
                </div>
                <div className={styles.resultStat}>
                  <span className={styles.resultNumber}>
                    {totalWords.toLocaleString()}
                  </span>
                  <span className={styles.resultLabel}>palabras</span>
                </div>
                {totalFailed > 0 && (
                  <div className={styles.resultStat}>
                    <span className={`${styles.resultNumber} ${styles.resultError}`}>
                      {totalFailed}
                    </span>
                    <span className={styles.resultLabel}>errores</span>
                  </div>
                )}
              </div>

              <div className={styles.resultsList}>
                {ingestionResults.map((r) => (
                  <div key={r.id} className={styles.resultRow}>
                    <span className={styles.resultIcon}>
                      {r.success ? '📄' : '⚠️'}
                    </span>
                    <span className={styles.resultPageName}>{r.title}</span>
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
  // RENDER: MAIN PAGE BROWSER
  // ══════════════════════════════════════════════════════════════════════════

  const isRoot = breadcrumbs.length === 0 && !searchQuery;

  return (
    <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={styles.modal}>
        {/* ── Header ── */}
        <div className={styles.header}>
          <div>
            <h2 className={styles.title}>
              <span className={styles.titleIcon}>📝</span>
              Explorador — {workspaceName}
            </h2>
            <p className={styles.subtitle}>
              Selecciona las páginas que quieres que el sistema aprenda.
            </p>
          </div>
          <button onClick={onClose} className={styles.closeBtn}>✕</button>
        </div>

        {/* ── Breadcrumb Navigation ── */}
        {(status === 'ready' || status === 'empty') && !searchQuery && (
          <div className={styles.breadcrumbBar}>
            {breadcrumbs.length > 0 && (
              <button onClick={navigateBack} className={styles.backBtn} title="Atrás">
                ←
              </button>
            )}
            <div className={styles.breadcrumbs}>
              <button
                className={`${styles.breadcrumbItem} ${isRoot ? styles.breadcrumbCurrent : ''}`}
                onClick={() => !isRoot && navigateToBreadcrumb(-1)}
                disabled={isRoot}
              >
                📝 {workspaceName}
              </button>
              {breadcrumbs.map((crumb, i) => {
                const isLast = i === breadcrumbs.length - 1;
                return (
                  <React.Fragment key={crumb.id}>
                    <span className={styles.breadcrumbSep}>/</span>
                    <button
                      className={`${styles.breadcrumbItem} ${isLast ? styles.breadcrumbCurrent : ''}`}
                      onClick={() => !isLast && navigateToBreadcrumb(i)}
                      disabled={isLast}
                    >
                      {crumb.title}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}

        {/* ── Search indicator ── */}
        {searchQuery && (
          <div className={styles.searchIndicator}>
            <span>🔍 Resultados para "{searchQuery}"</span>
            <button
              onClick={() => { setSearchInput(''); setSearchQuery(''); fetchPages(null); }}
              className={styles.clearSearchBtn}
            >
              Limpiar
            </button>
          </div>
        )}

        {/* ── Loading ── */}
        {loading && pages.length === 0 && (
          <div className={styles.loadingState}>
            <div className={styles.spinner} />
            <p className={styles.loadingText}>
              {searchQuery ? 'Buscando páginas…' : 'Cargando páginas…'}
            </p>
          </div>
        )}

        {/* ── Error ── */}
        {error && !loading && status !== 'expired' && (
          <div className={styles.errorBanner}>
            <span>⚠️</span> {error}
            <button onClick={() => fetchPages(currentParentId)} className={styles.retryBtn}>
              Reintentar
            </button>
          </div>
        )}

        {/* ── Token expired ── */}
        {status === 'expired' && (
          <div className={styles.emptyState}>
            <div className={styles.emptyIcon}>🔑</div>
            <h3 className={styles.emptyTitle}>Sesión de Notion expirada</h3>
            <p className={styles.emptyText}>
              Reconecta Notion para continuar explorando tus páginas.
            </p>
            <button onClick={onClose} className={styles.emptyCloseBtn}>Cerrar</button>
          </div>
        )}

        {/* ── Empty ── */}
        {!loading && status === 'empty' && (
          <div className={styles.emptyState}>
            <div className={styles.emptyIcon}>{searchQuery ? '🔍' : '📭'}</div>
            <h3 className={styles.emptyTitle}>
              {searchQuery ? 'Sin resultados' : 'Sin páginas'}
            </h3>
            <p className={styles.emptyText}>
              {searchQuery
                ? `No se encontraron páginas para "${searchQuery}".`
                : isRoot
                  ? 'No se encontraron páginas en el workspace. Verifica los permisos de la integración en Notion.'
                  : 'Esta página no tiene sub-páginas.'}
            </p>
            {!isRoot && !searchQuery && (
              <button onClick={navigateBack} className={styles.emptyCloseBtn}>← Volver</button>
            )}
          </div>
        )}

        {/* ── Page Browser Content ── */}
        {!loading && (status === 'ready') && (
          <>
            {/* ── Toolbar ── */}
            <div className={styles.toolbar}>
              <div className={styles.searchWrapper}>
                <svg className={styles.searchIcon} width="14" height="14" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  type="text"
                  placeholder="Buscar en el workspace…"
                  value={searchInput}
                  onChange={(e) => handleSearchChange(e.target.value)}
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
                  {selectedPages.size}/{MAX_SELECTION}
                </span>
              </div>
            </div>

            {/* ── Page List ── */}
            <div className={styles.pageList} ref={listRef}>
              {filteredPages.map((page) => {
                const isSelected = selectedPages.has(page.id);
                const isDisabled = !isSelected && selectedPages.size >= MAX_SELECTION;
                const alreadyIngested = isIngested(page.id);

                return (
                  <div key={page.id} className={styles.browserRow}>
                    {/* Checkbox */}
                    <button
                      className={styles.rowCheckbox}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!isDisabled) togglePage(page);
                      }}
                      disabled={isDisabled}
                    >
                      <div className={`${styles.checkbox} ${isSelected ? styles.checkboxChecked : ''}`}>
                        {isSelected && '✓'}
                      </div>
                    </button>

                    {/* Page content — navigable if has children, else toggles selection */}
                    <button
                      className={`${styles.rowContent} ${
                        page.hasChildren ? '' : styles.rowContentLeaf
                      } ${isSelected ? styles.rowContentSelected : ''} ${
                        isDisabled ? styles.rowContentDisabled : ''
                      }`}
                      onClick={() => {
                        if (page.hasChildren) {
                          navigateToPage(page);
                        } else if (!isDisabled) {
                          togglePage(page);
                        }
                      }}
                    >
                      <span className={styles.rowIcon}>{getPageIcon(page)}</span>
                      <div className={styles.rowInfo}>
                        <span className={styles.rowName}>
                          {page.title}
                          {alreadyIngested && (
                            <span className={styles.ingestedBadge} title="Ya aprendido">
                              ✦
                            </span>
                          )}
                        </span>
                        <span className={styles.rowMeta}>
                          {page.type === 'database' ? 'Base de datos' : 'Página'}
                          {page.lastEditedAt && ` · ${timeAgo(page.lastEditedAt)}`}
                        </span>
                      </div>
                      {page.hasChildren && (
                        <span className={styles.rowChevron}>›</span>
                      )}
                    </button>
                  </div>
                );
              })}

              {/* Load more */}
              {hasMore && (
                <div className={styles.loadMoreWrapper}>
                  <button onClick={handleLoadMore} className={styles.loadMoreBtn} disabled={loading}>
                    {loading ? 'Cargando…' : 'Cargar más páginas'}
                  </button>
                </div>
              )}
            </div>

            {/* ── Selection Summary Bar ── */}
            {selectedPages.size > 0 && (
              <div className={styles.selectionBar}>
                <span className={styles.selectionInfo}>
                  {selectedPages.size} página{selectedPages.size !== 1 ? 's' : ''} seleccionada{selectedPages.size !== 1 ? 's' : ''}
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
                Selecciona páginas individuales. Las páginas con ✦ ya están aprendidas y se
                actualizarán automáticamente. Haz clic en una página con sub-páginas para navegar dentro.
              </span>
            </div>

            {/* ── Footer ── */}
            <div className={styles.footer}>
              <button onClick={onClose} className={styles.cancelBtn}>Cancelar</button>
              <button
                onClick={handleSave}
                disabled={selectedPages.size === 0 || saving}
                className={`${styles.saveBtn} ${
                  selectedPages.size === 0 || saving ? styles.saveBtnDisabled : ''
                }`}
              >
                {saving
                  ? '📥 Aprendiendo…'
                  : `📝 Aprender ${selectedPages.size} página${selectedPages.size !== 1 ? 's' : ''}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}