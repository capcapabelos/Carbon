// ═══════════════════════════════════════════════════════════════════
// ciro/snippets/SnippetsExplorer.tsx — v2.0 Foundry Compass
//
// Navigable folder tree for Ciro snippet instances.
// Inspired by Palantir Foundry Compass sidebar + ProjectDetailView.
//
// LAYOUT:
//   ┌─────────────────────────┐
//   │ 🔍 Search snippets…     │  ← Browser/search bar
//   ├─────────────────────────┤
//   │ Snippets › Folder       │  ← Breadcrumbs + [+] [×]
//   ├─────────────────────────┤
//   │ 📁 Sub-folder        ›  │  ← Folder row
//   │ 📄 Health check      2m │  ← Snippet row (active)
//   │ 📄 Pipeline design   1h │  ← Snippet row
//   │                         │
//   │   Empty? Create snippet  │
//   └─────────────────────────┘
//
// FEATURES:
//   - Top search bar with live results across all folders
//   - Breadcrumb navigation (click any segment)
//   - Folder rows: click to navigate in, chevron indicator
//   - Snippet rows: click to activate in CiroPanel
//   - Inline rename (double-click)
//   - Context menu (right-click or ⋯ button)
//   - Pin/unpin, trash, rename
//   - Create dropdown: new snippet or new folder
//
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useRef, useEffect } from 'react';
import type { SnippetItem, SnippetBreadcrumb, CreateSnippetPayload } from '../hooks/useSnippets';
import SnippetCustomizer, { renderSnippetIcon } from './SnippetCustomizer';
import sx from './SnippetsExplorer.module.css';

// ════════════════════════════════════════════════════════════════
// TYPES
// ════════════════════════════════════════════════════════════════

interface SnippetsExplorerProps {
  items: SnippetItem[];
  breadcrumbs: SnippetBreadcrumb[];
  currentFolderId: string | null;
  activeSnippetId: string | null;
  isLoading: boolean;

  onNavigateToFolder: (folderId: string | null) => void;
  onNavigateUp: () => void;
  onOpenSnippet: (snippetId: string) => void;

  onCreateItem: (payload: CreateSnippetPayload) => Promise<SnippetItem | null>;
  onRenameItem: (itemId: string, name: string) => Promise<boolean>;
  onTrashItem: (itemId: string) => Promise<boolean>;
  onTogglePin: (itemId: string) => Promise<boolean>;
  onUpdateItem: (itemId: string, updates: { name?: string; icon?: string | null; color?: string | null }) => Promise<boolean>;

  /** Search across all folders — calls API with search param */
  onSearch?: (query: string) => Promise<SnippetItem[]>;

  onClose: () => void;
}

// ════════════════════════════════════════════════════════════════
// ICONS — Foundry-weight inline SVG
// ════════════════════════════════════════════════════════════════

