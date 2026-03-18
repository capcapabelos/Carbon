// components/workspace/tabs/pages/folio/FolioEditor.tsx — v4.0
/**
 * Folio Editor — Clean build
 *
 * Architecture: SINGLE contentEditable.
 * Pages: Visual spacers with dynamic height so every page is exactly the same.
 * Spacer height = remaining_space_on_page + 48px bottom_pad + 24px gap + 48px top_pad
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
  userId: string;
  onBack: () => void;
  onSave?: (content: string) => void;
}

// ============================================================================
// HELPERS
// ============================================================================

function exec(cmd: string, value?: string) { document.execCommand(cmd, false, value); }
function queryCmd(cmd: string): boolean { return document.queryCommandState(cmd); }

// Save endpoint
const SAVE_URL = '/api/pages/save';

// Page geometry (must match CSS)
const PAGE_CONTENT_H = 928;   // 1056px sheet - 64px top pad - 64px bottom pad
const PAGE_PAD = 48;          // visual padding in the break spacer
const PAGE_GAP = 24;          // gap between sheets (+ 1px border top + 1px border bottom = 26)
const SPACER_FIXED = PAGE_PAD + PAGE_GAP + PAGE_PAD + 2; // 122px

// ============================================================================
// ICONS
// ============================================================================

const I = {
  undo: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 7h7a3 3 0 110 6H8"/><path d="M6 4L3 7l3 3"/></svg>,
  redo: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M13 7H6a3 3 0 100 6h2"/><path d="M10 4l3 3-3 3"/></svg>,
  bold: <span style={{fontWeight:700,fontSize:14}}>B</span>,
  italic: <span style={{fontStyle:'italic',fontWeight:600,fontSize:14}}>I</span>,
  underline: <span style={{textDecoration:'underline',fontWeight:600,fontSize:14}}>U</span>,
  strike: <span style={{textDecoration:'line-through',fontWeight:600,fontSize:14}}>S</span>,
  code: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M5 4L2 8l3 4M11 4l3 4-3 4"/></svg>,
  link: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6.5 9.5a3 3 0 004 0l2-2a3 3 0 00-4-4l-1 1"/><path d="M9.5 6.5a3 3 0 00-4 0l-2 2a3 3 0 004 4l1-1"/></svg>,
  align: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3h12M2 6.5h8M2 10h12M2 13.5h6"/></svg>,
  image: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.5" cy="6.5" r="1.2"/><path d="M2 11l3-3 2 2 3-3 4 4"/></svg>,
  comment: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M2 3a1 1 0 011-1h10a1 1 0 011 1v7a1 1 0 01-1 1H6l-3 3V3z"/></svg>,
  more: <svg width={16} height={16} viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.3"/><circle cx="8" cy="8" r="1.3"/><circle cx="13" cy="8" r="1.3"/></svg>,
  settings: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="8" r="2"/><path d="M8 2v2M8 12v2M2 8h2M12 8h2M3.8 3.8l1.4 1.4M10.8 10.8l1.4 1.4M3.8 12.2l1.4-1.4M10.8 5.2l1.4-1.4"/></svg>,
  textColor: <svg width={15} height={15} viewBox="0 0 16 16" fill="none"><text x="4" y="11" fontSize="11" fontWeight="700" fill="currentColor">A</text><rect x="3" y="13" width="10" height="2" rx="0.5" fill="#2d72d2"/></svg>,
  highlight: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M3 13l2-2 6-6 2 2-6 6-2 2-2-2z"/><path d="M9 3l4 4"/></svg>,
  widget: <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M7 2v10M2 7h10"/></svg>,
  outline: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M4 3h8M4 6h6M4 9h8M4 12h5"/></svg>,
  docLinks: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M6.5 9.5a2.5 2.5 0 003.5 0l1.5-1.5a2.5 2.5 0 00-3.5-3.5L7 5.5"/><path d="M9.5 6.5a2.5 2.5 0 00-3.5 0L4.5 8a2.5 2.5 0 003.5 3.5L9 10.5"/></svg>,
  history: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="8" r="6"/><path d="M8 5v3l2 1.5"/></svg>,
  docInfo: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M10 2H5a1.5 1.5 0 00-1.5 1.5v9A1.5 1.5 0 005 14h6a1.5 1.5 0 001.5-1.5V5.5L10 2z"/><path d="M10 2v4h2.5"/><path d="M7 8h2M7 10.5h1"/></svg>,
  chev: <svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3l2 2 2-2"/></svg>,
};

// ============================================================================
// BLOCK TYPES
// ============================================================================

const BLOCKS = [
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

export default function FolioEditor({ doc, userId, onBack, onSave }: FolioEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const [starred, setStarred] = useState(doc.pinned || false);
  const [blockType, setBlockType] = useState('p');
  const [showBlockMenu, setShowBlockMenu] = useState(false);
  const [fontSize, setFontSize] = useState(15);
  const [activeSidebar, setActiveSidebar] = useState<string | null>(null);
  const [editMode] = useState<'editing' | 'viewing'>('editing');
  const [pageCount, setPageCount] = useState(1);

  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isBold, setIsBold] = useState(false);
  const [isItalic, setIsItalic] = useState(false);
  const [isUnderline, setIsUnderline] = useState(false);
  const [isStrike, setIsStrike] = useState(false);
  const isPaginating = useRef(false);
  const paginateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ════════════════════════════════════════════════════════════
  // SAVE
  // ════════════════════════════════════════════════════════════

  // ════════════════════════════════════════════════════════════
  // AUTOSAVE SYSTEM — Notion-style, 6 layers of protection
  //
  // 1. Debounced save: 1.5s after last keystroke
  // 2. Periodic save: every 30s if dirty
  // 3. visibilitychange: save when tab becomes hidden (switch tab, minimize)
  // 4. beforeunload: sendBeacon on page refresh / close
  // 5. pagehide: sendBeacon on mobile Safari
  // 6. React unmount: save when navigating within the SPA
  //
  // All saves go through `persistNow()` which does a real fetch,
  // waits for the server response, and retries once on failure.
  // Beacon saves use navigator.sendBeacon for fire-and-forget reliability.
  // ════════════════════════════════════════════════════════════

  const getCleanContent = useCallback((): string => {
    const el = editorRef.current;
    if (!el) return '';
    const clone = el.cloneNode(true) as HTMLDivElement;
    clone.querySelectorAll('[data-page-break]').forEach(pb => pb.remove());
    return clone.innerHTML;
  }, []);

  /** The content snapshot from the last successful save */
  const lastSavedContent = useRef<string>(doc.metadata?.content || '');
  const isDirty = useRef(false);
  const isSaving = useRef(false);

  /** Mark content as dirty (called on every input) */
  const markDirty = useCallback(() => {
    isDirty.current = true;
    setSaveStatus('unsaved');
  }, []);

  /** Real save via fetch — waits for server OK, retries once */
  const persistNow = useCallback(async (): Promise<boolean> => {
    if (!userId || !doc.id) return false;
    const content = getCleanContent();

    // Skip if nothing changed
    if (content === lastSavedContent.current) {
      isDirty.current = false;
      setSaveStatus('saved');
      return true;
    }

    if (isSaving.current) return false; // prevent concurrent saves
    isSaving.current = true;
    setSaveStatus('saving');

    const body = JSON.stringify({ fileId: doc.id, userId, content });

    let ok = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(SAVE_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        if (res.ok) {
          ok = true;
          break;
        }
      } catch {
        // network error — retry
      }
      // Brief delay before retry
      if (attempt === 0) await new Promise(r => setTimeout(r, 500));
    }

    isSaving.current = false;

    if (ok) {
      lastSavedContent.current = content;
      isDirty.current = false;
      setSaveStatus('saved');
      // Also notify parent if provided
      onSave?.(content);
    } else {
      setSaveStatus('unsaved');
    }

    return ok;
  }, [userId, doc.id, getCleanContent, onSave]);

  /** Fire-and-forget save via sendBeacon — for unload/pagehide */
  const beaconSave = useCallback(() => {
    if (!isDirty.current || !userId || !doc.id) return;
    const content = getCleanContent();
    if (content === lastSavedContent.current) return;

    const body = JSON.stringify({ fileId: doc.id, userId, content });
    try {
      navigator.sendBeacon(SAVE_URL, new Blob([body], { type: 'application/json' }));
    } catch {
      // sendBeacon not available — last resort fetch
      try { fetch(SAVE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }); } catch {}
    }
  }, [userId, doc.id, getCleanContent]);

  // ── Layer 1: Debounced save (1.5s after last edit) ──
  const triggerAutoSave = useCallback(() => {
    markDirty();
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { persistNow(); }, 1500);
  }, [markDirty, persistNow]);

  // ── Layer 2: Periodic save (every 30s if dirty) ──
  useEffect(() => {
    const interval = setInterval(() => {
      if (isDirty.current && !isSaving.current) persistNow();
    }, 30_000);
    return () => clearInterval(interval);
  }, [persistNow]);

  // ── Layer 3: visibilitychange — save when tab hidden ──
  useEffect(() => {
    const handler = () => {
      if (document.visibilityState === 'hidden' && isDirty.current) {
        // Use beacon for reliability (tab may be killed before fetch completes)
        beaconSave();
      }
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [beaconSave]);

  // ── Layer 4: beforeunload — save on refresh / close tab ──
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDirty.current) {
        beaconSave();
        // Show browser "unsaved changes" dialog
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [beaconSave]);

  // ── Layer 5: pagehide — save on mobile Safari ──
  useEffect(() => {
    const handler = () => {
      if (isDirty.current) beaconSave();
    };
    window.addEventListener('pagehide', handler);
    return () => window.removeEventListener('pagehide', handler);
  }, [beaconSave]);

  // ── Layer 6: React unmount — save on SPA navigation ──
  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (isDirty.current) {
        // Can't do async in cleanup — use beacon
        const el = editorRef.current;
        if (el && userId && doc.id) {
          const clone = el.cloneNode(true) as HTMLDivElement;
          clone.querySelectorAll('[data-page-break]').forEach(pb => pb.remove());
          const content = clone.innerHTML;
          if (content !== lastSavedContent.current) {
            const body = JSON.stringify({ fileId: doc.id, userId, content });
            try {
              navigator.sendBeacon(SAVE_URL, new Blob([body], { type: 'application/json' }));
            } catch {
              try { fetch(SAVE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }); } catch {}
            }
          }
        }
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Manual save (Cmd+S) */
  const manualSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    persistNow();
  }, [persistNow]);

  // ════════════════════════════════════════════════════════════
  // REPAGINATE — insert visual page-break spacers
  //
  // For each top-level child, accumulate height.
  // When accumulated > PAGE_CONTENT_H, insert spacer BEFORE that child.
  // Spacer height = (PAGE_CONTENT_H - prevAccH) + 120
  // This fills the remaining page + gap + next page top padding.
  // Result: every page is exactly 1056px visually.
  // ════════════════════════════════════════════════════════════

  const repaginate = useCallback(() => {
    const el = editorRef.current;
    if (!el || isPaginating.current) return;
    isPaginating.current = true;

    // ── 1. Anchor scroll to caret position ──
    // Record the caret's position relative to the viewport BEFORE any DOM changes.
    const sel = window.getSelection();
    let savedRange: Range | null = null;
    let caretViewportY: number | null = null;
    const canvasEl = el.closest(`.${styles.canvasArea}`) as HTMLElement | null;

    if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      savedRange = sel.getRangeAt(0).cloneRange();
      try {
        const caretRect = savedRange.getBoundingClientRect();
        if (caretRect && caretRect.height > 0) {
          caretViewportY = caretRect.top;
        }
      } catch {}
    }

    // Also record scroll-anchor: a visible content node's offset
    let anchorNode: HTMLElement | null = null;
    let anchorOffsetBefore = 0;
    if (!caretViewportY && canvasEl) {
      // Find first visible content child (not a spacer) as anchor
      const canvasRect = canvasEl.getBoundingClientRect();
      const scrollTop = canvasEl.scrollTop;
      for (const child of Array.from(el.children)) {
        if ((child as HTMLElement).hasAttribute?.('data-page-break')) continue;
        const rect = (child as HTMLElement).getBoundingClientRect();
        if (rect.bottom > canvasRect.top && rect.top < canvasRect.bottom) {
          anchorNode = child as HTMLElement;
          anchorOffsetBefore = rect.top;
          break;
        }
      }
    }

    // ── 2. Remove existing spacers ──
    el.querySelectorAll('[data-page-break]').forEach(pb => pb.remove());

    // ── 3. Measure children and compute break positions ──
    let accH = 0;
    let pageNum = 1;
    const children = Array.from(el.childNodes);
    const spacersToInsert: Array<{ before: Node; remain: number; page: number }> = [];

    for (const child of children) {
      let childH: number;

      if (child.nodeType === Node.ELEMENT_NODE) {
        const htmlChild = child as HTMLElement;
        const cs = getComputedStyle(htmlChild);
        childH = htmlChild.offsetHeight
          + (parseFloat(cs.marginTop) || 0)
          + (parseFloat(cs.marginBottom) || 0);
      } else if (child.nodeType === Node.TEXT_NODE) {
        const span = document.createElement('span');
        child.parentNode!.insertBefore(span, child);
        span.appendChild(child);
        childH = span.offsetHeight || 24;
        span.parentNode!.insertBefore(child, span);
        span.remove();
      } else {
        childH = 0;
      }

      if (childH <= 0) continue;

      if (accH > 0 && accH + childH > PAGE_CONTENT_H) {
        const remain = PAGE_CONTENT_H - accH;
        spacersToInsert.push({ before: child, remain: Math.max(0, remain), page: pageNum });
        pageNum++;
        accH = childH;
      } else {
        accH += childH;
      }
    }

    // ── 4. Insert spacers (reverse order) ──
    for (let i = spacersToInsert.length - 1; i >= 0; i--) {
      const { before, remain, page } = spacersToInsert[i];
      const spacer = document.createElement('div');
      spacer.setAttribute('data-page-break', 'true');
      spacer.setAttribute('data-page-label', `Page ${page}`);
      spacer.setAttribute('contenteditable', 'false');

      const totalH = remain + SPACER_FIXED;
      spacer.style.height = `${totalH}px`;
      spacer.style.setProperty('--remain', `${remain}px`);

      el.insertBefore(spacer, before);
    }

    setPageCount(pageNum);

    // Pad bottom for last page
    const lastPageRemain = Math.max(0, PAGE_CONTENT_H - accH);
    el.style.paddingBottom = `${lastPageRemain + PAGE_PAD}px`;

    // ── 5. Restore caret ──
    if (savedRange && sel) {
      try {
        sel.removeAllRanges();
        sel.addRange(savedRange);
      } catch {
        try {
          const r = document.createRange();
          r.selectNodeContents(el);
          r.collapse(false);
          sel.removeAllRanges();
          sel.addRange(r);
        } catch {}
      }
    }

    // ── 6. Restore scroll position anchored to caret ──
    if (canvasEl) {
      if (caretViewportY !== null && savedRange && sel && sel.rangeCount > 0) {
        // Scroll so that the caret is at the same viewport Y as before
        try {
          const newCaretRect = sel.getRangeAt(0).getBoundingClientRect();
          if (newCaretRect && newCaretRect.height > 0) {
            const drift = newCaretRect.top - caretViewportY;
            if (Math.abs(drift) > 2) {
              canvasEl.scrollTop += drift;
            }
          }
        } catch {}
      } else if (anchorNode && anchorNode.isConnected) {
        // Fallback: anchor to the visible content node
        const newRect = anchorNode.getBoundingClientRect();
        const drift = newRect.top - anchorOffsetBefore;
        if (Math.abs(drift) > 2) {
          canvasEl.scrollTop += drift;
        }
      }
    }

    isPaginating.current = false;
  }, []);

  const scheduleRepaginate = useCallback(() => {
    if (paginateTimer.current) clearTimeout(paginateTimer.current);
    paginateTimer.current = setTimeout(repaginate, 180);
  }, [repaginate]);

  // ════════════════════════════════════════════════════════════
  // LOAD
  // ════════════════════════════════════════════════════════════

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    el.innerHTML = doc.metadata?.content || '';
    setTimeout(repaginate, 200);
  }, [doc.id, doc.metadata?.content, repaginate]);

  // ════════════════════════════════════════════════════════════
  // HANDLERS
  // ════════════════════════════════════════════════════════════

  const handleInput = useCallback(() => {
    triggerAutoSave();
    scheduleRepaginate();
  }, [triggerAutoSave, scheduleRepaginate]);

  const handlePaste = useCallback(() => {
    triggerAutoSave();
    setTimeout(repaginate, 200);
  }, [triggerAutoSave, repaginate]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    const m = e.metaKey || e.ctrlKey;
    if (m && e.key === 'b') { e.preventDefault(); exec('bold'); }
    if (m && e.key === 'i') { e.preventDefault(); exec('italic'); }
    if (m && e.key === 'u') { e.preventDefault(); exec('underline'); }
    if (m && e.key === 's') { e.preventDefault(); manualSave(); }
  }, [manualSave]);

  const handleBlur = useCallback(() => {
    // Save immediately when editor loses focus
    if (isDirty.current) persistNow();
  }, [persistNow]);

  // ════════════════════════════════════════════════════════════
  // FORMAT TRACKING
  // ════════════════════════════════════════════════════════════

  const updateFormatState = useCallback(() => {
    setIsBold(queryCmd('bold'));
    setIsItalic(queryCmd('italic'));
    setIsUnderline(queryCmd('underline'));
    setIsStrike(queryCmd('strikeThrough'));
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      let node: Node | null = sel.anchorNode;
      while (node) {
        if (node.nodeType === 1) {
          const el = node as HTMLElement;
          if (el.contentEditable === 'true') break;
          const match = BLOCKS.find(b => b.tag === el.tagName);
          if (match) { setBlockType(match.id); return; }
        }
        node = node.parentNode;
      }
      setBlockType('p');
    }
  }, []);

  useEffect(() => {
    document.addEventListener('selectionchange', updateFormatState);
    return () => document.removeEventListener('selectionchange', updateFormatState);
  }, [updateFormatState]);

  // ════════════════════════════════════════════════════════════
  // TOOLBAR ACTIONS
  // ════════════════════════════════════════════════════════════

  const handleBlockType = useCallback((id: string) => {
    const bt = BLOCKS.find(b => b.id === id);
    if (bt) exec('formatBlock', `<${bt.tag}>`);
    setBlockType(id);
    setShowBlockMenu(false);
    editorRef.current?.focus();
    scheduleRepaginate();
  }, [scheduleRepaginate]);

  const changeFontSize = useCallback((delta: number) => {
    setFontSize(prev => {
      const next = Math.max(8, Math.min(72, prev + delta));
      if (editorRef.current) editorRef.current.style.fontSize = `${next}px`;
      scheduleRepaginate();
      return next;
    });
  }, [scheduleRepaginate]);

  const blockLabel = BLOCKS.find(b => b.id === blockType)?.label || 'Paragraph';

  // ══════════════════════════════════════════════════════════
  // RENDER
  // ══════════════════════════════════════════════════════════

  return (
    <div className={styles.container}>

      {/* BREADCRUMB */}
      <div className={styles.breadcrumb}>
        <svg className={styles.breadcrumbLogo} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" onClick={onBack}>
          <rect x="3" y="3" width="14" height="14" rx="2"/><path d="M3 7h14"/>
        </svg>
        <span className={styles.breadcrumbSep}>›</span>
        {doc.project_name && (<><span className={styles.breadcrumbLink} onClick={onBack}>{doc.project_name}</span><span className={styles.breadcrumbSep}>›</span></>)}
        {doc.folder_name && (<><span className={styles.breadcrumbLink} onClick={onBack}>{doc.folder_name}</span><span className={styles.breadcrumbSep}>›</span></>)}
        <span className={styles.breadcrumbCurrent}>
          {doc.name}
          <svg className={`${styles.breadcrumbStar} ${starred ? styles.breadcrumbStarActive : ''}`} viewBox="0 0 16 16" fill={starred ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.2" onClick={() => setStarred(p => !p)}>
            <path d="M8 1l2.35 4.76 5.25.77-3.8 3.7.9 5.24L8 13.27l-4.7 2.47.9-5.24-3.8-3.7 5.25-.77z"/>
          </svg>
        </span>
      </div>

      {/* MENU BAR */}
      <div className={styles.menuBar}>
        <button className={styles.menuItem}>File {I.chev}</button>
        <button className={styles.menuItem}>View {I.chev}</button>
        <button className={styles.menuItem}>Help {I.chev}</button>
        <div className={styles.menuSpacer}/>
        <div className={styles.menuBadge}>
          <svg width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="3" y="2" width="10" height="12" rx="1.5"/><path d="M6 5h4M6 8h4M6 11h2"/></svg>
          {pageCount}
        </div>
        <div style={{display:'flex',alignItems:'center',gap:8,marginLeft:12}}>
          <div className={styles.statusDot} style={{background: saveStatus==='saved'?'#238551':saveStatus==='saving'?'#d4a82a':'#8E8E93'}}/>
          <span style={{fontSize:11,color:'var(--ws-text-tertiary)',marginRight:4}}>
            {saveStatus==='saving'?'Saving…':saveStatus==='unsaved'?'Unsaved':'Saved'}
          </span>
          <button className={styles.statusBtn}>
            <svg width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M2 12l3-1L13 3a1.4 1.4 0 00-2-2L3 9l-1 3z"/></svg>
            {editMode==='editing'?'Editing':'Viewing'} {I.chev}
          </button>
          <button className={styles.statusBtn}>Actions {I.chev}</button>
          <button className={styles.statusBtn}>Share</button>
        </div>
      </div>

      {/* TOOLBAR */}
      <div className={styles.toolbar}>
        <button className={styles.toolBtn} onClick={()=>exec('undo')} title="Undo">{I.undo}</button>
        <button className={styles.toolBtn} onClick={()=>exec('redo')} title="Redo">{I.redo}</button>
        <div className={styles.toolDivider}/>
        <button className={styles.toolWidgetBtn} title="Insert widget">{I.widget} Widget</button>
        <div className={styles.toolDivider}/>

        <div style={{position:'relative'}}>
          <button className={styles.toolSelect} onClick={()=>setShowBlockMenu(p=>!p)}>
            <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M2 3h10M2 7h6M2 11h8"/></svg>
            {blockLabel} {I.chev}
          </button>
          {showBlockMenu && (
            <div style={{position:'absolute',top:'100%',left:0,marginTop:4,width:180,background:'var(--ws-bg-elevated)',border:'1px solid var(--ws-border-strong)',borderRadius:6,boxShadow:'0 6px 24px var(--ws-shadow-heavy)',zIndex:20,padding:'4px 0'}}>
              {BLOCKS.map(bt=>(
                <button key={bt.id} onClick={()=>handleBlockType(bt.id)} style={{display:'flex',alignItems:'center',width:'100%',padding:'7px 14px',border:'none',background:blockType===bt.id?'rgba(45,114,210,0.08)':'none',color:blockType===bt.id?'#2d72d2':'var(--ws-text)',fontSize:13,fontWeight:500,cursor:'pointer',fontFamily:'inherit',textAlign:'left'}}>
                  {bt.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className={styles.toolDivider}/>

        <div className={styles.toolFontSize}>
          <input className={styles.toolFontSizeInput} value={fontSize} onChange={e=>{const v=parseInt(e.target.value)||15;setFontSize(v);if(editorRef.current)editorRef.current.style.fontSize=`${v}px`;scheduleRepaginate();}}/>
          <div className={styles.toolFontSizeSpinners}>
            <button className={styles.toolFontSizeSpin} onClick={()=>changeFontSize(1)}><svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 5l2-2 2 2"/></svg></button>
            <button className={styles.toolFontSizeSpin} onClick={()=>changeFontSize(-1)}><svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3l2 2 2-2"/></svg></button>
          </div>
        </div>
        <div className={styles.toolDivider}/>

        <button className={`${styles.toolBtn} ${isBold?styles.toolBtnActive:''}`} onClick={()=>exec('bold')} title="Bold">{I.bold}</button>
        <button className={`${styles.toolBtn} ${isItalic?styles.toolBtnActive:''}`} onClick={()=>exec('italic')} title="Italic">{I.italic}</button>
        <button className={`${styles.toolBtn} ${isUnderline?styles.toolBtnActive:''}`} onClick={()=>exec('underline')} title="Underline">{I.underline}</button>
        <button className={styles.toolBtn} onClick={()=>exec('insertHTML','<code>code</code>')} title="Code">{I.code}</button>
        <button className={`${styles.toolBtn} ${isStrike?styles.toolBtnActive:''}`} onClick={()=>exec('strikeThrough')} title="Strikethrough">{I.strike}</button>
        <button className={styles.toolBtn} title="Text color">{I.textColor}</button>
        <button className={styles.toolBtn} title="Highlight">{I.highlight}</button>
        <button className={styles.toolBtn} onClick={()=>{const url=prompt('URL:');if(url)exec('createLink',url);}} title="Link">{I.link}</button>
        <button className={styles.toolBtn} title="More">{I.more}</button>
        <div className={styles.toolDivider}/>
        <button className={styles.toolBtn} title="Align">{I.align}</button>
        <div className={styles.toolDivider}/>
        <button className={styles.toolBtn} title="Image">{I.image}</button>
        <button className={styles.toolBtn} title="Comment">{I.comment}</button>
        <div className={styles.toolbarEnd}>
          <button className={styles.toolBtn} title="Settings">{I.settings}</button>
        </div>
      </div>

      {/* BODY */}
      <div className={styles.body}>
        <div className={styles.sidebar}>
          <button className={`${styles.sidebarBtn} ${activeSidebar==='outline'?styles.sidebarBtnActive:''}`} onClick={()=>setActiveSidebar(p=>p==='outline'?null:'outline')} title="Outline">{I.outline}</button>
          <button className={`${styles.sidebarBtn} ${activeSidebar==='links'?styles.sidebarBtnActive:''}`} onClick={()=>setActiveSidebar(p=>p==='links'?null:'links')} title="Links">{I.docLinks}</button>
          <button className={`${styles.sidebarBtn} ${activeSidebar==='history'?styles.sidebarBtnActive:''}`} onClick={()=>setActiveSidebar(p=>p==='history'?null:'history')} title="History">{I.history}</button>
          <button className={`${styles.sidebarBtn} ${activeSidebar==='info'?styles.sidebarBtnActive:''}`} onClick={()=>setActiveSidebar(p=>p==='info'?null:'info')} title="Info">{I.docInfo}</button>
        </div>

        <div className={styles.canvasArea}>
          <div className={styles.paperWrapper}>
            <div className={styles.collab}>
              <span>You, now</span>
              <div className={styles.collabAvatar}>Y</div>
            </div>

            <div
              ref={editorRef}
              className={styles.editorContent}
              contentEditable={editMode==='editing'}
              suppressContentEditableWarning
              onInput={handleInput}
              onPaste={handlePaste}
              onKeyDown={handleKeyDown}
              onBlur={handleBlur}
              data-placeholder="Start typing, or press / to insert a widget…"
              spellCheck
            />
          </div>
        </div>
      </div>
    </div>
  );
}