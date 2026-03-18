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
import { BlockPicker, BlockHandle, ResourcePicker, type ResourceItem } from './blocks';
import { BlockSidebar, type BlockData, type CurrentDateSettings, type LaTeXSettings, type TableSettings } from './sidebar';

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
  /** Called when user clicks a resource link — parent handles navigation */
  onNavigate?: (target: {
    type: string;
    projectId: string;
    itemId: string;
    name: string;
    projectName?: string;
    sourceId?: string;
    url?: string;
    metadata?: Record<string, any>;
  }) => void;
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

export default function FolioEditor({ doc, userId, onBack, onNavigate }: FolioEditorProps) {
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
  const paginateTimer = useRef<number | null>(null);
  const [showBlockPicker, setShowBlockPicker] = useState(false);
  const [showResourcePicker, setShowResourcePicker] = useState(false);
  /** Saved selection range — captured before opening BlockPicker so we know where to insert */
  const savedSelRange = useRef<Range | null>(null);

  // ── Block system ──
  const [activeBlock, setActiveBlock] = useState<BlockData | null>(null);
  const [activeBlockEl, setActiveBlockEl] = useState<HTMLElement | null>(null);
  const blockCounter = useRef(0);
  const canvasAreaRef = useRef<HTMLDivElement>(null);

  // ════════════════════════════════════════════════════════════
  // SAVE
  // ════════════════════════════════════════════════════════════

  // ════════════════════════════════════════════════════════════
  // AUTOSAVE — Notion-style, bulletproof
  //
  // 1. Debounced save: 1.5s after last edit
  // 2. Periodic save: every 30s if dirty
  // 3. visibilitychange: save when tab hidden
  // 4. beforeunload: sendBeacon on refresh/close
  // 5. pagehide: sendBeacon on mobile Safari
  // 6. React unmount: sendBeacon on SPA navigation
  // 7. Blur: save when editor loses focus
  // ════════════════════════════════════════════════════════════

  /** Strip page-break spacers from editor HTML */
  const getCleanContent = useCallback((): string => {
    const el = editorRef.current;
    if (!el) return '';
    const clone = el.cloneNode(true) as HTMLDivElement;
    clone.querySelectorAll('[data-page-break]').forEach(pb => pb.remove());
    return clone.innerHTML;
  }, []);

  // ════════════════════════════════════════════════════════════
  // AUTOSAVE — Notion-style instant save
  //
  // Key insight: `latestContent` ref is updated on EVERY input.
  // This means unmount/beacon saves always have the latest content
  // even if the DOM is already gone when the cleanup runs.
  // ════════════════════════════════════════════════════════════

  const isSaving = useRef(false);
  const pendingSave = useRef(false);
  const isDirty = useRef(false);
  /** Always holds the latest clean content — updated on every input */
  const latestContent = useRef<string>(doc.metadata?.content || '');

  /** Update the content snapshot (called on every input) */
  const snapshotContent = useCallback(() => {
    latestContent.current = getCleanContent();
  }, [getCleanContent]);

  /** Send content to server */
  const sendSave = useCallback(async (content: string): Promise<boolean> => {
    try {
      const res = await fetch(SAVE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId: doc.id, userId, content }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }, [doc.id, userId]);

  /** Core save loop */
  const flushSave = useCallback(async () => {
    if (isSaving.current || !pendingSave.current) return;
    if (!userId || !doc.id) return;

    isSaving.current = true;
    pendingSave.current = false;
    setSaveStatus('saving');

    const ok = await sendSave(latestContent.current);

    isSaving.current = false;

    if (ok) {
      isDirty.current = false;
      setSaveStatus('saved');
      if (pendingSave.current) {
        queueMicrotask(() => flushSave());
      }
    } else {
      pendingSave.current = true;
      setSaveStatus('unsaved');
      setTimeout(() => flushSave(), 1000);
    }
  }, [userId, doc.id, sendSave]);

  /** Called on every input */
  const triggerAutoSave = useCallback(() => {
    isDirty.current = true;
    pendingSave.current = true;
    snapshotContent(); // ← update latestContent immediately
    setSaveStatus('unsaved');
    flushSave();
  }, [flushSave, snapshotContent]);

  /** Manual save (Cmd+S) */
  const manualSave = useCallback(() => {
    snapshotContent();
    pendingSave.current = true;
    flushSave();
  }, [flushSave, snapshotContent]);

  /** Beacon save using latestContent ref (works even after DOM unmount) */
  const doBeaconSave = useCallback(() => {
    if (!userId || !doc.id) return;
    const payload = JSON.stringify({ fileId: doc.id, userId, content: latestContent.current });
    try {
      navigator.sendBeacon(SAVE_URL, new Blob([payload], { type: 'application/json' }));
    } catch {
      try { fetch(SAVE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }); } catch {}
    }
  }, [userId, doc.id]);

  // ── visibilitychange ──
  useEffect(() => {
    const h = () => {
      if (document.visibilityState === 'hidden') {
        snapshotContent(); // grab latest before tab dies
        doBeaconSave();
      }
    };
    document.addEventListener('visibilitychange', h);
    return () => document.removeEventListener('visibilitychange', h);
  }, [doBeaconSave, snapshotContent]);

  // ── beforeunload ──
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      snapshotContent();
      doBeaconSave();
      if (isDirty.current) { e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [doBeaconSave, snapshotContent]);

  // ── pagehide ──
  useEffect(() => {
    const h = () => { snapshotContent(); doBeaconSave(); };
    window.addEventListener('pagehide', h);
    return () => window.removeEventListener('pagehide', h);
  }, [doBeaconSave, snapshotContent]);

  // ── React unmount — uses latestContent ref, NOT the DOM ──
  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      // latestContent.current is always fresh — updated on every input
      // No need to read from editorRef (which may be null by now)
      if (userId && doc.id && latestContent.current) {
        const payload = JSON.stringify({ fileId: doc.id, userId, content: latestContent.current });
        try {
          navigator.sendBeacon(SAVE_URL, new Blob([payload], { type: 'application/json' }));
        } catch {
          try { fetch(SAVE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }); } catch {}
        }
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ════════════════════════════════════════════════════════════
  // PAGINATION v3 — diff-based, zero-flicker
  //
  // NEVER removes all spacers. Measures content (skipping spacers),
  // computes ideal break positions, diffs against existing spacers,
  // and only touches DOM for spacers that moved/resized/are new.
  // Scroll anchored to a visible content node to prevent jumps.
  // ════════════════════════════════════════════════════════════

  const repaginate = useCallback(() => {
    const el = editorRef.current;
    if (!el || isPaginating.current) return;
    isPaginating.current = true;

    try {
      const canvasEl = el.closest(`.${styles.canvasArea}`) as HTMLElement | null;

      // ── 1. Scroll anchor: remember a visible content node's Y ──
      let anchorNode: HTMLElement | null = null;
      let anchorY = 0;
      if (canvasEl) {
        const cRect = canvasEl.getBoundingClientRect();
        for (const child of Array.from(el.children)) {
          const hel = child as HTMLElement;
          if (hel.hasAttribute('data-page-break')) continue;
          const r = hel.getBoundingClientRect();
          if (r.bottom > cRect.top && r.top < cRect.bottom) {
            anchorNode = hel;
            anchorY = r.top;
            break;
          }
        }
      }

      // ── 2. Collect content children (skip spacers), measure ──
      const content: HTMLElement[] = [];
      const heights: number[] = [];
      for (const child of Array.from(el.children)) {
        const hel = child as HTMLElement;
        if (hel.hasAttribute('data-page-break')) continue;
        content.push(hel);
        const cs = getComputedStyle(hel);
        heights.push(Math.max(0,
          hel.offsetHeight + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0)
        ));
      }

      // ── 3. Compute ideal break positions ──
      const ideal: Array<{ ref: HTMLElement; remain: number; page: number }> = [];
      let accH = 0;
      let pageNum = 1;

      for (let i = 0; i < content.length; i++) {
        const h = heights[i];
        if (h <= 0) continue;

        if (accH > 0 && accH + h > PAGE_CONTENT_H) {
          ideal.push({ ref: content[i], remain: Math.max(0, PAGE_CONTENT_H - accH), page: pageNum });
          pageNum++;
          if (h > PAGE_CONTENT_H) {
            const full = Math.floor(h / PAGE_CONTENT_H);
            pageNum += full;
            accH = h - full * PAGE_CONTENT_H;
          } else {
            accH = h;
          }
        } else {
          accH += h;
        }
      }

      // ── 4. Diff against existing spacers ──
      const existing = Array.from(el.querySelectorAll('[data-page-break]')) as HTMLElement[];

      // Remove excess
      while (existing.length > ideal.length) {
        existing.pop()!.remove();
      }

      // Update or create
      for (let i = 0; i < ideal.length; i++) {
        const { ref, remain, page } = ideal[i];
        const totalH = remain + SPACER_FIXED;

        if (i < existing.length) {
          const sp = existing[i];
          // Only move if not already in the right place
          if (sp.nextSibling !== ref) el.insertBefore(sp, ref);
          // Only resize if height changed
          if (Math.abs(sp.offsetHeight - totalH) > 1) {
            sp.style.height = `${totalH}px`;
            sp.style.setProperty('--remain', `${remain}px`);
          }
          sp.setAttribute('data-page-label', `Page ${page}`);
        } else {
          const sp = document.createElement('div');
          sp.setAttribute('data-page-break', 'true');
          sp.setAttribute('data-page-label', `Page ${page}`);
          sp.setAttribute('contenteditable', 'false');
          sp.style.height = `${totalH}px`;
          sp.style.setProperty('--remain', `${remain}px`);
          el.insertBefore(sp, ref);
        }
      }

      setPageCount(pageNum);

      // ── 5. Last page padding ──
      el.style.paddingBottom = `${Math.max(0, PAGE_CONTENT_H - accH) + 64}px`;

      // ── 6. Restore scroll anchor ──
      if (anchorNode && canvasEl) {
        const drift = anchorNode.getBoundingClientRect().top - anchorY;
        if (Math.abs(drift) > 2) canvasEl.scrollTop += drift;
      }

    } finally {
      isPaginating.current = false;
    }
  }, []);

  const scheduleRepaginate = useCallback(() => {
    if (paginateTimer.current !== null) cancelAnimationFrame(paginateTimer.current);
    paginateTimer.current = requestAnimationFrame(repaginate);
  }, [repaginate]);

  // ════════════════════════════════════════════════════════════
  // LOAD
  // ════════════════════════════════════════════════════════════

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    el.innerHTML = doc.metadata?.content || '';
    scheduleRepaginate();
  }, [doc.id, doc.metadata?.content, scheduleRepaginate]);

  // ════════════════════════════════════════════════════════════
  // HANDLERS
  // ════════════════════════════════════════════════════════════

  const handleInput = useCallback(() => {
    triggerAutoSave();
    scheduleRepaginate();
  }, [triggerAutoSave, scheduleRepaginate]);

  const handlePaste = useCallback(() => {
    triggerAutoSave();
    scheduleRepaginate();
  }, [triggerAutoSave, scheduleRepaginate]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    const m = e.metaKey || e.ctrlKey;
    if (m && e.key === 'b') { e.preventDefault(); exec('bold'); }
    if (m && e.key === 'i') { e.preventDefault(); exec('italic'); }
    if (m && e.key === 'u') { e.preventDefault(); exec('underline'); }
    if (m && e.key === 's') { e.preventDefault(); manualSave(); }
  }, [manualSave]);

  const handleBlur = useCallback(() => {
    snapshotContent();
    if (isDirty.current) { pendingSave.current = true; flushSave(); }
  }, [flushSave, snapshotContent]);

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
  // BLOCK SYSTEM — insertion, selection, update
  // ════════════════════════════════════════════════════════════

  /** Format a date according to CurrentDate block settings */
  const formatDate = useCallback((date: Date, settings: CurrentDateSettings): string => {
    const tz = settings.timezone === 'utc' ? 'UTC' : undefined;
    switch (settings.format) {
      case 'iso':
        return date.toISOString();
      case 'datetime':
        return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: tz });
      case 'time':
        return date.toLocaleTimeString(undefined, { timeStyle: 'medium', timeZone: tz });
      case 'relative': {
        const diff = Date.now() - date.getTime();
        const mins = Math.floor(diff / 60000);
        if (mins < 1) return 'just now';
        if (mins < 60) return `${mins} min ago`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 24) return `${hrs}h ago`;
        const days = Math.floor(hrs / 24);
        return `${days}d ago`;
      }
      case 'date':
      default:
        return date.toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: tz });
    }
  }, []);

  /** Render a LaTeX expression to HTML using KaTeX (loaded from CDN) */
  const renderLatex = useCallback((expr: string): string => {
    if (!expr.trim()) return '<span style="color:var(--ws-text-quaternary);font-style:italic;font-size:inherit">LaTeX</span>';
    try {
      if ((window as any).katex) {
        // First try strict — if it fails, we show our error
        return (window as any).katex.renderToString(expr, {
          throwOnError: true,
          displayMode: false,
        });
      }
    } catch (err: any) {
      // Elegant error badge
      const msg = err?.message || 'Invalid expression';
      return `<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;background:rgba(219,55,55,0.06);border:1px solid rgba(219,55,55,0.2);border-radius:4px;font-size:12px;color:#db3737;font-style:italic;white-space:nowrap;cursor:pointer" title="${msg.replace(/"/g, '&quot;')}">` +
        `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#db3737" stroke-width="1.5"><circle cx="8" cy="8" r="6"/><path d="M8 5v4M8 10.5v.5"/></svg>` +
        `LaTeX error</span>`;
    }
    // Fallback if KaTeX not loaded yet
    return `<span style="font-family:Georgia,serif;font-style:italic;color:var(--ws-text)">${expr.replace(/</g, '&lt;')}</span>`;
  }, []);

  // Load KaTeX CSS + JS from CDN on mount
  useEffect(() => {
    if ((window as any).katex) return;
    // CSS
    if (!document.querySelector('link[href*="katex"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.css';
      document.head.appendChild(link);
    }
    // JS
    if (!document.querySelector('script[src*="katex"]')) {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.js';
      script.async = true;
      document.head.appendChild(script);
    }
  }, []);

  /** Insert a block element into the editor at the current caret */
  const insertBlock = useCallback((blockType: string, meta?: Record<string, any>) => {
    const editor = editorRef.current;
    if (!editor) return;

    blockCounter.current += 1;
    const blockId = `block-${blockType}-${Date.now()}-${blockCounter.current}`;

    if (blockType === 'current-date') {
      const defaultSettings: CurrentDateSettings = {
        autoUpdate: false,
        format: 'date',
        timezone: 'local',
      };
      const dateText = formatDate(new Date(), defaultSettings);

      // Inline span — same as LaTeX, flows with text
      const span = document.createElement('span');
      span.setAttribute('data-block-id', blockId);
      span.setAttribute('data-block-type', 'current-date');
      span.setAttribute('data-block-inline', 'true');
      span.setAttribute('data-block-settings', JSON.stringify(defaultSettings));
      span.setAttribute('data-block-timestamp', new Date().toISOString());
      span.setAttribute('contenteditable', 'false');
      span.className = 'blockValue';
      span.textContent = dateText;

      // Restore saved range
      const saved = savedSelRange.current;
      if (saved && editor.contains(saved.startContainer)) {
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(saved);
        const range = sel!.getRangeAt(0);
        range.deleteContents();
        range.insertNode(span);
        range.setStartAfter(span);
        range.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(range);
      } else {
        editor.appendChild(span);
      }
      savedSelRange.current = null;

      setActiveBlock({ id: blockId, type: 'current-date', settings: defaultSettings });
      setActiveBlockEl(span);

      triggerAutoSave();
      scheduleRepaginate();
    }

    // Future block types: add cases here

    if (blockType === 'latex') {
      const defaultSettings: LaTeXSettings = { expression: 'E = mc^2' };

      // Inline span — text-height, no block wrapper
      const span = document.createElement('span');
      span.setAttribute('data-block-id', blockId);
      span.setAttribute('data-block-type', 'latex');
      span.setAttribute('data-block-inline', 'true');
      span.setAttribute('data-block-settings', JSON.stringify(defaultSettings));
      span.setAttribute('contenteditable', 'false');
      span.className = 'blockLatex';
      span.innerHTML = renderLatex(defaultSettings.expression);
      // Strip KaTeX inline color so CSS var(--ws-text) takes over
      span.querySelectorAll('[style]').forEach(el => {
        (el as HTMLElement).style.removeProperty('color');
      });

      // Restore saved range (captured before BlockPicker opened)
      const saved = savedSelRange.current;
      if (saved && editor.contains(saved.startContainer)) {
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(saved);
        const range = sel!.getRangeAt(0);
        range.deleteContents();
        range.insertNode(span);
        range.setStartAfter(span);
        range.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(range);
      } else {
        // Fallback: append to end
        editor.appendChild(span);
      }
      savedSelRange.current = null;

      setActiveBlock({ id: blockId, type: 'latex', settings: defaultSettings });
      setActiveBlockEl(span);

      triggerAutoSave();
      scheduleRepaginate();
      return;
    }

    if (blockType === 'table') {
      const rows = meta?.rows || 3;
      const cols = meta?.cols || 3;
      const defaultSettings: TableSettings = {
        rows, cols,
        allowBreakRows: false,
        avoidPageBreak: false,
      };

      // Block-level wrapper
      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'table');
      wrapper.setAttribute('data-block-settings', JSON.stringify(defaultSettings));
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      // Build HTML table with editable cells
      const table = document.createElement('table');
      table.className = 'blockTable';
      table.style.cssText = 'width:100%;border-collapse:collapse;table-layout:fixed;';
      for (let r = 0; r < rows; r++) {
        const tr = document.createElement('tr');
        for (let c = 0; c < cols; c++) {
          const td = document.createElement('td');
          td.setAttribute('contenteditable', 'true');
          td.style.cssText = `
            border: 1px solid var(--ws-border-strong);
            padding: 6px 10px;
            min-height: 28px;
            font-size: 13px;
            color: var(--ws-text);
            vertical-align: top;
            outline: none;
          `;
          td.innerHTML = '&nbsp;';
          tr.appendChild(td);
        }
        table.appendChild(tr);
      }
      wrapper.appendChild(table);

      // Insert at saved caret position
      const saved = savedSelRange.current;
      if (saved && editor.contains(saved.startContainer)) {
        let insertRef: Node | null = saved.startContainer;
        while (insertRef && insertRef.parentNode !== editor) insertRef = insertRef.parentNode;
        if (insertRef && insertRef.parentNode === editor) {
          editor.insertBefore(wrapper, insertRef.nextSibling);
        } else {
          editor.appendChild(wrapper);
        }
      } else {
        editor.appendChild(wrapper);
      }
      savedSelRange.current = null;

      // Deselect others
      editor.querySelectorAll('[data-block-selected="true"]').forEach(el => el.setAttribute('data-block-selected', 'false'));
      wrapper.setAttribute('data-block-selected', 'true');

      // Paragraph after
      const p = document.createElement('p');
      p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);

      setActiveBlock({ id: blockId, type: 'table', settings: defaultSettings });
      setActiveBlockEl(wrapper);

      triggerAutoSave();
      scheduleRepaginate();
      return;
    }

    if (blockType === 'resource-link') {
      // Open the resource picker modal — actual insertion happens in handleResourceSelect
      setShowResourcePicker(true);
      return;
    }
  }, [formatDate, renderLatex, triggerAutoSave, scheduleRepaginate]);

  /** Insert a resource link after user selects from ResourcePicker */
  const handleResourceSelect = useCallback((resource: ResourceItem) => {
    setShowResourcePicker(false);
    const editor = editorRef.current;
    if (!editor) return;

    blockCounter.current += 1;
    const blockId = `block-resource-link-${Date.now()}-${blockCounter.current}`;

    // Determine the navigation target — store all info needed for routing
    const navTarget = JSON.stringify({
      type: resource.type,
      projectId: resource.project_id,
      itemId: resource.id,
      name: resource.name,
      projectName: resource.projectName || '',
      sourceId: resource.source_id || '',
      url: resource.url || '',
      metadata: resource.metadata || {},
    });

    // Create an inline link element (not a block-level div — resource links are inline like text)
    const link = document.createElement('span');
    link.setAttribute('data-block-id', blockId);
    link.setAttribute('data-block-type', 'resource-link');
    link.setAttribute('data-block-inline', 'true');
    link.setAttribute('data-block-nav', navTarget);
    link.setAttribute('contenteditable', 'false');
    link.className = 'blockLink';
    link.textContent = resource.name;
    link.title = resource.path;

    // Insert at caret
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editor.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(link);
      range.setStartAfter(link);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      editor.appendChild(link);
    }

    editor.focus();
    triggerAutoSave();
    scheduleRepaginate();
  }, [triggerAutoSave, scheduleRepaginate]);

  /** Update an existing block in the editor when sidebar settings change */
  const updateBlock = useCallback((block: BlockData) => {
    const editor = editorRef.current;
    if (!editor) return;

    const el = editor.querySelector(`[data-block-id="${block.id}"]`) as HTMLElement | null;
    if (!el) return;

    if (block.type === 'current-date') {
      const settings = block.settings as CurrentDateSettings;
      const timestamp = el.getAttribute('data-block-timestamp') || new Date().toISOString();
      const date = settings.autoUpdate ? new Date() : new Date(timestamp);
      el.textContent = formatDate(date, settings);
      el.setAttribute('data-block-settings', JSON.stringify(settings));
    }

    if (block.type === 'latex') {
      const settings = block.settings as LaTeXSettings;
      el.innerHTML = renderLatex(settings.expression);
      // Strip KaTeX inline color so CSS var(--ws-text) works in dark mode
      el.querySelectorAll('[style]').forEach(child => {
        (child as HTMLElement).style.removeProperty('color');
      });
      el.setAttribute('data-block-settings', JSON.stringify(settings));
    }

    setActiveBlock(block);
    triggerAutoSave();
  }, [formatDate, renderLatex, triggerAutoSave]);

  /** Handle clicks inside the editor — detect block clicks */
  const handleEditorClick = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const editor = editorRef.current;

    // Deselect all blocks first
    editor?.querySelectorAll('[data-block-selected="true"]').forEach(el => {
      el.setAttribute('data-block-selected', 'false');
    });

    // Check if clicked on a resource link — navigate directly
    const resourceLink = target.closest('[data-block-type="resource-link"]') as HTMLElement | null;
    if (resourceLink) {
      const navStr = resourceLink.getAttribute('data-block-nav');
      if (navStr && onNavigate) {
        try {
          const navTarget = JSON.parse(navStr);
          onNavigate(navTarget);
        } catch {}
      }
      return;
    }

    // Check if clicked on a block element (non-link blocks)
    const blockEl = target.closest('[data-block-id]') as HTMLElement | null;
    if (blockEl) {
      e.stopPropagation();
      blockEl.setAttribute('data-block-selected', 'true');

      const blockId = blockEl.getAttribute('data-block-id') || '';
      const blockType = blockEl.getAttribute('data-block-type') || '';
      const settingsStr = blockEl.getAttribute('data-block-settings') || '{}';
      try {
        const settings = JSON.parse(settingsStr);
        setActiveBlock({ id: blockId, type: blockType, settings });
      } catch {
        setActiveBlock({ id: blockId, type: blockType, settings: {} });
      }
      setActiveBlockEl(blockEl);
      return;
    }

    // Clicked on normal content
    setActiveBlock(null);
    setActiveBlockEl(null);

    // ── Click in empty space: ensure cursor lands at the clicked Y position ──
    if (editor && target === editor) {
      const editorRect = editor.getBoundingClientRect();
      const clickY = e.clientY;

      // Find the last child element
      const lastChild = editor.lastElementChild as HTMLElement | null;
      const lastChildBottom = lastChild ? lastChild.getBoundingClientRect().bottom : editorRect.top;

      // If click is below all content, add paragraphs to reach that position
      if (clickY > lastChildBottom + 4) {
        const lineHeight = 26; // approximate line height
        const gap = clickY - lastChildBottom;
        const linesToAdd = Math.max(1, Math.ceil(gap / lineHeight));

        for (let i = 0; i < linesToAdd; i++) {
          const p = document.createElement('p');
          p.innerHTML = '<br>';
          editor.appendChild(p);
        }

        // Place cursor at the start of the last added paragraph
        const newP = editor.lastElementChild;
        if (newP) {
          const range = document.createRange();
          range.setStart(newP, 0);
          range.collapse(true);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
        }

        scheduleRepaginate();
      }
    }
  }, [onNavigate, scheduleRepaginate]);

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
        <button className={styles.toolWidgetBtn} title="Insert block" onClick={() => {
          // Save cursor position before picker steals focus
          const sel = window.getSelection();
          if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
            savedSelRange.current = sel.getRangeAt(0).cloneRange();
          }
          setShowBlockPicker(true);
        }}>{I.widget} Block</button>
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

        <div className={styles.canvasArea} ref={canvasAreaRef}>
          {/* Block Handle — floating grip + menu for selected blocks */}
          {activeBlock && activeBlockEl && activeBlockEl.isConnected && (
            <BlockHandle
              blockEl={activeBlockEl}
              scrollContainer={canvasAreaRef.current}
              onDelete={() => {
                // Remove the block and clean up
                const nextSibling = activeBlockEl.nextSibling;
                activeBlockEl.remove();
                setActiveBlock(null);
                setActiveBlockEl(null);
                // Focus editor after delete
                editorRef.current?.focus();
                triggerAutoSave();
                scheduleRepaginate();
              }}
              onMove={(targetNode) => {
                const editor = editorRef.current;
                if (!editor) return;
                // Walk up to find the direct child of editor
                let ref = targetNode;
                while (ref && ref.parentNode !== editor) {
                  ref = ref.parentNode;
                }
                if (ref && ref.parentNode === editor) {
                  editor.insertBefore(activeBlockEl, ref);
                } else {
                  editor.appendChild(activeBlockEl);
                }
                triggerAutoSave();
                scheduleRepaginate();
              }}
            />
          )}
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
              onClick={handleEditorClick}
              data-placeholder="Start typing, or press / to insert a widget…"
              spellCheck
            />
          </div>
        </div>

        {/* Block Configurator Sidebar — right panel */}
        {activeBlock && (
          <BlockSidebar
            block={activeBlock}
            onUpdate={updateBlock}
            onClose={() => setActiveBlock(null)}
          />
        )}
      </div>

      {/* Block Picker Modal */}
      {showBlockPicker && (
        <BlockPicker
          onInsert={(blockId, meta) => {
            setShowBlockPicker(false);
            editorRef.current?.focus();
            insertBlock(blockId, meta);
          }}
          onClose={() => setShowBlockPicker(false)}
        />
      )}

      {/* Resource Picker Modal — for resource-link blocks */}
      {showResourcePicker && (
        <ResourcePicker
          userId={userId}
          onSelect={handleResourceSelect}
          onClose={() => setShowResourcePicker(false)}
        />
      )}
    </div>
  );
}