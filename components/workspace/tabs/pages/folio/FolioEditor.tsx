// components/workspace/tabs/pages/folio/FolioEditor.tsx — v5.0
/**
 * Folio Editor — Clean continuous scroll
 *
 * Architecture: SINGLE contentEditable, continuous document (no pagination).
 * Clean, simple, robust — content flows naturally without page breaks.
 */

'use client';

import React, { useState, useCallback, useRef, useEffect } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import styles from './folio.module.css';
import { BlockPicker, BlockHandle, ResourcePicker, OntologyPicker, type ResourceItem, type OntologySelection } from './blocks';
import { BlockSidebar, type BlockData, type CurrentDateSettings, type LaTeXSettings, type TableSettings } from './sidebar';
import { getPreset } from './sidebar/CalloutConfig';
import { QUOTE_STYLES, type QuoteSettings } from './sidebar/QuoteConfig';
import { type ToggleSettings } from './sidebar/ToggleConfig';
import { type CodeBlockSettings, LANGUAGES } from './sidebar/CodeBlockConfig';
import { type MathEquationSettings } from './sidebar/MathEquationConfig';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

/** Convert an icon name to an inline SVG HTML string (for DOM manipulation contexts) */
function iconSvg(name: string, size: number, color: string): string {
  try { return renderToStaticMarkup(renderIconByName(name, size, color) as React.ReactElement); }
  catch { return ''; }
}

// ============================================================================
// TYPES
// ============================================================================