const Ico = {
  Search: () => (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <circle cx="7" cy="7" r="5" /><path d="M11 11l3.5 3.5" />
    </svg>
  ),
  XSmall: () => (
    <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M12 4L4 12M4 4l8 8" />
    </svg>
  ),
  Folder: () => (
    <svg width="14" height="14" viewBox="0 0 18 18" fill="currentColor">
      <path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" />
    </svg>
  ),
  Snippet: () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round">
      <path d="M10 1.5H4.5A1.5 1.5 0 003 3v10a1.5 1.5 0 001.5 1.5h7A1.5 1.5 0 0013 13V4.5L10 1.5z" />
      <path d="M10 1.5V5h3" />
      <path d="M6 7.5h4M6 10h2.5" />
    </svg>
  ),
  FolderPlus: () => (
    <svg width="13" height="13" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 4.5A1.5 1.5 0 013.5 3h2.879a1 1 0 01.707.293L8.5 4.707a1 1 0 00.707.293H14.5A1.5 1.5 0 0116 6.5v7a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 012 13.5v-9z" />
      <path d="M9 8v5M6.5 10.5h5" />
    </svg>
  ),
  FilePlus: () => (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round">
      <path d="M10 1.5H4.5A1.5 1.5 0 003 3v10a1.5 1.5 0 001.5 1.5h7A1.5 1.5 0 0013 13V4.5L10 1.5z" />
      <path d="M10 1.5V5h3" />
      <path d="M8 7.5v4M6 9.5h4" />
    </svg>
  ),
  Plus: () => (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M8 3v10M3 8h10" />
    </svg>
  ),
  ChevronRight: () => (
    <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <path d="M6 4l4 4-4 4" />
    </svg>
  ),
  X: () => (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M12 4L4 12M4 4l8 8" />
    </svg>
  ),
  MoreH: () => (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
      <circle cx="4" cy="8" r="1.1" /><circle cx="8" cy="8" r="1.1" /><circle cx="12" cy="8" r="1.1" />
    </svg>
  ),
  Pin: ({ filled }: { filled?: boolean }) => (
    <svg width="11" height="11" viewBox="0 0 16 16" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
      <path d="M9.828 2.172l4 4-2.828 2.828-1.414-1.414L6.172 11H4v-2.172l3.414-3.414L6 4l2.828-2.828z" />
    </svg>
  ),
  Pencil: () => (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
      <path d="M11.5 1.5a2 2 0 012.83 2.83L5.5 13.17 2 14l.83-3.5L11.5 1.5z" />
    </svg>
  ),
  Trash: () => (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
      <path d="M2 4h12M5.333 4V2.667a1.333 1.333 0 011.334-1.334h2.666a1.333 1.333 0 011.334 1.334V4" />
      <path d="M12.667 4v9.333a1.333 1.333 0 01-1.334 1.334H4.667a1.333 1.333 0 01-1.334-1.334V4" />
    </svg>
  ),
  Spinner: () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M8 2a6 6 0 106 6" />
    </svg>
  ),
};

// ════════════════════════════════════════════════════════════════
// COMPONENT
// ════════════════════════════════════════════════════════════════

