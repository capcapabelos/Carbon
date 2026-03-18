// components/workspace/tabs/pages/folio/FolioEditor.tsx — v1.0
/**
 * Folio Editor — Palantir Foundry Notepad clone
 *
 * Full rich-text editor with:
 *   - Breadcrumb navigation
 *   - Menu bar (File, View, Help)
 *   - Format toolbar (block type, bold/italic/underline, font size, colors, etc.)
 *   - Left sidebar (outline, links, history, info)
 *   - Canvas with A4-style sheet
 *   - contentEditable editing with execCommand
 *   - Collaboration indicator
 *   - Block gripper
 *   - Status bar (Editing mode, Actions, Share)
 *
 * Props:
 *   doc: PageDocument — the document to edit
 *   onBack: () => void — return to page listing
 *   onSave: (content: string) => void — persist content
 */

'use client';

import React, { useState, useCallback, useRef, useEffect } from 'react';
import styles from './folio.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface FolioDoc {
  id: string;
  name: string;
  project_name?: string;
  folder_name?: string;
  metadata?: { content?: string };
  pinned?: boolean;
}

interface FolioEditorProps {
  doc: FolioDoc;
  onBack: () => void;
  onSave?: (content: string) => void;
}

// ============================================================================
// FORMAT COMMANDS
// ============================================================================

function exec(cmd: string, value?: string) {
  document.execCommand(cmd, false, value);
}

function queryCmd(cmd: string): boolean {
  return document.queryCommandState(cmd);
}

// ============================================================================
// TOOLBAR ICONS (inline SVGs)
// ============================================================================

const ICO = {
  undo: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 7h7a3 3 0 110 6H8" /><path d="M6 4L3 7l3 3" /></svg>,
  redo: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M13 7H6a3 3 0 100 6h2" /><path d="M10 4l3 3-3 3" /></svg>,
  bold: <span style={{ fontWeight: 700, fontSize: 14 }}>B</span>,
  italic: <span style={{ fontStyle: 'italic', fontWeight: 600, fontSize: 14 }}>I</span>,
  underline: <span style={{ textDecoration: 'underline', fontWeight: 600, fontSize: 14 }}>U</span>,
  code: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M5 4L2 8l3 4M11 4l3 4-3 4" /></svg>,
  strikethrough: <span style={{ textDecoration: 'line-through', fontWeight: 600, fontSize: 14 }}>S</span>,
  link: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6.5 9.5a3 3 0 004 0l2-2a3 3 0 00-4-4l-1 1" /><path d="M9.5 6.5a3 3 0 00-4 0l-2 2a3 3 0 004 4l1-1" /></svg>,
  more: <svg width={16} height={16} viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle cx="13" cy="8" r="1.3" /></svg>,
  align: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3h12M2 6.5h8M2 10h12M2 13.5h6" /></svg>,
  image: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="2" y="3" width="12" height="10" rx="1.5" /><circle cx="5.5" cy="6.5" r="1.2" /><path d="M2 11l3-3 2 2 3-3 4 4" /></svg>,
  columns: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="2" y="2" width="5" height="12" rx="1" /><rect x="9" y="2" width="5" height="12" rx="1" /></svg>,
  comment: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M2 3a1 1 0 011-1h10a1 1 0 011 1v7a1 1 0 01-1 1H6l-3 3V3z" /></svg>,
  formula: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 3h5l-3 5 3 5H3" /><path d="M10 6h3M10 10h3" /></svg>,
  settings: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="8" r="2" /><path d="M8 2v2M8 12v2M2 8h2M12 8h2M3.8 3.8l1.4 1.4M10.8 10.8l1.4 1.4M3.8 12.2l1.4-1.4M10.8 5.2l1.4-1.4" /></svg>,
  textColor: <svg width={15} height={15} viewBox="0 0 16 16" fill="none"><text x="4" y="11" fontSize="11" fontWeight="700" fill="currentColor">A</text><rect x="3" y="13" width="10" height="2" rx="0.5" fill="#2d72d2" /></svg>,
  highlight: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M3 13l2-2 6-6 2 2-6 6-2 2-2-2z" /><path d="M9 3l4 4" /></svg>,
  widget: <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M7 2v10M2 7h10" /></svg>,
  outline: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M4 3h8M4 6h6M4 9h8M4 12h5" /></svg>,
  docLinks: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M6.5 9.5a2.5 2.5 0 003.5 0l1.5-1.5a2.5 2.5 0 00-3.5-3.5L7 5.5" /><path d="M9.5 6.5a2.5 2.5 0 00-3.5 0L4.5 8a2.5 2.5 0 003.5 3.5L9 10.5" /></svg>,
  history: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="8" r="6" /><path d="M8 5v3l2 1.5" /></svg>,
  docInfo: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M10 2H5a1.5 1.5 0 00-1.5 1.5v9A1.5 1.5 0 005 14h6a1.5 1.5 0 001.5-1.5V5.5L10 2z" /><path d="M10 2v4h2.5" /><path d="M7 8h2M7 10.5h1" /></svg>,
};