interface FolioDoc {
  id: string;
  name: string;
  project_id?: string;
  project_name?: string;
  parent_id?: string | null;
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

  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isBold, setIsBold] = useState(false);
  const [isItalic, setIsItalic] = useState(false);
  const [isUnderline, setIsUnderline] = useState(false);
  const [isStrike, setIsStrike] = useState(false);
  const [showBlockPicker, setShowBlockPicker] = useState(false);
  const [showResourcePicker, setShowResourcePicker] = useState(false);
  const [showOntologyPicker, setShowOntologyPicker] = useState(false);
  /** Saved selection range — captured before opening BlockPicker so we know where to insert */
  const savedSelRange = useRef<Range | null>(null);

  // ── Block system ──
  const [activeBlock, setActiveBlock] = useState<BlockData | null>(null);
  const [activeBlockEl, setActiveBlockEl] = useState<HTMLElement | null>(null);
  const [showBlockSidebar, setShowBlockSidebar] = useState(false);
  const blockCounter = useRef(0);
  const pendingOntologyBlockType = useRef<string>('object-property');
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

  /** Get editor content as clean HTML */
  const getCleanContent = useCallback((): string => {
    const el = editorRef.current;
    if (!el) return '';
    // Strip zero-width spaces used as cursor landing zones
    return el.innerHTML.replace(/\u200B/g, '');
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

  /** Validate and clean content before saving */
  const validateFolioContent = useCallback((htmlString: string): string => {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(htmlString, 'text/html');
      
      const scripts = doc.querySelectorAll('script');
      scripts.forEach(s => s.remove());
      
      const allowedBlocks = ['quote', 'toggle', 'code-block', 'math-equation', 'table', 'checklist', 'page-break', 'callout', 'image', 'video', 'file', 'bookmark', 'mermaid', 'chart', 'columns', 'current-date', 'resource-link', 'object-property', 'object-media'];
      
      const blocks = doc.querySelectorAll('[data-block-id]');
      blocks.forEach(block => {
        const type = block.getAttribute('data-block-type');
        if (type && !allowedBlocks.includes(type)) {
          block.remove();
        } else {
          block.setAttribute('data-block-selected', 'false');
        }
      });
      
      return doc.body.innerHTML;
    } catch {
      return htmlString;
    }
  }, []);

  /** Update the content snapshot (called on every input) */
  const snapshotContent = useCallback(() => {
    latestContent.current = validateFolioContent(getCleanContent());
  }, [getCleanContent, validateFolioContent]);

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
  // LOAD
  // ════════════════════════════════════════════════════════════

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    el.innerHTML = doc.metadata?.content || '';
  }, [doc.id, doc.metadata?.content]);

  // ════════════════════════════════════════════════════════════
  // HANDLERS
  // ════════════════════════════════════════════════════════════

  const handleInput = useCallback(() => {
    triggerAutoSave();
    
    // Slash command support
    const sel = window.getSelection();
    if (!sel || !sel.focusNode) return;
    const node = sel.focusNode;
    
    if (node.nodeType === 3 && node.textContent === '/') {
      const parent = node.parentElement;
      if (parent && parent.tagName === 'P' && parent.textContent === '/') {
        node.textContent = '';
        const range = sel.getRangeAt(0);
        savedSelRange.current = range.cloneRange();
        setShowBlockPicker(true);
      }
    }
  }, [triggerAutoSave]);

  const handlePaste = useCallback(() => {
    triggerAutoSave();
  }, [triggerAutoSave]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    const m = e.metaKey || e.ctrlKey;
    if (m && e.key === 'b') { e.preventDefault(); exec('bold'); }
    if (m && e.key === 'i') { e.preventDefault(); exec('italic'); }
    if (m && e.key === 'u') { e.preventDefault(); exec('underline'); }
    if (m && e.key === 's') { e.preventDefault(); manualSave(); }

    // ── Enter — force clean <p> to prevent Chrome inserting <div> with inherited styles ──
    if (e.key === 'Enter' && !e.shiftKey && !m) {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;

      // Don't intercept Enter inside blocks (tables, checklists, callouts, etc.)
      const anchor = sel.anchorNode;
      if (anchor) {
        let node: Node | null = anchor;
        while (node && node !== editorRef.current) {
          if (node.nodeType === 1) {
            const el = node as HTMLElement;
            // If inside a non-editable block's inner editable (table td, callout body, etc.), let it handle its own Enter
            if (el.getAttribute('data-block-id') && el.getAttribute('contenteditable') === 'false') return;
          }
          node = node.parentNode;
        }
      }

      e.preventDefault();

      const range = sel.getRangeAt(0);
      range.deleteContents();

      // Create a clean <p> with a <br> (ensures it has height)
      const newP = document.createElement('p');
      newP.innerHTML = '<br>';

      // Insert after the current block-level ancestor
      let container: Node | null = range.startContainer;
      const editor = editorRef.current;
      if (!editor) return;

      // Walk up to find the direct child of the editor
      while (container && container.parentNode !== editor) {
        container = container.parentNode;
      }

      if (container && container.parentNode === editor) {
        // If we're at the end of the current element, insert after it
        editor.insertBefore(newP, container.nextSibling);
      } else {
        editor.appendChild(newP);
      }

      // Place cursor at start of new paragraph
      const newRange = document.createRange();
      newRange.setStart(newP, 0);
      newRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(newRange);

      triggerAutoSave();
    }
  }, [manualSave, triggerAutoSave]);

  const handleBlur = useCallback(() => {
    snapshotContent();
    if (isDirty.current) { pendingSave.current = true; flushSave(); }
  }, [flushSave, snapshotContent]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault(); 
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const dragData = e.dataTransfer.getData('application/folio-block');
    if (!dragData) return;
    
    try {
      const { blockId } = JSON.parse(dragData);
      const editor = editorRef.current;
      if (!editor) return;
      
      const draggedEl = editor.querySelector(`[data-block-id="${blockId}"]`);
      if (!draggedEl) return;
      
      const children = Array.from(editor.children) as HTMLElement[];
      let targetEl = null;
      for (const child of children) {
        const rect = child.getBoundingClientRect();
        if (e.clientY < rect.top + rect.height / 2) {
          targetEl = child;
          break;
        }
      }
      
      if (targetEl && targetEl !== draggedEl) {
        editor.insertBefore(draggedEl, targetEl);
      } else if (!targetEl) {
        editor.appendChild(draggedEl);
      }
      triggerAutoSave();
    } catch {}
  }, [triggerAutoSave]);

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

  // ════════════════════════════════════════════════════════════
  // CHECKLIST — DOM builder + interactive event wiring
  // ════════════════════════════════════════════════════════════

  /** Build or rebuild the checklist DOM inside a wrapper element */
  const buildChecklistDOM = useCallback((wrapper: HTMLElement, settings: any) => {
    wrapper.innerHTML = '';

    // Progress bar
    if (settings.showProgress) {
      const checked = settings.items.filter((it: any) => it.checked).length;
      const total = settings.items.length;
      const pct = total > 0 ? Math.round((checked / total) * 100) : 0;

      const progress = document.createElement('div');
      progress.setAttribute('data-checklist-progress', 'true');
      progress.style.cssText = 'display:flex;align-items:center;gap:10px;padding:4px 0 10px;font-size:12px;color:var(--ws-text-tertiary);';
      progress.innerHTML = `
        <div style="flex:1;height:4px;background:var(--ws-border);border-radius:2px;overflow:hidden">
          <div style="height:100%;width:${pct}%;background:#2d72d2;border-radius:2px;transition:width 0.2s"></div>
        </div>
        <span>${checked}/${total}</span>
      `;
      wrapper.appendChild(progress);
    }

    // Items
    const list = document.createElement('div');
    list.setAttribute('data-checklist-list', 'true');
    list.style.cssText = 'display:flex;flex-direction:column;gap:2px;';

    for (const item of settings.items) {
      if (settings.hideChecked && item.checked) continue;
      const row = buildChecklistItem(item, wrapper, settings);
      list.appendChild(row);
    }

    wrapper.appendChild(list);

    // "Add item" button
    const addBtn = document.createElement('button');
    addBtn.style.cssText = 'display:flex;align-items:center;gap:6px;border:none;background:none;color:var(--ws-text-tertiary);font-size:13px;cursor:pointer;padding:6px 4px;font-family:inherit;margin-top:2px;';
    addBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M7 2v10M2 7h10"/></svg> Add item`;
    addBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const newItem = { id: `item-${Date.now()}`, text: '', checked: false };
      settings.items.push(newItem);
      rebuildChecklist(wrapper, settings);
      requestAnimationFrame(() => {
        const inputs = wrapper.querySelectorAll<HTMLInputElement>('input[data-checklist-text]');
        const last = inputs[inputs.length - 1];
        last?.focus();
      });
    });
    wrapper.appendChild(addBtn);
  }, []);

  /** Build a single checklist item row */
  const buildChecklistItem = useCallback((item: any, wrapper: HTMLElement, settings: any): HTMLElement => {
    const row = document.createElement('div');
    row.setAttribute('data-checklist-item', item.id);
    row.style.cssText = 'display:flex;align-items:flex-start;gap:8px;padding:3px 0;border-radius:4px;transition:background 0.1s;';

    // Drag handle
    const grip = document.createElement('span');
    grip.style.cssText = 'cursor:grab;color:var(--ws-text-quaternary);padding:4px 0 0;opacity:0;transition:opacity 0.1s;flex-shrink:0;';
    grip.innerHTML = '<svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor"><circle cx="3" cy="3" r="1.2"/><circle cx="7" cy="3" r="1.2"/><circle cx="3" cy="7" r="1.2"/><circle cx="7" cy="7" r="1.2"/><circle cx="3" cy="11" r="1.2"/><circle cx="7" cy="11" r="1.2"/></svg>';
    row.appendChild(grip);

    // Show grip on hover
    row.addEventListener('mouseenter', () => { grip.style.opacity = '1'; });
    row.addEventListener('mouseleave', () => { grip.style.opacity = '0'; });

    // Checkbox
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = item.checked;
    cb.style.cssText = 'width:16px;height:16px;margin:3px 0 0;cursor:pointer;accent-color:#2d72d2;flex-shrink:0;';
    cb.addEventListener('change', (e) => {
      e.stopPropagation();
      item.checked = cb.checked;
      textInput.style.textDecoration = cb.checked ? 'line-through' : 'none';
      textInput.style.color = cb.checked ? 'var(--ws-text-tertiary)' : 'var(--ws-text)';
      rebuildChecklist(wrapper, settings);
    });
    row.appendChild(cb);

    // Text input
    const textInput = document.createElement('input');
    textInput.type = 'text';
    textInput.value = item.text;
    textInput.placeholder = 'To-do';
    textInput.setAttribute('data-checklist-text', 'true');
    textInput.style.cssText = `flex:1;border:none;outline:none;background:transparent;font-size:14px;font-family:inherit;padding:2px 0;color:${item.checked ? 'var(--ws-text-tertiary)' : 'var(--ws-text)'};text-decoration:${item.checked ? 'line-through' : 'none'};`;

    textInput.addEventListener('input', (e) => {
      e.stopPropagation();
      item.text = textInput.value;
      // Only persist — do NOT rebuild DOM (would destroy this input's focus)
      saveChecklistSettings(wrapper, settings);
    });

    textInput.addEventListener('keydown', (e) => {
      // Enter → add new item after this one
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const idx = settings.items.indexOf(item);
        const newItem = { id: `item-${Date.now()}`, text: '', checked: false };
        settings.items.splice(idx + 1, 0, newItem);
        rebuildChecklist(wrapper, settings);
        requestAnimationFrame(() => {
          const inputs = wrapper.querySelectorAll<HTMLInputElement>('input[data-checklist-text]');
          inputs[idx + 1]?.focus();
        });
      }
      // Backspace on empty → remove this item
      if (e.key === 'Backspace' && !textInput.value && settings.items.length > 1) {
        e.preventDefault();
        e.stopPropagation();
        const idx = settings.items.indexOf(item);
        settings.items.splice(idx, 1);
        rebuildChecklist(wrapper, settings);
        requestAnimationFrame(() => {
          const inputs = wrapper.querySelectorAll<HTMLInputElement>('input[data-checklist-text]');
          const focusIdx = Math.max(0, idx - 1);
          inputs[focusIdx]?.focus();
        });
      }
    });

    row.appendChild(textInput);

    // Delete button
    const delBtn = document.createElement('button');
    delBtn.style.cssText = 'border:none;background:none;color:var(--ws-text-quaternary);cursor:pointer;padding:4px;opacity:0;transition:opacity 0.1s;flex-shrink:0;';
    delBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 3l6 6M9 3l-6 6"/></svg>';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = settings.items.indexOf(item);
      if (idx > -1 && settings.items.length > 1) {
        settings.items.splice(idx, 1);
        rebuildChecklist(wrapper, settings);
      }
    });
    row.appendChild(delBtn);

    row.addEventListener('mouseenter', () => { delBtn.style.opacity = '1'; });
    row.addEventListener('mouseleave', () => { delBtn.style.opacity = '0'; });

    return row;
  }, []);

  /** Save checklist settings without rebuilding DOM — for text input (preserves focus) */
  const saveChecklistSettings = useCallback((wrapper: HTMLElement, settings: any) => {
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    const blockId = wrapper.getAttribute('data-block-id') || '';
    setActiveBlock(prev => prev?.id === blockId ? { ...prev, settings: { ...settings } } : prev);
    triggerAutoSave();
  }, [triggerAutoSave]);

  /** Full rebuild — persist + reconstruct DOM. Use for structural changes (add/remove/check). */
  const rebuildChecklist = useCallback((wrapper: HTMLElement, settings: any) => {
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    buildChecklistDOM(wrapper, settings);
    const blockId = wrapper.getAttribute('data-block-id') || '';
    setActiveBlock(prev => prev?.id === blockId ? { ...prev, settings: { ...settings } } : prev);
    triggerAutoSave();
  }, [buildChecklistDOM, triggerAutoSave]);

  // ════════════════════════════════════════════════════════════
  // CALLOUT — DOM builder
  // ════════════════════════════════════════════════════════════

  /** Build or rebuild the callout DOM inside a wrapper element */
  const buildCalloutDOM = useCallback((wrapper: HTMLElement, settings: any) => {
    const preset = getPreset(settings.style || 'info');
    const borderStyle = settings.showBorder !== false
      ? `border:1px solid ${preset.border};`
      : 'border:none;';

    wrapper.innerHTML = '';
    wrapper.style.cssText = `
      ${borderStyle}
      background:${preset.bg};
      border-radius:8px;
      overflow:hidden;
    `;

    // Header row (icon + title + optional collapse toggle)
    const header = document.createElement('div');
    header.setAttribute('data-callout-header', 'true');
    header.style.cssText = `display:flex;align-items:center;gap:10px;padding:12px 16px;${settings.collapsible ? 'cursor:pointer;' : ''}`;

    // Collapse arrow (if collapsible)
    if (settings.collapsible) {
      const arrow = document.createElement('span');
      arrow.style.cssText = `flex-shrink:0;transition:transform 0.15s;transform:rotate(${settings.collapsed ? '0deg' : '90deg'});color:${preset.accent};`;
      arrow.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 2l4 4-4 4"/></svg>';
      header.appendChild(arrow);

      header.addEventListener('click', (e) => {
        e.stopPropagation();
        settings.collapsed = !settings.collapsed;
        wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
        buildCalloutDOM(wrapper, settings);
        // Activate in sidebar
        const blockId = wrapper.getAttribute('data-block-id') || '';
        setActiveBlock({ id: blockId, type: 'callout', settings: { ...settings } });
        setActiveBlockEl(wrapper);
        setShowBlockSidebar(true);
        triggerAutoSave();
      });
    }

    // Icon
    const iconEl = document.createElement('span');
    iconEl.style.cssText = 'font-size:18px;flex-shrink:0;line-height:1;';
    iconEl.textContent = settings.icon || preset.icon;
    header.appendChild(iconEl);

    // Title (editable)
    const titleEl = document.createElement('input');
    titleEl.type = 'text';
    titleEl.value = settings.title || '';
    titleEl.placeholder = preset.label;
    titleEl.style.cssText = `flex:1;border:none;outline:none;background:transparent;font-size:14px;font-weight:600;font-family:inherit;padding:0;color:${preset.text};`;
    titleEl.addEventListener('input', (e) => {
      e.stopPropagation();
      settings.title = titleEl.value;
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
      triggerAutoSave();
    });
    titleEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const bodyEl = wrapper.querySelector('[data-callout-body] [contenteditable]') as HTMLElement;
        bodyEl?.focus();
      }
    });
    header.appendChild(titleEl);

    wrapper.appendChild(header);

    // Body (editable rich text) — hidden if collapsed
    if (!settings.collapsed) {
      const bodyWrap = document.createElement('div');
      bodyWrap.setAttribute('data-callout-body', 'true');
      bodyWrap.style.cssText = 'padding:0 16px 14px 44px;';

      const bodyContent = document.createElement('div');
      bodyContent.setAttribute('contenteditable', 'true');
      bodyContent.style.cssText = `font-size:14px;line-height:1.6;color:${preset.text};outline:none;min-height:20px;`;

      // Preserve existing body content on rebuild
      const existingBody = wrapper.getAttribute('data-callout-content') || '';
      bodyContent.innerHTML = existingBody || '<p style="margin:0">Type your content here…</p>';

      bodyContent.addEventListener('input', (e) => {
        e.stopPropagation();
        wrapper.setAttribute('data-callout-content', bodyContent.innerHTML);
        triggerAutoSave();
      });

      // Prevent the editor from handling events inside the callout body
      bodyContent.addEventListener('keydown', (e) => { e.stopPropagation(); });

      bodyWrap.appendChild(bodyContent);
      wrapper.appendChild(bodyWrap);
    }
  }, [triggerAutoSave]);

  // ════════════════════════════════════════════════════════════
  // QUOTE — DOM builder
  // ════════════════════════════════════════════════════════════

  const buildQuoteDOM = useCallback((wrapper: HTMLElement, settings: QuoteSettings) => {
    const styleMap: Record<string, { border: string; width: string }> = {
      default: { border: 'var(--ws-border-strong)', width: '3px' },
      accent: { border: '#2d72d2', width: '3px' },
      minimal: { border: 'var(--ws-text-quaternary)', width: '2px' },
      bold: { border: 'var(--ws-text)', width: '4px' },
    };
    const s = styleMap[settings.style] || styleMap.accent;

    // Preserve existing body
    const existingBody = wrapper.getAttribute('data-quote-content') || '';
    wrapper.innerHTML = '';
    wrapper.style.cssText = `border-left:${s.width} solid ${s.border};padding:8px 20px;margin:4px 0;`;

    // Editable body
    const body = document.createElement('div');
    body.setAttribute('contenteditable', 'true');
    body.setAttribute('data-quote-body', 'true');
    body.style.cssText = 'font-size:15px;line-height:1.7;color:var(--ws-text-secondary);font-style:italic;outline:none;min-height:22px;';
    body.innerHTML = existingBody || '<p style="margin:0">Type a quote…</p>';
    body.addEventListener('input', (e) => {
      e.stopPropagation();
      wrapper.setAttribute('data-quote-content', body.innerHTML);
      triggerAutoSave();
    });
    body.addEventListener('keydown', (e) => { e.stopPropagation(); });
    wrapper.appendChild(body);

    // Attribution
    if (settings.showAttribution && settings.attribution) {
      const attr = document.createElement('div');
      attr.style.cssText = 'margin-top:8px;font-size:13px;color:var(--ws-text-tertiary);font-style:normal;';
      attr.textContent = `— ${settings.attribution}`;
      wrapper.appendChild(attr);
    }
  }, [triggerAutoSave]);

  // ════════════════════════════════════════════════════════════
  // TOGGLE — DOM builder
  // ════════════════════════════════════════════════════════════

  const buildToggleDOM = useCallback((wrapper: HTMLElement, settings: ToggleSettings) => {
    const isExpanded = wrapper.getAttribute('data-toggle-expanded') !== 'false';
    // On first build, use defaultExpanded
    const expanded = wrapper.hasAttribute('data-toggle-expanded') ? isExpanded : settings.defaultExpanded;

    const existingContent = wrapper.getAttribute('data-toggle-content') || '';
    wrapper.innerHTML = '';
    wrapper.style.cssText = 'border:1px solid var(--ws-border-strong);border-radius:6px;overflow:hidden;';
    wrapper.setAttribute('data-toggle-expanded', String(expanded));

    // Header
    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;gap:8px;padding:10px 14px;background:var(--ws-bg-subtle);cursor:pointer;user-select:none;';

    // Arrow
    const arrow = document.createElement('span');
    arrow.style.cssText = `flex-shrink:0;transition:transform 0.15s;transform:rotate(${expanded ? '90deg' : '0deg'});color:var(--ws-text-tertiary);`;
    arrow.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 2l4 4-4 4"/></svg>';
    header.appendChild(arrow);

    // Heading input
    const headingEl = document.createElement('input');
    headingEl.type = 'text';
    headingEl.value = settings.heading || '';
    headingEl.placeholder = 'Toggle heading…';
    headingEl.style.cssText = 'flex:1;border:none;outline:none;background:transparent;font-size:14px;font-weight:600;font-family:inherit;padding:0;color:var(--ws-text);';
    headingEl.addEventListener('input', (e) => {
      e.stopPropagation();
      settings.heading = headingEl.value;
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
      triggerAutoSave();
    });
    headingEl.addEventListener('keydown', (e) => { e.stopPropagation(); });
    headingEl.addEventListener('click', (e) => { e.stopPropagation(); });
    header.appendChild(headingEl);

    // Toggle click on header (but not on input)
    header.addEventListener('click', (e) => {
      if (e.target === headingEl) return;
      e.stopPropagation();
      const next = !( wrapper.getAttribute('data-toggle-expanded') === 'true' );
      wrapper.setAttribute('data-toggle-expanded', String(next));
      buildToggleDOM(wrapper, settings);
      // Sync sidebar
      const blockId = wrapper.getAttribute('data-block-id') || '';
      setActiveBlock({ id: blockId, type: 'toggle', settings: { ...settings } });
      setActiveBlockEl(wrapper);
      setShowBlockSidebar(true);
      triggerAutoSave();
    });

    wrapper.appendChild(header);

    // Body (editable, only when expanded)
    if (expanded) {
      const body = document.createElement('div');
      body.setAttribute('data-toggle-body', 'true');
      body.style.cssText = 'padding:12px 16px;border-top:1px solid var(--ws-border);';

      const bodyContent = document.createElement('div');
      bodyContent.setAttribute('contenteditable', 'true');
      bodyContent.style.cssText = 'font-size:14px;line-height:1.7;color:var(--ws-text);outline:none;min-height:24px;';
      bodyContent.innerHTML = existingContent || '<p style="margin:0">Toggle content…</p>';
      bodyContent.addEventListener('input', (e) => {
        e.stopPropagation();
        wrapper.setAttribute('data-toggle-content', bodyContent.innerHTML);
        triggerAutoSave();
      });
      bodyContent.addEventListener('keydown', (e) => { e.stopPropagation(); });

      body.appendChild(bodyContent);
      wrapper.appendChild(body);
    }
  }, [triggerAutoSave]);

  // ════════════════════════════════════════════════════════════
  // CODE BLOCK — DOM builder
  // ════════════════════════════════════════════════════════════

  /** Save code settings without rebuild (preserves textarea focus) */
  const saveCodeBlockSettings = useCallback((wrapper: HTMLElement, settings: CodeBlockSettings) => {
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    const blockId = wrapper.getAttribute('data-block-id') || '';
    setActiveBlock(prev => prev?.id === blockId ? { ...prev, settings: { ...settings } } : prev);
    triggerAutoSave();
  }, [triggerAutoSave]);

  const buildCodeBlockDOM = useCallback((wrapper: HTMLElement, settings: CodeBlockSettings) => {
    wrapper.innerHTML = '';
    wrapper.style.cssText = 'border-radius:6px;overflow:hidden;border:1px solid var(--ws-border-strong);';

    // Header bar (language label)
    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:6px 14px;background:var(--ws-bg-subtle);border-bottom:1px solid var(--ws-border);font-size:12px;color:var(--ws-text-secondary);';
    const langLabel = LANGUAGES.find(l => l.id === settings.language)?.label || settings.language;
    header.innerHTML = `<span style="font-weight:500">${langLabel}</span><span style="font-size:11px;color:var(--ws-text-quaternary)">Code Block</span>`;
    wrapper.appendChild(header);

    // Code area
    const codeArea = document.createElement('div');
    codeArea.style.cssText = 'display:flex;background:#1e1e2e;';

    // Line numbers
    if (settings.showLineNumbers) {
      const gutter = document.createElement('div');
      gutter.setAttribute('data-code-gutter', 'true');
      gutter.style.cssText = 'padding:14px 0;min-width:40px;text-align:right;font-family:"SF Mono","Consolas","Menlo",monospace;font-size:13px;line-height:1.6;color:#585b70;user-select:none;border-right:1px solid #313244;';
      // Compute line numbers from code
      const lines = (settings.code || '\n').split('\n');
      gutter.innerHTML = lines.map((_, i) => `<div style="padding:0 10px 0 0">${i + 1}</div>`).join('');
      codeArea.appendChild(gutter);
    }

    // Textarea for code input
    const textarea = document.createElement('textarea');
    textarea.value = settings.code || '';
    textarea.placeholder = '// Write your code here…';
    textarea.spellcheck = false;
    textarea.style.cssText = `
      flex:1;
      padding:14px 16px;
      background:transparent;
      color:#cdd6f4;
      border:none;
      outline:none;
      font-family:"SF Mono","Consolas","Menlo",monospace;
      font-size:13px;
      line-height:1.6;
      resize:vertical;
      min-height:80px;
      tab-size:2;
      ${settings.wordWrap ? 'white-space:pre-wrap;word-break:break-all;' : 'white-space:pre;overflow-x:auto;'}
    `;

    textarea.addEventListener('input', (e) => {
      e.stopPropagation();
      settings.code = textarea.value;
      // Update line numbers without full rebuild
      if (settings.showLineNumbers) {
        const gutter = wrapper.querySelector('[data-code-gutter]');
        if (gutter) {
          const lines = (textarea.value || '\n').split('\n');
          gutter.innerHTML = lines.map((_, i) => `<div style="padding:0 10px 0 0">${i + 1}</div>`).join('');
        }
      }
      saveCodeBlockSettings(wrapper, settings);
    });

    textarea.addEventListener('keydown', (e) => {
      e.stopPropagation();
      // Tab inserts spaces instead of moving focus
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        textarea.value = textarea.value.substring(0, start) + '  ' + textarea.value.substring(end);
        textarea.selectionStart = textarea.selectionEnd = start + 2;
        settings.code = textarea.value;
        saveCodeBlockSettings(wrapper, settings);
      }
    });

    codeArea.appendChild(textarea);
    wrapper.appendChild(codeArea);
  }, [saveCodeBlockSettings]);

  // ════════════════════════════════════════════════════════════
  // MATH EQUATION — DOM builder (block-level KaTeX display)
  // ════════════════════════════════════════════════════════════

  /** Render a LaTeX expression in display mode */
  const renderMathDisplay = useCallback((expr: string): string => {
    if (!expr.trim()) return '<span style="color:var(--ws-text-quaternary);font-style:italic;font-size:16px">Math Equation</span>';
    try {
      return katex.renderToString(expr, {
        throwOnError: true,
        displayMode: true,
      });
    } catch (err: any) {
      const msg = err?.message || 'Invalid expression';
      return `<div style="display:flex;align-items:center;justify-content:center;gap:6px;padding:8px 16px;background:rgba(219,55,55,0.06);border:1px solid rgba(219,55,55,0.2);border-radius:6px;font-size:13px;color:#db3737;font-style:italic" title="${msg.replace(/"/g, '&quot;')}">` +
        `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#db3737" stroke-width="1.5"><circle cx="8" cy="8" r="6"/><path d="M8 5v4M8 10.5v.5"/></svg>` +
        `LaTeX error</div>`;
    }
  }, []);

  const buildMathEquationDOM = useCallback((wrapper: HTMLElement, settings: MathEquationSettings) => {
    wrapper.innerHTML = '';
    wrapper.style.cssText = 'text-align:center;padding:16px 12px;';

    const rendered = document.createElement('div');
    rendered.innerHTML = renderMathDisplay(settings.expression);
    // Force dark-mode text color on KaTeX elements
    rendered.querySelectorAll('[style]').forEach(el => {
      (el as HTMLElement).style.removeProperty('color');
    });
    wrapper.appendChild(rendered);
  }, [renderMathDisplay]);

  // ════════════════════════════════════════════════════════════
  // STUB DOM BUILDERS (Image, Video, etc.)
  // ════════════════════════════════════════════════════════════

  const buildImageDOM = useCallback((wrapper: HTMLElement, settings: any) => {
    wrapper.innerHTML = '';
    wrapper.style.margin = '16px 0';
    if (!settings?.url) {
      const ph = document.createElement('div');
      ph.style.cssText = 'border: 1px dashed var(--ws-border); border-radius: 6px; padding: 32px; text-align: center; color: var(--ws-text-tertiary); background: var(--ws-bg-subtle); cursor: pointer;';
      ph.innerHTML = `<div style="font-size: 24px; margin-bottom: 8px;">🖼️</div><div style="font-size: 13px; font-weight: 500;">Click to configure Image</div>`;
      wrapper.appendChild(ph);
    } else {
      const img = document.createElement('img');
      img.src = settings.url;
      img.alt = settings.altText || 'Image';
      img.style.cssText = 'max-width: 100%; height: auto; display: block; border-radius: 6px;';
      wrapper.appendChild(img);
    }
  }, []);

  const buildVideoDOM = useCallback((wrapper: HTMLElement, settings: any) => {
    wrapper.innerHTML = '';
    wrapper.style.margin = '16px 0';
    if (!settings?.url) {
      const ph = document.createElement('div');
      ph.style.cssText = 'border: 1px dashed var(--ws-border); border-radius: 6px; padding: 32px; text-align: center; color: var(--ws-text-tertiary); background: var(--ws-bg-subtle); cursor: pointer;';
      ph.innerHTML = `<div style="font-size: 24px; margin-bottom: 8px;">🎥</div><div style="font-size: 13px; font-weight: 500;">Click to configure Video Embed</div>`;
      wrapper.appendChild(ph);
    } else {
      let embedUrl = settings.url;
      // Convert YouTube watch URL to embed
      if (embedUrl.includes('youtube.com/watch?v=')) {
        embedUrl = embedUrl.replace('watch?v=', 'embed/');
        const ampersand = embedUrl.indexOf('&');
        if (ampersand > -1) embedUrl = embedUrl.substring(0, ampersand);
      } else if (embedUrl.includes('youtu.be/')) {
        embedUrl = embedUrl.replace('youtu.be/', 'youtube.com/embed/');
        const query = embedUrl.indexOf('?');
        if (query > -1) embedUrl = embedUrl.substring(0, query);
      }
      
      const iframe = document.createElement('iframe');
      iframe.src = embedUrl;
      iframe.style.cssText = 'width: 100%; aspect-ratio: 16/9; border: none; border-radius: 6px;';
      iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
      iframe.allowFullscreen = true;
      wrapper.appendChild(iframe);
    }
  }, []);

  const buildFileDOM = useCallback((wrapper: HTMLElement, settings: any) => {
    wrapper.innerHTML = '';
    wrapper.style.margin = '8px 0';
    if (!settings?.url) {
      const ph = document.createElement('div');
      ph.style.cssText = 'border: 1px dashed var(--ws-border); border-radius: 6px; padding: 16px; text-align: center; color: var(--ws-text-tertiary); background: var(--ws-bg-subtle); cursor: pointer;';
      ph.innerHTML = `<div style="font-size: 20px; margin-bottom: 4px;">📎</div><div style="font-size: 13px;">Add File URL</div>`;
      wrapper.appendChild(ph);
    } else {
      const card = document.createElement('a');
      card.href = settings.url;
      card.target = '_blank';
      card.rel = 'noopener noreferrer';
      card.style.cssText = 'display: flex; align-items: center; padding: 12px 16px; border: 1px solid var(--ws-border); border-radius: 6px; text-decoration: none; color: var(--ws-text); background: var(--ws-bg); transition: background 0.15s; cursor: pointer;';
      card.innerHTML = `<div style="font-size: 20px; margin-right: 12px; color: var(--ws-text-secondary);">📎</div><div style="flex: 1; min-width: 0;"><div style="font-size: 14px; font-weight: 500; margin-bottom: 2px;">${settings.fileName || 'Download File'}</div><div style="font-size: 12px; color: var(--ws-text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 400px;">${settings.url}</div></div>`;
      wrapper.appendChild(card);
    }
  }, []);

  const buildBookmarkDOM = useCallback((wrapper: HTMLElement, settings: any) => {
    wrapper.innerHTML = '';
    wrapper.style.margin = '8px 0';
    if (!settings?.url) {
      const ph = document.createElement('div');
      ph.style.cssText = 'border: 1px dashed var(--ws-border); border-radius: 6px; padding: 16px; text-align: center; color: var(--ws-text-tertiary); background: var(--ws-bg-subtle); cursor: pointer;';
      ph.innerHTML = `<div style="font-size: 20px; margin-bottom: 4px;">🔖</div><div style="font-size: 13px;">Add Bookmark URL</div>`;
      wrapper.appendChild(ph);
    } else {
      const card = document.createElement('a');
      card.href = settings.url;
      card.target = '_blank';
      card.rel = 'noopener noreferrer';
      card.style.cssText = 'display: flex; border: 1px solid var(--ws-border); border-radius: 6px; text-decoration: none; color: var(--ws-text); overflow: hidden; background: var(--ws-bg); transition: border-color 0.15s;';
      card.innerHTML = `<div style="padding: 16px; flex: 1; display: flex; flex-direction: column; justify-content: center;"><div style="font-size: 14px; font-weight: 500; margin-bottom: 4px;">${settings.title || settings.url}</div><div style="font-size: 12px; color: var(--ws-text-secondary); margin-bottom: 8px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">${settings.description || ''}</div><div style="font-size: 11px; color: var(--ws-text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 300px;">${settings.url}</div></div>`;
      wrapper.appendChild(card);
    }
  }, []);

  const buildMermaidDOM = useCallback((wrapper: HTMLElement, settings: any) => {
    wrapper.innerHTML = '';
    wrapper.style.margin = '16px 0';
    if (!settings?.code) {
      const ph = document.createElement('div');
      ph.style.cssText = 'border: 1px dashed var(--ws-border); border-radius: 6px; padding: 32px; text-align: center; color: var(--ws-text-tertiary); background: var(--ws-bg-subtle); cursor: pointer;';
      ph.innerHTML = `<div style="font-size: 24px; margin-bottom: 8px;">📊</div><div style="font-size: 13px; font-weight: 500;">Click to write Mermaid syntax</div>`;
      wrapper.appendChild(ph);
    } else {
      const container = document.createElement('div');
      container.style.cssText = 'display: flex; justify-content: center; padding: 16px; border: 1px solid var(--ws-border-subtle); border-radius: 6px; background: var(--ws-bg); overflow: auto;';
      
      import('mermaid').then((mermaidObj) => {
        const mermaid = mermaidObj.default;
        mermaid.initialize({ startOnLoad: false, theme: 'default' });
        const id = 'mermaid-' + Math.random().toString(36).substring(2, 9);
        mermaid.render(id, settings.code).then(({ svg }) => {
          container.innerHTML = svg;
        }).catch((err) => {
          container.innerHTML = `<div style="color: var(--ws-danger); font-size: 12px; font-family: monospace; white-space: pre-wrap;">${err.message || 'Syntax Error'}</div>`;
        });
      });
      wrapper.appendChild(container);
    }
  }, []);

  const buildChartDOM = useCallback((wrapper: HTMLElement, settings: any) => {
    wrapper.innerHTML = '';
    wrapper.style.margin = '16px 0';
    if (!settings?.dataJson) {
      const ph = document.createElement('div');
      ph.style.cssText = 'border: 1px dashed var(--ws-border); border-radius: 6px; padding: 32px; text-align: center; color: var(--ws-text-tertiary); background: var(--ws-bg-subtle); cursor: pointer;';
      ph.innerHTML = `<div style="font-size: 24px; margin-bottom: 8px;">📈</div><div style="font-size: 13px; font-weight: 500;">Click to configure Chart JSON</div>`;
      wrapper.appendChild(ph);
    } else {
      const ph = document.createElement('div');
      ph.style.cssText = 'border: 1px solid var(--ws-border-subtle); border-radius: 6px; padding: 32px; text-align: center; color: var(--ws-text-secondary); background: var(--ws-bg); cursor: pointer;';
      ph.innerHTML = `<div style="font-size: 32px; margin-bottom: 8px;">📊</div><div style="font-size: 14px; font-weight: 500; text-transform: uppercase;">${settings.type} CHART PREVIEW</div><div style="font-size: 12px; margin-top: 8px; color: var(--ws-text-tertiary);">Interactive Charts are not natively rendered in editor view yet.</div>`;
      wrapper.appendChild(ph);
    }
  }, []);

  const buildColumnsDOM = useCallback((wrapper: HTMLElement) => {
    wrapper.innerHTML = '';
    const container = document.createElement('div');
    container.style.cssText = 'display: flex; gap: 16px; margin: 8px 0; width: 100%;';
    
    for (let i=0; i<2; i++) {
      const col = document.createElement('div');
      col.style.cssText = 'flex: 1; min-height: 50px; padding: 8px; border: 1px dashed var(--ws-border); border-radius: 6px;';
      col.setAttribute('contenteditable', 'true');
      const p = document.createElement('p');
      p.innerHTML = '<br>';
      col.appendChild(p);
      container.appendChild(col);
    }
    wrapper.appendChild(container);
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
        // Insert cursor landing zone — a zero-width space so the caret can sit after the block
        const landing = document.createTextNode('\u200B');
        span.parentNode!.insertBefore(landing, span.nextSibling);
        range.setStart(landing, 1);
        range.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(range);
      } else {
        editor.appendChild(span);
        const landing = document.createTextNode('\u200B');
        editor.appendChild(landing);
      }
      savedSelRange.current = null;

      setShowBlockSidebar(true);
      setActiveBlock({ id: blockId, type: 'current-date', settings: defaultSettings });
      setActiveBlockEl(span);

      triggerAutoSave();
      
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
        // Insert cursor landing zone — zero-width space so caret can sit after the block
        const landing = document.createTextNode('\u200B');
        span.parentNode!.insertBefore(landing, span.nextSibling);
        range.setStart(landing, 1);
        range.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(range);
      } else {
        editor.appendChild(span);
        const landing = document.createTextNode('\u200B');
        editor.appendChild(landing);
      }
      savedSelRange.current = null;

      setActiveBlock({ id: blockId, type: 'latex', settings: defaultSettings });
      setActiveBlockEl(span);
      setShowBlockSidebar(true);

      triggerAutoSave();
      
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
      setShowBlockSidebar(true);

      triggerAutoSave();
      
      return;
    }

    if (blockType === 'resource-link') {
      setShowResourcePicker(true);
      return;
    }

    if (blockType === 'object-property') {
      pendingOntologyBlockType.current = 'object-property';
      setShowOntologyPicker(true);
      return;
    }

    if (blockType === 'object-media') {
      setShowOntologyPicker(true);
      pendingOntologyBlockType.current = 'object-media';
      return;
    }

    if (blockType === 'checklist') {
      const defaultSettings = {
        items: [
          { id: `item-${Date.now()}-1`, text: '', checked: false },
          { id: `item-${Date.now()}-2`, text: '', checked: false },
          { id: `item-${Date.now()}-3`, text: '', checked: false },
        ],
        hideChecked: false,
        showProgress: true,
      };

      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'checklist');
      wrapper.setAttribute('data-block-settings', JSON.stringify(defaultSettings));
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      // Build the checklist DOM
      buildChecklistDOM(wrapper, defaultSettings);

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

      // Paragraph after
      const p = document.createElement('p');
      p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);

      editor.querySelectorAll('[data-block-selected="true"]').forEach(el => el.setAttribute('data-block-selected', 'false'));
      wrapper.setAttribute('data-block-selected', 'true');

      setActiveBlock({ id: blockId, type: 'checklist', settings: defaultSettings });
      setActiveBlockEl(wrapper);
      setShowBlockSidebar(true);

      triggerAutoSave();
      return;
    }

    if (blockType === 'page-break') {
      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'page-break');
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');
      wrapper.style.cssText = 'display:flex;align-items:center;gap:12px;padding:8px 0;margin:12px 0;user-select:none;cursor:default;';
      wrapper.innerHTML = '<div style="flex:1;border-top:2px dashed var(--ws-border-strong)"></div><span style="font-size:11px;color:var(--ws-text-quaternary);white-space:nowrap;font-style:italic;user-select:none">Page Break</span><div style="flex:1;border-top:2px dashed var(--ws-border-strong)"></div>';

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

      const p = document.createElement('p');
      p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);

      setActiveBlock(null);
      setActiveBlockEl(null);

      triggerAutoSave();
      return;
    }

    if (['image', 'video', 'file', 'bookmark', 'mermaid', 'chart'].includes(blockType)) {
      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', blockType);
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');
      
      if (blockType === 'image') buildImageDOM(wrapper, {});
      else if (blockType === 'video') buildVideoDOM(wrapper, {});
      else if (blockType === 'file') buildFileDOM(wrapper, {});
      else if (blockType === 'bookmark') buildBookmarkDOM(wrapper, {});
      else if (blockType === 'mermaid') buildMermaidDOM(wrapper, {});
      else if (blockType === 'chart') buildChartDOM(wrapper, {});

      const saved = savedSelRange.current;
      if (saved && editor.contains(saved.startContainer)) {
        let insertRef: Node | null = saved.startContainer;
        while (insertRef && insertRef.parentNode !== editor) insertRef = insertRef.parentNode;
        if (insertRef && insertRef.parentNode === editor) editor.insertBefore(wrapper, insertRef.nextSibling);
        else editor.appendChild(wrapper);
      } else editor.appendChild(wrapper);
      
      savedSelRange.current = null;
      const p = document.createElement('p'); p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);
      
      
      setActiveBlock({ id: blockId, type: blockType, settings: {} });
      setActiveBlockEl(wrapper);
      setShowBlockSidebar(true);
      triggerAutoSave();
      return;
    }

    if (blockType === 'columns') {
      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'columns');
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');
      
      buildColumnsDOM(wrapper);
      
      const saved = savedSelRange.current;
      if (saved && editor.contains(saved.startContainer)) {
        let insertRef: Node | null = saved.startContainer;
        while (insertRef && insertRef.parentNode !== editor) insertRef = insertRef.parentNode;
        if (insertRef && insertRef.parentNode === editor) editor.insertBefore(wrapper, insertRef.nextSibling);
        else editor.appendChild(wrapper);
      } else editor.appendChild(wrapper);
      
      savedSelRange.current = null;
      const p = document.createElement('p'); p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);
      
      setActiveBlock(null);
      setActiveBlockEl(null);
      triggerAutoSave();
      return;
    }

    if (blockType === 'callout') {
      const preset = getPreset('info');
      const defaultSettings = {
        style: 'info' as const,
        icon: preset.icon,
        title: '',
        collapsible: false,
        collapsed: false,
        showBorder: true,
      };

      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'callout');
      wrapper.setAttribute('data-block-settings', JSON.stringify(defaultSettings));
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      buildCalloutDOM(wrapper, defaultSettings);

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

      const p = document.createElement('p');
      p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);

      editor.querySelectorAll('[data-block-selected="true"]').forEach(el => el.setAttribute('data-block-selected', 'false'));
      wrapper.setAttribute('data-block-selected', 'true');

      setActiveBlock({ id: blockId, type: 'callout', settings: defaultSettings });
      setActiveBlockEl(wrapper);
      setShowBlockSidebar(true);

      triggerAutoSave();
      return;
    }

    // ── DIVIDER — simple horizontal rule ──
    if (blockType === 'divider') {
      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'divider');
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');
      wrapper.style.cssText = 'padding:4px 0;margin:8px 0;cursor:pointer;user-select:none;';
      wrapper.innerHTML = '<hr style="border:none;border-top:1px solid var(--ws-border-strong);margin:0" />';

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

      const p = document.createElement('p');
      p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);

      // Divider has no sidebar config — deselect
      setActiveBlock(null);
      setActiveBlockEl(null);

      triggerAutoSave();
      return;
    }

    // ── QUOTE — styled blockquote with editable content ──
    if (blockType === 'quote') {
      const defaultSettings: QuoteSettings = {
        style: 'accent',
        attribution: '',
        showAttribution: false,
      };

      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'quote');
      wrapper.setAttribute('data-block-settings', JSON.stringify(defaultSettings));
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      buildQuoteDOM(wrapper, defaultSettings);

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

      const p = document.createElement('p');
      p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);

      editor.querySelectorAll('[data-block-selected="true"]').forEach(el => el.setAttribute('data-block-selected', 'false'));
      wrapper.setAttribute('data-block-selected', 'true');

      setActiveBlock({ id: blockId, type: 'quote', settings: defaultSettings });
      setActiveBlockEl(wrapper);
      setShowBlockSidebar(true);

      triggerAutoSave();
      return;
    }

    // ── TOGGLE — collapsible section with heading + content ──
    if (blockType === 'toggle') {
      const defaultSettings: ToggleSettings = {
        heading: '',
        defaultExpanded: true,
      };

      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'toggle');
      wrapper.setAttribute('data-block-settings', JSON.stringify(defaultSettings));
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      buildToggleDOM(wrapper, defaultSettings);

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

      const p = document.createElement('p');
      p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);

      editor.querySelectorAll('[data-block-selected="true"]').forEach(el => el.setAttribute('data-block-selected', 'false'));
      wrapper.setAttribute('data-block-selected', 'true');

      setActiveBlock({ id: blockId, type: 'toggle', settings: defaultSettings });
      setActiveBlockEl(wrapper);
      setShowBlockSidebar(true);

      triggerAutoSave();
      return;
    }

    // ── CODE BLOCK — syntax-highlighted code editor ──
    if (blockType === 'code-block') {
      const defaultSettings: CodeBlockSettings = {
        language: 'javascript',
        showLineNumbers: true,
        wordWrap: false,
        code: '',
      };

      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'code-block');
      wrapper.setAttribute('data-block-settings', JSON.stringify(defaultSettings));
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      buildCodeBlockDOM(wrapper, defaultSettings);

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

      const p = document.createElement('p');
      p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);

      editor.querySelectorAll('[data-block-selected="true"]').forEach(el => el.setAttribute('data-block-selected', 'false'));
      wrapper.setAttribute('data-block-selected', 'true');

      setActiveBlock({ id: blockId, type: 'code-block', settings: defaultSettings });
      setActiveBlockEl(wrapper);
      setShowBlockSidebar(true);

      triggerAutoSave();
      return;
    }

    // ── MATH EQUATION — block-level KaTeX display mode ──
    if (blockType === 'math-equation') {
      const defaultSettings: MathEquationSettings = {
        expression: '\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}',
      };

      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'math-equation');
      wrapper.setAttribute('data-block-settings', JSON.stringify(defaultSettings));
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      buildMathEquationDOM(wrapper, defaultSettings);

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

      const p = document.createElement('p');
      p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);

      editor.querySelectorAll('[data-block-selected="true"]').forEach(el => el.setAttribute('data-block-selected', 'false'));
      wrapper.setAttribute('data-block-selected', 'true');

      setActiveBlock({ id: blockId, type: 'math-equation', settings: defaultSettings });
      setActiveBlockEl(wrapper);
      setShowBlockSidebar(true);

      triggerAutoSave();
      return;
    }
  }, [formatDate, renderLatex, triggerAutoSave, buildChecklistDOM, rebuildChecklist, buildQuoteDOM, buildToggleDOM, buildCodeBlockDOM, buildMathEquationDOM]);

  /** Handle ontology selection — insert object property or media block */
  const handleOntologySelect = useCallback((selection: OntologySelection) => {
    setShowOntologyPicker(false);
    const editor = editorRef.current;
    if (!editor || !selection.object) return;

    const pending = pendingOntologyBlockType.current;
    pendingOntologyBlockType.current = 'object-property'; // reset

    blockCounter.current += 1;
    const obj = selection.object;
    const ot = selection.objectType;
    const color = ot.color || '#2d72d2';
    const iconName = ot.icon || 'cube';
    const iconHtml = iconSvg(iconName, 14, color);

    // ── OBJECT PROPERTY — inline span ──
    if (pending === 'object-property') {
      const blockId = `block-object-property-${Date.now()}-${blockCounter.current}`;
      const settings = {
        objectId: obj.id, objectName: obj.name,
        objectTypeId: ot.id, objectTypeName: ot.name,
        objectTypeIcon: iconName, objectTypeColor: color,
        properties: obj.properties,
        displayProperty: '', showIcon: true,
        showPropertiesOnHover: false, showPropertyName: false,
        applyOntologyFormatting: false, disableLink: false,
        showCustomEmptyValue: false, customEmptyValue: '',
      };

      const span = document.createElement('span');
      span.setAttribute('data-block-id', blockId);
      span.setAttribute('data-block-type', 'object-property');
      span.setAttribute('data-block-inline', 'true');
      span.setAttribute('data-block-settings', JSON.stringify(settings));
      span.setAttribute('contenteditable', 'false');
      
      span.innerHTML = `${iconHtml} ${obj.name}`;
      span.style.cssText = `display:inline;padding:1px 8px;background:${color}14;border:1px solid ${color}40;border-radius:4px;font-size:13px;font-weight:500;color:${color};cursor:pointer;user-select:none;vertical-align:baseline;white-space:nowrap;`;

      const saved = savedSelRange.current;
      if (saved && editor.contains(saved.startContainer)) {
        const sel = window.getSelection();
        sel?.removeAllRanges(); sel?.addRange(saved);
        const range = sel!.getRangeAt(0);
        range.deleteContents(); range.insertNode(span);
        const landing = document.createTextNode('\u200B');
        span.parentNode!.insertBefore(landing, span.nextSibling);
        range.setStart(landing, 1); range.collapse(true);
        sel?.removeAllRanges(); sel?.addRange(range);
      } else {
        editor.appendChild(span);
        editor.appendChild(document.createTextNode('\u200B'));
      }
      savedSelRange.current = null;
      setActiveBlock({ id: blockId, type: 'object-property', settings });
      setActiveBlockEl(span);
      setShowBlockSidebar(true);
      triggerAutoSave();
      return;
    }

    // ── OBJECT MEDIA — block-level embed ──
    if (pending === 'object-media') {
      const blockId = `block-object-media-${Date.now()}-${blockCounter.current}`;
      const settings = {
        objectId: obj.id, objectName: obj.name,
        objectTypeId: ot.id, objectTypeName: ot.name,
        objectTypeIcon: iconName, objectTypeColor: color,
        properties: obj.properties,
        mediaProperty: '', mediaUrl: '', mediaType: 'unknown' as const,
        showCaption: false, captionText: '', fitMode: 'contain' as const,
      };

      // Block-level wrapper
      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'object-media');
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      // Build the media card
      const card = document.createElement('div');
      card.className = 'blockMediaCard';
      card.style.cssText = `
        border: 1px solid var(--ws-border-strong);
        border-radius: 8px;
        overflow: hidden;
        background: var(--ws-bg-subtle);
        min-height: 120px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
      `;

      // Header bar
      const header = document.createElement('div');
      header.style.cssText = `
        display: flex; align-items: center; gap: 8px;
        padding: 8px 14px; width: 100%;
        background: var(--ws-bg-elevated);
        border-bottom: 1px solid var(--ws-border);
        font-size: 12px; color: var(--ws-text-secondary);
        box-sizing: border-box;
      `;
      header.innerHTML = `<span style="display:inline-flex;align-items:center">${iconSvg(iconName, 14, color)}</span><span style="font-weight:600;color:var(--ws-text)">${obj.name}</span>`;
      card.appendChild(header);

      // Placeholder
      const placeholder = document.createElement('div');
      placeholder.className = 'blockMediaPlaceholder';
      placeholder.style.cssText = `
        padding: 32px; text-align: center;
        color: var(--ws-text-quaternary); font-size: 13px;
      `;
      placeholder.innerHTML = `
        <svg width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1">
          <rect x="6" y="10" width="36" height="28" rx="4" />
          <circle cx="16" cy="22" r="4" />
          <path d="M6 34l10-10 6 6 8-8 12 12" />
        </svg>
        <div style="margin-top:8px">Select a media property in the sidebar</div>
      `;
      card.appendChild(placeholder);

      wrapper.appendChild(card);

      // Insert at saved caret position (block-level)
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

      // Paragraph after
      const p = document.createElement('p');
      p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);

      editor.querySelectorAll('[data-block-selected="true"]').forEach(el => el.setAttribute('data-block-selected', 'false'));
      wrapper.setAttribute('data-block-selected', 'true');

      setActiveBlock({ id: blockId, type: 'object-media', settings });
      setActiveBlockEl(wrapper);
      setShowBlockSidebar(true);
      triggerAutoSave();
      return;
    }
  }, [triggerAutoSave]);

  /** Insert a resource link after user selects from ResourcePicker */
  const handleResourceSelect = useCallback((resource: ResourceItem) => {
    setShowResourcePicker(false);
    const editor = editorRef.current;
    if (!editor) return;

    blockCounter.current += 1;
    const blockId = `block-resource-link-${Date.now()}-${blockCounter.current}`;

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

    // Type icon map (emoji for generic resource types, SVG for object_type)
    const typeIcons: Record<string, string> = {
      project: '📁', folder: '📂', dataset: '📊', page: '📄',
      graph: '🔗', notebook: '📓',
      dashboard: '📈', file: '📎',
    };
    const isObjectType = resource.type === 'object_type';
    const icon = isObjectType ? iconSvg('cube', 12, '#2d72d2') : (typeIcons[resource.type] || '📄');

    const link = document.createElement('span');
    link.setAttribute('data-block-id', blockId);
    link.setAttribute('data-block-type', 'resource-link');
    link.setAttribute('data-block-inline', 'true');
    link.setAttribute('data-block-nav', navTarget);
    link.setAttribute('contenteditable', 'false');
    link.innerHTML = `${icon} ${resource.name}`;
    link.title = resource.path;

    // Insert at saved caret position (captured before BlockPicker opened)
    const saved = savedSelRange.current;
    if (saved && editor.contains(saved.startContainer)) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(saved);
      const range = sel!.getRangeAt(0);
      range.deleteContents();
      range.insertNode(link);
      const landing = document.createTextNode('\u200B');
      link.parentNode!.insertBefore(landing, link.nextSibling);
      range.setStart(landing, 1);
      range.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(range);
    } else {
      editor.appendChild(link);
      editor.appendChild(document.createTextNode('\u200B'));
    }
    savedSelRange.current = null;

    const scrollY = canvasAreaRef.current?.scrollTop ?? 0;
    editor.focus();
    if (canvasAreaRef.current) canvasAreaRef.current.scrollTop = scrollY;
    triggerAutoSave();
  }, [triggerAutoSave]);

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
      el.querySelectorAll('[style]').forEach(child => {
        (child as HTMLElement).style.removeProperty('color');
      });
      el.setAttribute('data-block-settings', JSON.stringify(settings));
    }

    if (block.type === 'object-property') {
      const s = block.settings;
      // Determine what text to display
      let displayText = s.objectName || 'Object';
      if (s.displayProperty && s.properties?.[s.displayProperty] != null) {
        const val = s.properties[s.displayProperty];
        displayText = String(val);
        if (s.showPropertyName) {
          const label = s.displayProperty.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase());
          displayText = `${label}: ${displayText}`;
        }
      }
      // Handle empty values
      if (!displayText.trim() && s.showCustomEmptyValue && s.customEmptyValue) {
        displayText = s.customEmptyValue;
      }
      // Build display with optional icon
      const iconStr = s.showIcon ? iconSvg(s.objectTypeIcon || 'cube', 12, s.objectTypeColor || '#2d72d2') + ' ' : '';
      el.innerHTML = iconStr + displayText;
      // Update color
      const color = s.objectTypeColor || '#2d72d2';
      el.style.color = color;
      el.style.background = color + '14';
      el.style.borderColor = color + '40';
      el.setAttribute('data-block-settings', JSON.stringify(s));
    }

    if (block.type === 'image') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildImageDOM(el, s);
    }
    if (block.type === 'video') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildVideoDOM(el, s);
    }
    if (block.type === 'file') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildFileDOM(el, s);
    }
    if (block.type === 'bookmark') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildBookmarkDOM(el, s);
    }
    if (block.type === 'mermaid') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildMermaidDOM(el, s);
    }
    if (block.type === 'chart') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildChartDOM(el, s);
    }

    if (block.type === 'object-media') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));

      // Find or create the card content area
      const card = el.querySelector('.blockMediaCard') as HTMLElement;
      if (!card) { setActiveBlock(block); triggerAutoSave(); return; }

      // Remove old placeholder/media
      const oldPlaceholder = card.querySelector('.blockMediaPlaceholder');
      const oldMedia = card.querySelector('.blockMediaContent');
      if (oldPlaceholder) oldPlaceholder.remove();
      if (oldMedia) oldMedia.remove();

      if (s.mediaUrl && s.mediaType === 'image') {
        const container = document.createElement('div');
        container.className = 'blockMediaContent';
        container.style.cssText = 'width:100%;';
        const img = document.createElement('img');
        img.src = s.mediaUrl;
        img.alt = s.objectName || 'Media';
        img.style.cssText = `width:100%;height:auto;display:block;object-fit:${s.fitMode || 'contain'};`;
        img.onerror = () => { img.style.display = 'none'; };
        container.appendChild(img);
        if (s.showCaption) {
          const caption = document.createElement('div');
          caption.style.cssText = 'padding:8px 14px;font-size:12px;color:var(--ws-text-secondary);text-align:center;';
          caption.textContent = s.captionText || s.objectName || '';
          container.appendChild(caption);
        }
        card.appendChild(container);
      } else if (s.mediaUrl && s.mediaType === 'pdf') {
        const container = document.createElement('div');
        container.className = 'blockMediaContent';
        container.style.cssText = 'width:100%;';
        const iframe = document.createElement('iframe');
        iframe.src = s.mediaUrl;
        iframe.style.cssText = 'width:100%;height:400px;border:none;';
        container.appendChild(iframe);
        card.appendChild(container);
      } else {
        // Show placeholder
        const placeholder = document.createElement('div');
        placeholder.className = 'blockMediaPlaceholder';
        placeholder.style.cssText = 'padding:32px;text-align:center;color:var(--ws-text-quaternary);font-size:13px;';
        placeholder.innerHTML = `
          <svg width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1">
            <rect x="6" y="10" width="36" height="28" rx="4" />
            <circle cx="16" cy="22" r="4" />
            <path d="M6 34l10-10 6 6 8-8 12 12" />
          </svg>
          <div style="margin-top:8px">${s.mediaProperty ? 'Unable to render media from this property' : 'Select a media property in the sidebar'}</div>
        `;
        card.appendChild(placeholder);
      }

      // Update header
      const header = card.querySelector('div') as HTMLElement;
      if (header && header.style.borderBottom) {
        header.innerHTML = `<span style="display:inline-flex;align-items:center">${iconSvg(s.objectTypeIcon || 'cube', 14, s.objectTypeColor || '#2d72d2')}</span><span style="font-weight:600;color:var(--ws-text)">${s.objectName}</span>`;
      }
    }

    if (block.type === 'checklist') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildChecklistDOM(el, s);
    }

    if (block.type === 'callout') {
      const s = block.settings;
      // Preserve the body content before rebuild
      const bodyEl = el.querySelector('[data-callout-body] [contenteditable]') as HTMLElement;
      if (bodyEl) {
        el.setAttribute('data-callout-content', bodyEl.innerHTML);
      }
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildCalloutDOM(el, s);
    }

    if (block.type === 'quote') {
      const s = block.settings as QuoteSettings;
      // Preserve body content before rebuild
      const bodyEl = el.querySelector('[data-quote-body]') as HTMLElement;
      if (bodyEl) {
        el.setAttribute('data-quote-content', bodyEl.innerHTML);
      }
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildQuoteDOM(el, s);
    }

    if (block.type === 'toggle') {
      const s = block.settings as ToggleSettings;
      // Preserve body content before rebuild
      const bodyEl = el.querySelector('[data-toggle-body] [contenteditable]') as HTMLElement;
      if (bodyEl) {
        el.setAttribute('data-toggle-content', bodyEl.innerHTML);
      }
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildToggleDOM(el, s);
    }

    if (block.type === 'code-block') {
      const s = block.settings as CodeBlockSettings;
      // Preserve current code from textarea before rebuild
      const textarea = el.querySelector('textarea') as HTMLTextAreaElement;
      if (textarea) {
        s.code = textarea.value;
      }
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildCodeBlockDOM(el, s);
    }

    if (block.type === 'math-equation') {
      const s = block.settings as MathEquationSettings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildMathEquationDOM(el, s);
    }

    setActiveBlock(block);
    triggerAutoSave();
  }, [formatDate, renderLatex, triggerAutoSave, buildChecklistDOM, buildCalloutDOM, buildQuoteDOM, buildToggleDOM, buildCodeBlockDOM, buildMathEquationDOM]);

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
      const blockId = blockEl.getAttribute('data-block-id') || '';
      const blockType = blockEl.getAttribute('data-block-type') || '';

      // Page break — no sidebar, no selection, just ignore
      if (blockType === 'page-break' || blockType === 'divider') return;

      const settingsStr = blockEl.getAttribute('data-block-settings') || '{}';
      let settings: any = {};
      try { settings = JSON.parse(settingsStr); } catch {}

      setActiveBlock({ id: blockId, type: blockType, settings });
      setActiveBlockEl(blockEl);
      setShowBlockSidebar(true);

      // Block-level blocks (table, checklist, media) — also visually select
      if (blockEl.getAttribute('data-block-inline') !== 'true') {
        e.stopPropagation();
        blockEl.setAttribute('data-block-selected', 'true');
      }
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
      }
    }
  }, [onNavigate]);

  // ════════════════════════════════════════════════════════════
  // TOOLBAR ACTIONS
  // ════════════════════════════════════════════════════════════

  const handleBlockType = useCallback((id: string) => {
    const bt = BLOCKS.find(b => b.id === id);
    if (bt) exec('formatBlock', `<${bt.tag}>`);
    setBlockType(id);
    setShowBlockMenu(false);
    const scrollY = canvasAreaRef.current?.scrollTop ?? 0;
    editorRef.current?.focus();
    if (canvasAreaRef.current) canvasAreaRef.current.scrollTop = scrollY;
  }, []);

  const changeFontSize = useCallback((delta: number) => {
    setFontSize(prev => {
      const next = Math.max(8, Math.min(72, prev + delta));
      if (editorRef.current) editorRef.current.style.fontSize = `${next}px`;
      
      return next;
    });
  }, []);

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
        {doc.project_name && (
          <>
            <span className={styles.breadcrumbLink} onClick={() => {
              if (onNavigate && doc.project_id) {
                onNavigate({ type: 'project', projectId: doc.project_id, itemId: doc.project_id, name: doc.project_name || '' });
              } else {
                onBack();
              }
            }}>{doc.project_name}</span>
            <span className={styles.breadcrumbSep}>›</span>
          </>
        )}
        {doc.folder_name && (
          <>
            <span className={styles.breadcrumbLink} onClick={() => {
              if (onNavigate && doc.project_id && doc.parent_id) {
                onNavigate({ type: 'folder', projectId: doc.project_id, itemId: doc.parent_id, name: doc.folder_name || '', projectName: doc.project_name });
              } else {
                onBack();
              }
            }}>{doc.folder_name}</span>
            <span className={styles.breadcrumbSep}>›</span>
          </>
        )}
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
          <input className={styles.toolFontSizeInput} value={fontSize} onChange={e=>{const v=parseInt(e.target.value)||15;setFontSize(v);if(editorRef.current)editorRef.current.style.fontSize=`${v}px`;}}/>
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
        <button className={styles.toolBtn} title="Image" onClick={() => insertBlock('image')}>{I.image}</button>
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
                const nextSibling = activeBlockEl.nextSibling;
                activeBlockEl.remove();
                setActiveBlock(null);
                setActiveBlockEl(null);
                const scrollY = canvasAreaRef.current?.scrollTop ?? 0;
                editorRef.current?.focus();
                if (canvasAreaRef.current) canvasAreaRef.current.scrollTop = scrollY;
                triggerAutoSave();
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
              onDragOver={handleDragOver}
              onDrop={handleDrop}
              data-placeholder="Start typing, or press / to insert a widget…"
              spellCheck
            />
          </div>
        </div>

        {/* Block Configurator Sidebar — opens when a block is selected, stays open until user closes */}
        {showBlockSidebar && (
          <BlockSidebar
            block={activeBlock}
            onUpdate={updateBlock}
            onClose={() => { setShowBlockSidebar(false); setActiveBlock(null); setActiveBlockEl(null); }}
          />
        )}
      </div>

      {/* Block Picker Modal */}
      {showBlockPicker && (
        <BlockPicker
          onInsert={(blockId, meta) => {
            setShowBlockPicker(false);
            // Preserve scroll position — focus() on contentEditable scrolls to top
            const canvas = canvasAreaRef.current;
            const scrollY = canvas?.scrollTop ?? 0;
            editorRef.current?.focus();
            if (canvas) canvas.scrollTop = scrollY;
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

      {/* Ontology Picker Modal — for object-property blocks */}
      {showOntologyPicker && (
        <OntologyPicker
          userId={userId}
          onSelect={handleOntologySelect}
          onClose={() => setShowOntologyPicker(false)}
        />
      )}
    </div>
  );
}