export default function SnippetsExplorer({
  items, breadcrumbs, currentFolderId, activeSnippetId, isLoading,
  onNavigateToFolder, onNavigateUp, onOpenSnippet,
  onCreateItem, onRenameItem, onTrashItem, onTogglePin, onUpdateItem,
  onSearch, onClose,
}: SnippetsExplorerProps) {

  // ── Local state ──
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SnippetItem[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [contextMenuId, setContextMenuId] = useState<string | null>(null);
  const [contextMenuPos, setContextMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [showCreateMenu, setShowCreateMenu] = useState(false);
  const [customizingItem, setCustomizingItem] = useState<{ item: SnippetItem; pos: { x: number; y: number } } | null>(null);

  const renameRef = useRef<HTMLInputElement>(null);
  const contextRef = useRef<HTMLDivElement>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  // ── Close context menu on outside click ──
  useEffect(() => {
    if (!contextMenuId) return;
    const handler = (e: MouseEvent) => {
      if (contextRef.current && !contextRef.current.contains(e.target as Node)) {
        setContextMenuId(null);
        setContextMenuPos(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [contextMenuId]);

  // ── Focus rename input ──
  useEffect(() => {
    if (renamingId && renameRef.current) {
      renameRef.current.focus();
      renameRef.current.select();
    }
  }, [renamingId]);

  // ── Debounced search ──
  useEffect(() => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);

    if (!searchQuery.trim()) {
      setSearchResults(null);
      setIsSearching(false);
      return;
    }

    if (!onSearch) {
      // Local filter fallback
      const q = searchQuery.toLowerCase();
      setSearchResults(items.filter(i => i.name.toLowerCase().includes(q)));
      return;
    }

    setIsSearching(true);
    searchTimerRef.current = setTimeout(async () => {
      try {
        const results = await onSearch(searchQuery.trim());
        setSearchResults(results);
      } catch {
        setSearchResults([]);
      } finally {
        setIsSearching(false);
      }
    }, 200);

    return () => { if (searchTimerRef.current) clearTimeout(searchTimerRef.current); };
  }, [searchQuery, onSearch, items]);

  // ── Handlers ──

  const handleItemClick = useCallback((item: SnippetItem) => {
    if (renamingId) return;
    if (item.type === 'folder') {
      onNavigateToFolder(item.id);
    } else {
      onOpenSnippet(item.id);
    }
    // Clear search on navigation
    setSearchQuery('');
    setSearchResults(null);
  }, [renamingId, onNavigateToFolder, onOpenSnippet]);

  const handleContextMenu = useCallback((e: React.MouseEvent, itemId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenuId(itemId);
    setContextMenuPos({ x: e.clientX, y: e.clientY });
  }, []);

  const handleStartRename = useCallback((item: SnippetItem) => {
    setRenamingId(item.id);
    setRenameValue(item.name);
    setContextMenuId(null);
    setContextMenuPos(null);
  }, []);

  const handleFinishRename = useCallback(async () => {
    if (!renamingId || !renameValue.trim()) {
      setRenamingId(null);
      return;
    }
    await onRenameItem(renamingId, renameValue.trim());
    setRenamingId(null);
  }, [renamingId, renameValue, onRenameItem]);

  const handleRenameKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleFinishRename();
    if (e.key === 'Escape') setRenamingId(null);
  }, [handleFinishRename]);

  const handleCreate = useCallback(async (type: 'folder' | 'snippet') => {
    setShowCreateMenu(false);
    const name = type === 'folder' ? 'New folder' : 'New snippet';
    const item = await onCreateItem({ type, name });
    if (item) {
      setRenamingId(item.id);
      setRenameValue(item.name);
      if (type === 'snippet') onOpenSnippet(item.id);
    }
  }, [onCreateItem, onOpenSnippet]);

  const handleTrash = useCallback(async (itemId: string) => {
    setContextMenuId(null);
    setContextMenuPos(null);
    await onTrashItem(itemId);
  }, [onTrashItem]);

  const handleTogglePin = useCallback(async (itemId: string) => {
    setContextMenuId(null);
    setContextMenuPos(null);
    await onTogglePin(itemId);
  }, [onTogglePin]);

  const handleCustomize = useCallback((item: SnippetItem, pos: { x: number; y: number }) => {
    setContextMenuId(null);
    setContextMenuPos(null);
    setCustomizingItem({ item, pos });
  }, []);

  const handleCustomizerSave = useCallback(async (updates: { name?: string; icon?: string | null; color?: string | null }) => {
    if (!customizingItem) return;
    await onUpdateItem(customizingItem.item.id, updates);
    setCustomizingItem(null);
  }, [customizingItem, onUpdateItem]);

  // ── Utility ──
  const timeAgo = (iso: string): string => {
    const d = Date.now() - new Date(iso).getTime();
    if (d < 60000) return 'now';
    if (d < 3600000) return `${Math.floor(d / 60000)}m`;
    if (d < 86400000) return `${Math.floor(d / 3600000)}h`;
    return `${Math.floor(d / 86400000)}d`;
  };

  // Items to render (search results or folder contents)
  const displayItems = searchResults !== null ? searchResults : items;
  const isInSearchMode = searchResults !== null;

  // ════════════════════════════════════════════════════════════
  // RENDER
  // ════════════════════════════════════════════════════════════

  return (
    <div className={sx.root}>

      {/* ═══ SEARCH BAR ═══ */}
      <div className={sx.searchWrap}>
        <div className={sx.searchBox} ref={searchBoxRef}>
          <span className={sx.searchIcon}><Ico.Search /></span>
          <input
            className={sx.searchInput}
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search snippets…"
            spellCheck={false}
          />
          {searchQuery && (
            <button
              className={sx.searchClear}
              onClick={() => { setSearchQuery(''); setSearchResults(null); }}
            >
              <Ico.XSmall />
            </button>
          )}
        </div>
      </div>

      {/* ═══ TOOLBAR: BREADCRUMBS + ACTIONS ═══ */}
      <div className={sx.toolbar}>
        <div className={sx.toolbarLeft}>
          <div className={sx.breadcrumbs}>
            {breadcrumbs.map((crumb, i) => {
              const isLast = i === breadcrumbs.length - 1;
              return (
                <React.Fragment key={crumb.id ?? 'root'}>
                  {i > 0 && <span className={sx.breadcrumbSep}><Ico.ChevronRight /></span>}
                  <button
                    className={`${sx.breadcrumb} ${isLast ? sx.breadcrumbActive : ''}`}
                    onClick={isLast ? undefined : () => onNavigateToFolder(crumb.id)}
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        </div>

        <div className={sx.toolbarRight}>
          <div className={sx.createWrap}>
            <button
              className={`${sx.btnIcon} ${sx.btnAccent}`}
              onClick={() => setShowCreateMenu(prev => !prev)}
              title="New"
            >
              <Ico.Plus />
            </button>
            {showCreateMenu && (
              <div className={sx.createMenu}>
                <button className={sx.createOption} onClick={() => handleCreate('snippet')}>
                  <span className={sx.createOptionIcon}><Ico.FilePlus /></span>
                  New snippet
                </button>
                <button className={sx.createOption} onClick={() => handleCreate('folder')}>
                  <span className={sx.createOptionIcon}><Ico.FolderPlus /></span>
                  New folder
                </button>
              </div>
            )}
          </div>
          <button className={sx.btnIcon} onClick={onClose} title="Close">
            <Ico.X />
          </button>
        </div>
      </div>

      <div className={sx.divider} />

      {/* ═══ ITEM LIST ═══ */}
      <div className={sx.list}>
        {isLoading || isSearching ? (
          <div className={sx.empty}>
            <span className={sx.spinner}><Ico.Spinner /></span>
            <span className={sx.emptyText}>
              {isSearching ? 'Searching…' : 'Loading…'}
            </span>
          </div>
        ) : displayItems.length === 0 ? (
          <div className={sx.empty}>
            <span className={sx.emptyText}>
              {isInSearchMode
                ? `No results for "${searchQuery}"`
                : currentFolderId
                  ? 'Empty folder'
                  : 'No snippets yet'
              }
            </span>
            {!isInSearchMode && (
              <button className={sx.emptyAction} onClick={() => handleCreate('snippet')}>
                <Ico.Plus /> Create snippet
              </button>
            )}
          </div>
        ) : (
          displayItems.map(item => (
            <div
              key={item.id}
              className={[
                sx.item,
                item.type === 'folder' ? sx.itemFolder : sx.itemSnippet,
                activeSnippetId === item.id ? sx.itemActive : '',
                item.pinned ? sx.itemPinned : '',
              ].filter(Boolean).join(' ')}
              onClick={() => handleItemClick(item)}
              onContextMenu={e => handleContextMenu(e, item.id)}
              onDoubleClick={() => handleStartRename(item)}
            >
              {/* Icon — clickable for snippets to open customizer */}
              <span
                className={`${sx.itemIcon} ${item.type === 'snippet' ? sx.itemIconClickable : ''}`}
                style={item.color ? { color: item.color } : undefined}
                onClick={item.type === 'snippet' ? (e) => {
                  e.stopPropagation();
                  const rect = (e.target as HTMLElement).getBoundingClientRect();
                  handleCustomize(item, { x: rect.right + 4, y: rect.top });
                } : undefined}
              >
                {item.type === 'snippet' && item.icon
                  ? <span className={sx.itemIconCustom}>{renderSnippetIcon(item.icon, item.color)}</span>
                  : item.icon
                    ? <span className={sx.itemEmoji}>{item.icon}</span>
                    : item.type === 'folder'
                      ? <Ico.Folder />
                      : <Ico.Snippet />
                }
              </span>

              {/* Body: name + meta */}
              <div className={sx.itemBody}>
                {renamingId === item.id ? (
                  <input
                    ref={renameRef}
                    className={sx.renameInput}
                    value={renameValue}
                    onChange={e => setRenameValue(e.target.value)}
                    onKeyDown={handleRenameKeyDown}
                    onBlur={handleFinishRename}
                    onClick={e => e.stopPropagation()}
                  />
                ) : (
                  <>
                    <span className={sx.itemName}>{item.name}</span>
                    <span className={sx.itemMeta}>
                      {item.type === 'snippet' && item.metadata?.messageCount != null && (
                        <span>{item.metadata.messageCount} msg</span>
                      )}
                      {item.type === 'snippet' && item.metadata?.intent && (
                        <span className={sx.itemIntent}>{item.metadata.intent}</span>
                      )}
                      {isInSearchMode && item.type === 'folder' && (
                        <span>folder</span>
                      )}
                      <span className={sx.itemTime}>{timeAgo(item.updatedAt)}</span>
                    </span>
                  </>
                )}
              </div>

              {/* Folder chevron */}
              {item.type === 'folder' && renamingId !== item.id && (
                <span className={sx.itemChevron}><Ico.ChevronRight /></span>
              )}

              {/* Hover: more button */}
              {renamingId !== item.id && (
                <div className={sx.itemActions}>
                  <button
                    className={sx.btnMicro}
                    onClick={e => { e.stopPropagation(); handleContextMenu(e, item.id); }}
                  >
                    <Ico.MoreH />
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* ═══ CONTEXT MENU ═══ */}
      {contextMenuId && contextMenuPos && (
        <div
          ref={contextRef}
          className={sx.contextMenu}
          style={{
            top: Math.min(contextMenuPos.y, window.innerHeight - 180),
            left: Math.min(contextMenuPos.x, window.innerWidth - 160),
          }}
        >
          {(() => {
            const source = (searchResults || items);
            const item = source.find(i => i.id === contextMenuId);
            if (!item) return null;
            return (
              <>
                <button className={sx.contextOption} onClick={() => handleStartRename(item)}>
                  <Ico.Pencil /> Rename
                </button>
                {item.type === 'snippet' && (
                  <button className={sx.contextOption} onClick={(e) => {
                    const rect = (e.target as HTMLElement).getBoundingClientRect();
                    handleCustomize(item, { x: rect.right + 4, y: rect.top - 40 });
                  }}>
                    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"><circle cx="8" cy="8" r="3"/><path d="M8 2v2M8 12v2M2 8h2M12 8h2M4.2 4.2l1.4 1.4M10.4 10.4l1.4 1.4M4.2 11.8l1.4-1.4M10.4 5.6l1.4-1.4"/></svg>
                    {' '}Customize
                  </button>
                )}
                <button className={sx.contextOption} onClick={() => handleTogglePin(item.id)}>
                  <Ico.Pin filled={item.pinned} /> {item.pinned ? 'Unpin' : 'Pin'}
                </button>
                <div className={sx.contextDivider} />
                <button className={`${sx.contextOption} ${sx.contextDanger}`} onClick={() => handleTrash(item.id)}>
                  <Ico.Trash /> Delete
                </button>
              </>
            );
          })()}
        </div>
      )}
      {/* ═══ CUSTOMIZER POPOVER ═══ */}
      {customizingItem && (
        <SnippetCustomizer
          name={customizingItem.item.name}
          icon={customizingItem.item.icon}
          color={customizingItem.item.color}
          position={customizingItem.pos}
          onSave={handleCustomizerSave}
          onClose={() => setCustomizingItem(null)}
        />
      )}
    </div>
  );
}