// ============================================================================
// BLOCK TYPES
// ============================================================================

const BLOCK_TYPES = [
  { id: 'p', label: 'Paragraph', tag: 'P' },
  { id: 'h1', label: 'Large Heading', tag: 'H1' },
  { id: 'h2', label: 'Medium Heading', tag: 'H2' },
  { id: 'h3', label: 'Small Heading', tag: 'H3' },
  { id: 'blockquote', label: 'Block Quote', tag: 'BLOCKQUOTE' },
  { id: 'pre', label: 'Code Block', tag: 'PRE' },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function FolioEditor({ doc, onBack, onSave }: FolioEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null); // legacy — kept for toolbar commands
  const canvasRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [starred, setStarred] = useState(doc.pinned || false);
  const [blockType, setBlockType] = useState('p');
  const [showBlockMenu, setShowBlockMenu] = useState(false);
  const [fontSize, setFontSize] = useState(15);
  const [activeSidebar, setActiveSidebar] = useState<string | null>(null);
  const [editMode, setEditMode] = useState<'editing' | 'viewing'>('editing');
  const [activePageIdx, setActivePageIdx] = useState(0);

  // Save state
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Formatting state
  const [isBold, setIsBold] = useState(false);
  const [isItalic, setIsItalic] = useState(false);
  const [isUnderline, setIsUnderline] = useState(false);
  const [isStrike, setIsStrike] = useState(false);

  // ── Multi-page state ──
  const PAGE_CONTENT_HEIGHT = 960;
  const [pages, setPages] = useState<Array<{ id: string }>>([
    { id: 'page-1' },
  ]);

  // ── Load initial content into first page ──
  useEffect(() => {
    const firstRef = pageRefs.current[0];
    if (firstRef && doc.metadata?.content) {
      firstRef.innerHTML = doc.metadata.content;
      // Paginate after load — delayed to let the DOM settle
      setTimeout(() => paginateAll(), 150);
    }
  }, [doc.id, doc.metadata?.content]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Collect content from all pages ──
  const collectContent = useCallback((): string => {
    return pageRefs.current
      .filter(Boolean)
      .map(el => el!.innerHTML)
      .join('<div class="page-break" style="page-break-before:always"></div>');
  }, []);

  // ── Debounced auto-save (3s after last edit) ──
  const triggerAutoSave = useCallback(() => {
    setSaveStatus('unsaved');
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      if (!onSave) return;
      setSaveStatus('saving');
      const content = collectContent();
      onSave(content);
      // Assume success after a beat
      setTimeout(() => setSaveStatus('saved'), 500);
    }, 2000);
  }, [onSave, collectContent]);

  // ── Manual save (⌘S) ──
  const manualSave = useCallback(() => {
    if (!onSave) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    setSaveStatus('saving');
    const content = collectContent();
    onSave(content);
    setTimeout(() => setSaveStatus('saved'), 500);
  }, [onSave, collectContent]);

  // Cleanup timer on unmount + final save
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      // Final save on unmount
      if (onSave) {
        const content = pageRefs.current.filter(Boolean).map(el => el!.innerHTML).join('<div class="page-break" style="page-break-before:always"></div>');
        onSave(content);
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Measure content height (temporarily allow overflow) ──
  const measureContentHeight = useCallback((el: HTMLDivElement): number => {
    const prev = el.style.overflow;
    const prevH = el.style.height;
    const prevMax = el.style.maxHeight;
    el.style.overflow = 'visible';
    el.style.height = 'auto';
    el.style.maxHeight = 'none';
    const h = el.scrollHeight;
    el.style.overflow = prev;
    el.style.height = prevH;
    el.style.maxHeight = prevMax;
    return h;
  }, []);

  // ── Core pagination — only call explicitly (paste, load), NOT on every keystroke ──
  const paginateAll = useCallback(() => {
    let idx = 0;
    const MAX = 50;
    let iter = 0;

    const step = () => {
      if (iter++ > MAX) return;
      const el = pageRefs.current[idx];
      if (!el) return;

      const contentH = measureContentHeight(el);
      if (contentH <= PAGE_CONTENT_HEIGHT) {
        // Clean up empty trailing pages
        setPages(prev => {
          if (prev.length <= 1) return prev;
          let last = prev.length - 1;
          while (last > 0) {
            const ref = pageRefs.current[last];
            if (ref && ref.textContent?.trim()) break;
            last--;
          }
          return last < prev.length - 1 ? prev.slice(0, last + 1) : prev;
        });
        return;
      }

      // Find split point
      const children = Array.from(el.childNodes);
      if (children.length <= 1) return;

      let accH = 0;
      let splitAt = children.length;
      for (let i = 0; i < children.length; i++) {
        const child = children[i] as HTMLElement;
        let childH = 24;
        if (child.nodeType === 1 && child.offsetHeight) {
          const cs = getComputedStyle(child);
          childH = child.offsetHeight + (parseInt(cs.marginTop) || 0) + (parseInt(cs.marginBottom) || 0);
        }
        accH += childH;
        if (accH > PAGE_CONTENT_HEIGHT) { splitAt = Math.max(1, i); break; }
      }
      if (splitAt >= children.length) return;

      const overflow: Node[] = [];
      for (let i = splitAt; i < children.length; i++) overflow.push(children[i]);
      if (!overflow.length) return;

      overflow.forEach(n => el.removeChild(n));

      const nextIdx = idx + 1;
      setPages(prev => nextIdx >= prev.length ? [...prev, { id: `page-${Date.now()}-${nextIdx}` }] : prev);

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const nextEl = pageRefs.current[nextIdx];
          if (nextEl) {
            const frag = document.createDocumentFragment();
            overflow.forEach(n => frag.appendChild(n));
            nextEl.insertBefore(frag, nextEl.firstChild);
            idx = nextIdx;
            step();
          }
        });
      });
    };

    step();
  }, [measureContentHeight]);

  // ── Handle input: just trigger auto-save, NO pagination on every keystroke ──
  const handlePageInput = useCallback((_pageIdx: number) => {
    triggerAutoSave();
  }, [triggerAutoSave]);

  // ── Handle paste: paginate after paste ──
  const handlePaste = useCallback((_e: React.ClipboardEvent, _pageIdx: number) => {
    setTimeout(() => paginateAll(), 150);
    triggerAutoSave();
  }, [paginateAll, triggerAutoSave]);

  // ── Handle Enter at bottom of page — check if we need a new page ──
  const checkPageOverflowLight = useCallback((pageIdx: number) => {
    const el = pageRefs.current[pageIdx];
    if (!el) return;
    const h = measureContentHeight(el);
    if (h > PAGE_CONTENT_HEIGHT) {
      paginateAll();
    }
  }, [measureContentHeight, paginateAll]);

  // ── Keyboard handler per page ──
  const handleEditorKeyDown = useCallback((e: React.KeyboardEvent, pageIdx: number) => {
    const m = e.metaKey || e.ctrlKey;
    if (m && e.key === 'b') { e.preventDefault(); exec('bold'); }
    if (m && e.key === 'i') { e.preventDefault(); exec('italic'); }
    if (m && e.key === 'u') { e.preventDefault(); exec('underline'); }
    if (m && e.key === 's') { e.preventDefault(); manualSave(); }

    // Enter — after inserting, check if page overflows
    if (e.key === 'Enter') {
      setTimeout(() => checkPageOverflowLight(pageIdx), 50);
    }

    // Backspace at start of non-first page → merge into previous
    if (e.key === 'Backspace' && pageIdx > 0) {
      const sel = window.getSelection();
      if (sel && sel.isCollapsed) {
        const el = pageRefs.current[pageIdx];
        if (el) {
          const range = sel.getRangeAt(0);
          const preRange = document.createRange();
          preRange.selectNodeContents(el);
          preRange.setEnd(range.startContainer, range.startOffset);
          if (preRange.toString().length === 0) {
            e.preventDefault();
            const prevEl = pageRefs.current[pageIdx - 1];
            if (prevEl) {
              while (el.firstChild) prevEl.appendChild(el.firstChild);
              setPages(prev => prev.filter((_, i) => i !== pageIdx));
              requestAnimationFrame(() => {
                prevEl.focus();
                const newRange = document.createRange();
                newRange.selectNodeContents(prevEl);
                newRange.collapse(false);
                sel.removeAllRanges();
                sel.addRange(newRange);
                checkPageOverflowLight(pageIdx - 1);
              });
            }
          }
        }
      }
    }

    // Arrow Down at end → next page
    if (e.key === 'ArrowDown' && pageIdx < pages.length - 1) {
      const sel = window.getSelection();
      if (sel && sel.isCollapsed) {
        const el = pageRefs.current[pageIdx];
        if (el) {
          const range = sel.getRangeAt(0);
          const postRange = document.createRange();
          postRange.selectNodeContents(el);
          postRange.setStart(range.endContainer, range.endOffset);
          if (postRange.toString().length === 0) {
            e.preventDefault();
            const nextEl = pageRefs.current[pageIdx + 1];
            if (nextEl) {
              nextEl.focus();
              const nr = document.createRange();
              nr.selectNodeContents(nextEl);
              nr.collapse(true);
              sel.removeAllRanges();
              sel.addRange(nr);
            }
          }
        }
      }
    }

    // Arrow Up at start → previous page
    if (e.key === 'ArrowUp' && pageIdx > 0) {
      const sel = window.getSelection();
      if (sel && sel.isCollapsed) {
        const el = pageRefs.current[pageIdx];
        if (el) {
          const range = sel.getRangeAt(0);
          const preRange = document.createRange();
          preRange.selectNodeContents(el);
          preRange.setEnd(range.startContainer, range.startOffset);
          if (preRange.toString().length === 0) {
            e.preventDefault();
            const prevEl = pageRefs.current[pageIdx - 1];
            if (prevEl) {
              prevEl.focus();
              const nr = document.createRange();
              nr.selectNodeContents(prevEl);
              nr.collapse(false);
              sel.removeAllRanges();
              sel.addRange(nr);
            }
          }
        }
      }
    }
  }, [pages.length, manualSave, checkPageOverflowLight]);

  // ── Blur — save if leaving the canvas entirely ──
  const handleBlur = useCallback((e: React.FocusEvent) => {
    const relatedTarget = e.relatedTarget as HTMLElement | null;
    if (relatedTarget && canvasRef.current?.contains(relatedTarget)) return;
    manualSave();
  }, [manualSave]);

  // ── Track formatting state ──
  const updateFormatState = useCallback(() => {
    setIsBold(queryCmd('bold'));
    setIsItalic(queryCmd('italic'));
    setIsUnderline(queryCmd('underline'));
    setIsStrike(queryCmd('strikeThrough'));

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      let node: Node | null = sel.anchorNode;
      // Walk up to find block type within any page
      while (node) {
        if (node.nodeType === 1) {
          const el = node as HTMLElement;
          if (el.getAttribute('data-page-idx') !== null) break; // reached page root
          const tag = el.tagName;
          const match = BLOCK_TYPES.find(b => b.tag === tag);
          if (match) { setBlockType(match.id); break; }
        }
        node = node.parentNode;
      }
    }
  }, []);

  useEffect(() => {
    document.addEventListener('selectionchange', updateFormatState);
    return () => document.removeEventListener('selectionchange', updateFormatState);
  }, [updateFormatState]);

  // ── Block type change ──
  const handleBlockType = useCallback((id: string) => {
    const bt = BLOCK_TYPES.find(b => b.id === id);
    if (bt) exec('formatBlock', `<${bt.tag}>`);
    setBlockType(id);
    setShowBlockMenu(false);
    pageRefs.current[activePageIdx]?.focus();
  }, [activePageIdx]);

  // ── Font size ──
  const changeFontSize = useCallback((delta: number) => {
    setFontSize(prev => {
      const next = Math.max(8, Math.min(72, prev + delta));
      // Apply to active page
      const el = pageRefs.current[activePageIdx];
      if (el) el.style.fontSize = `${next}px`;
      return next;
    });
  }, [activePageIdx]);

  const blockLabel = BLOCK_TYPES.find(b => b.id === blockType)?.label || 'Paragraph';

  return (
    <div className={styles.container}>
      {/* ═══════ BREADCRUMB ═══════ */}
      <div className={styles.breadcrumb}>
        <svg className={styles.breadcrumbLogo} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" onClick={onBack}>
          <rect x="3" y="3" width="14" height="14" rx="2" /><path d="M3 7h14" />
        </svg>
        <span className={styles.breadcrumbSep}>›</span>
        {doc.project_name && (
          <>
            <span className={styles.breadcrumbLink} onClick={onBack}>{doc.project_name}</span>
            <span className={styles.breadcrumbSep}>›</span>
          </>
        )}
        {doc.folder_name && (
          <>
            <span className={styles.breadcrumbLink} onClick={onBack}>{doc.folder_name}</span>
            <span className={styles.breadcrumbSep}>›</span>
          </>
        )}
        <span className={styles.breadcrumbCurrent}>
          {doc.name}
          <svg
            className={`${styles.breadcrumbStar} ${starred ? styles.breadcrumbStarActive : ''}`}
            viewBox="0 0 16 16"
            fill={starred ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth="1.2"
            onClick={() => setStarred(p => !p)}
          >
            <path d="M8 1l2.35 4.76 5.25.77-3.8 3.7.9 5.24L8 13.27l-4.7 2.47.9-5.24-3.8-3.7 5.25-.77z" />
          </svg>
        </span>
      </div>

      {/* ═══════ MENU BAR ═══════ */}
      <div className={styles.menuBar}>
        <button className={styles.menuItem}>File <svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3l2 2 2-2" /></svg></button>
        <button className={styles.menuItem}>View <svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3l2 2 2-2" /></svg></button>
        <button className={styles.menuItem}>Help <svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3l2 2 2-2" /></svg></button>
        <div className={styles.menuSpacer} />
        <div className={styles.menuBadge}>
          <svg width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="3" y="2" width="10" height="12" rx="1.5" /><path d="M6 5h4M6 8h4M6 11h2" /></svg>
          1
        </div>
        {/* Status items on right */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 12 }}>
          <div className={styles.statusDot} style={{ background: saveStatus === 'saved' ? '#238551' : saveStatus === 'saving' ? '#d4a82a' : '#8E8E93' }} />
          <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', marginRight: 4 }}>
            {saveStatus === 'saving' ? 'Saving…' : saveStatus === 'unsaved' ? 'Unsaved' : 'Saved'}
          </span>
          <button className={styles.statusBtn}>
            <svg width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M2 12l3-1L13 3a1.4 1.4 0 00-2-2L3 9l-1 3z" /></svg>
            {editMode === 'editing' ? 'Editing' : 'Viewing'}
            <svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3l2 2 2-2" /></svg>
          </button>
          <button className={styles.statusBtn}>Actions <svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3l2 2 2-2" /></svg></button>
          <button className={styles.statusBtn}>Share</button>
          <button className={styles.toolBtn}>
            <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M2 4h12M2 8h12M2 12h12" /></svg>
          </button>
        </div>
      </div>

      {/* ═══════ FORMAT TOOLBAR ═══════ */}
      <div className={styles.toolbar}>
        {/* Undo / Redo */}
        <button className={styles.toolBtn} onClick={() => exec('undo')} title="Undo">{ICO.undo}</button>
        <button className={styles.toolBtn} onClick={() => exec('redo')} title="Redo">{ICO.redo}</button>
        <div className={styles.toolDivider} />

        {/* + Widget */}
        <button className={styles.toolWidgetBtn} title="Insert widget">
          {ICO.widget} Widget
        </button>
        <div className={styles.toolDivider} />

        {/* Block type */}
        <div style={{ position: 'relative' }}>
          <button className={styles.toolSelect} onClick={() => setShowBlockMenu(p => !p)}>
            <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M2 3h10M2 7h6M2 11h8" /></svg>
            {blockLabel}
            <svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3l2 2 2-2" /></svg>
          </button>
          {showBlockMenu && (
            <div style={{
              position: 'absolute', top: '100%', left: 0, marginTop: 4, width: 180,
              background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border-strong)',
              borderRadius: 6, boxShadow: '0 6px 24px var(--ws-shadow-heavy)', zIndex: 20, padding: '4px 0',
            }}>
              {BLOCK_TYPES.map(bt => (
                <button key={bt.id} onClick={() => handleBlockType(bt.id)} style={{
                  display: 'flex', alignItems: 'center', width: '100%', padding: '7px 14px',
                  border: 'none', background: blockType === bt.id ? 'rgba(45,114,210,0.08)' : 'none',
                  color: blockType === bt.id ? '#2d72d2' : 'var(--ws-text)', fontSize: 13, fontWeight: 500,
                  cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                }}>
                  {bt.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className={styles.toolDivider} />

        {/* Font size */}
        <div className={styles.toolFontSize}>
          <input className={styles.toolFontSizeInput} value={fontSize} onChange={e => { const v = parseInt(e.target.value) || 15; setFontSize(v); if (editorRef.current) editorRef.current.style.fontSize = `${v}px`; }} />
          <div className={styles.toolFontSizeSpinners}>
            <button className={styles.toolFontSizeSpin} onClick={() => changeFontSize(1)}>
              <svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 5l2-2 2 2" /></svg>
            </button>
            <button className={styles.toolFontSizeSpin} onClick={() => changeFontSize(-1)}>
              <svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3l2 2 2-2" /></svg>
            </button>
          </div>
        </div>
        <div className={styles.toolDivider} />

        {/* Inline formatting */}
        <button className={`${styles.toolBtn} ${isBold ? styles.toolBtnActive : ''}`} onClick={() => exec('bold')} title="Bold (⌘B)">{ICO.bold}</button>
        <button className={`${styles.toolBtn} ${isItalic ? styles.toolBtnActive : ''}`} onClick={() => exec('italic')} title="Italic (⌘I)">{ICO.italic}</button>
        <button className={`${styles.toolBtn} ${isUnderline ? styles.toolBtnActive : ''}`} onClick={() => exec('underline')} title="Underline (⌘U)">{ICO.underline}</button>
        <button className={styles.toolBtn} onClick={() => exec('insertHTML', '<code>code</code>')} title="Inline code">{ICO.code}</button>
        <button className={`${styles.toolBtn} ${isStrike ? styles.toolBtnActive : ''}`} onClick={() => exec('strikeThrough')} title="Strikethrough">{ICO.strikethrough}</button>
        <button className={styles.toolBtn} title="Text color">{ICO.textColor}</button>
        <button className={styles.toolBtn} title="Highlight">{ICO.highlight}</button>
        <button className={styles.toolBtn} onClick={() => { const url = prompt('URL:'); if (url) exec('createLink', url); }} title="Link">{ICO.link}</button>
        <button className={styles.toolBtn} title="More…">{ICO.more}</button>
        <div className={styles.toolDivider} />

        {/* Align / media */}
        <button className={styles.toolBtn} title="Alignment">{ICO.align}</button>
        <div className={styles.toolDivider} />
        <button className={styles.toolBtn} title="Image">{ICO.image}</button>
        <button className={styles.toolBtn} title="Columns">{ICO.columns}</button>
        <button className={styles.toolBtn} title="Comment">{ICO.comment}</button>
        <button className={styles.toolBtn} title="Formula">{ICO.formula}</button>

        {/* Spacer + Settings */}
        <div className={styles.toolbarEnd}>
          <button className={styles.toolBtn} title="Settings">{ICO.settings}</button>
        </div>
      </div>

      {/* ═══════ BODY ═══════ */}
      <div className={styles.body}>
        {/* Left sidebar */}
        <div className={styles.sidebar}>
          <button className={`${styles.sidebarBtn} ${activeSidebar === 'outline' ? styles.sidebarBtnActive : ''}`} onClick={() => setActiveSidebar(p => p === 'outline' ? null : 'outline')} title="Outline">{ICO.outline}</button>
          <button className={`${styles.sidebarBtn} ${activeSidebar === 'links' ? styles.sidebarBtnActive : ''}`} onClick={() => setActiveSidebar(p => p === 'links' ? null : 'links')} title="Document links">{ICO.docLinks}</button>
          <button className={`${styles.sidebarBtn} ${activeSidebar === 'history' ? styles.sidebarBtnActive : ''}`} onClick={() => setActiveSidebar(p => p === 'history' ? null : 'history')} title="Version history">{ICO.history}</button>
          <button className={`${styles.sidebarBtn} ${activeSidebar === 'info' ? styles.sidebarBtnActive : ''}`} onClick={() => setActiveSidebar(p => p === 'info' ? null : 'info')} title="Document info">{ICO.docInfo}</button>
        </div>

        {/* Canvas — multi-page */}
        <div className={styles.canvasArea} ref={canvasRef}>
          {pages.map((page, idx) => (
            <div key={page.id} className={styles.sheet} style={{ animationDelay: `${idx * 0.06}s` }}>
              {/* Collab indicator — first page only */}
              {idx === 0 && (
                <div className={styles.collab}>
                  <span>You, now</span>
                  <div className={styles.collabAvatar}>Y</div>
                </div>
              )}

              {/* Page number indicator */}
              {pages.length > 1 && (
                <div className={styles.pageNumber}>{idx + 1}</div>
              )}

              {/* Editable content */}
              <div
                ref={el => { pageRefs.current[idx] = el; }}
                className={styles.editorContent}
                contentEditable={editMode === 'editing'}
                suppressContentEditableWarning
                onInput={() => handlePageInput(idx)}
                onBlur={handleBlur}
                onKeyDown={e => handleEditorKeyDown(e, idx)}
                onPaste={e => handlePaste(e, idx)}
                onFocus={() => setActivePageIdx(idx)}
                data-page-idx={idx}
                data-placeholder={idx === 0 ? 'Start typing, or press / to insert a widget…' : ''}
                spellCheck
              />

              {/* Block gripper — shown on active page */}
              {activePageIdx === idx && (
                <div className={styles.blockGripper}>
                  <svg className={styles.gripperDots} viewBox="0 0 20 20" fill="currentColor">
                    <circle cx="7" cy="5" r="1.3" /><circle cx="13" cy="5" r="1.3" />
                    <circle cx="7" cy="10" r="1.3" /><circle cx="13" cy="10" r="1.3" />
                    <circle cx="7" cy="15" r="1.3" /><circle cx="13" cy="15" r="1.3" />
                  </svg>
                  <svg className={styles.gripperMenu} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M3 4.5l3 3 3-3" />
                  </svg>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}