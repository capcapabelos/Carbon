// components/workspace/tabs/pages/folio/FolioEditor.tsx — v5.0
/**
 * Folio Editor — Clean continuous scroll
 *
 * Architecture: SINGLE contentEditable, continuous document (no pagination).
 * Clean, simple, robust — content flows naturally without page breaks.
 */

'use client';

import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { BlockEditorAPI } from './blocks/types';
import { buildImageDOM, upgradeRawImageToBlock } from './blocks/ImageBlock';
import { buildVideoDOM } from './blocks/VideoBlock';
import { buildToggleDOM } from './blocks/ToggleBlock';
import { buildCalloutDOM } from './blocks/CalloutBlock';
import { buildMermaidDOM } from './blocks/MermaidBlock';
import { buildFileDOM, buildBookmarkDOM, buildChartDOM, buildChecklistDOM, buildQuoteDOM, buildCodeBlockDOM, buildMathEquationDOM, buildColumnsDOM } from './blocks/BasicBlocks';
import { buildQueryResultDOM } from './blocks/QueryResultBlock';
import { buildWorkflowStatusDOM } from './blocks/WorkflowStatusBlock';

import katex from 'katex';
import 'katex/dist/katex.min.css';
import styles from './folio.module.css';
import { BlockPicker, BlockHandle, ResourcePicker, OntologyPicker, type ResourceItem, type OntologySelection } from './blocks';
import { ShareModal } from './sidebar/ShareModal';
import { SlashMenu } from './components/SlashMenu';
import { FolioHeader } from './components/FolioHeader';
import { FolioErrorBoundary } from './components/FolioErrorBoundary';
import NotepadExportModal from './components/NotepadExportModal';
import type { ExportFormat } from '@/lib/pages/export/types';
import { BlockSidebar, type BlockData, type CurrentDateSettings, type LaTeXSettings, type TableSettings } from './sidebar';
// CalloutConfig getPreset no longer needed — CalloutBlock has built-in themes
import { QUOTE_STYLES, type QuoteSettings } from './sidebar/QuoteConfig';
import { type ToggleSettings } from './sidebar/ToggleConfig';
import { type CodeBlockSettings, LANGUAGES } from './sidebar/CodeBlockConfig';
import { type MathEquationSettings } from './sidebar/MathEquationConfig';
import { useFolioAutosave } from './hooks/useFolioAutosave';
import { useFolioBlockSystem } from './hooks/useFolioBlockSystem';
import { useFolioSlashCommand } from './hooks/useFolioSlashCommand';
import { useFolioFormat, exec } from './hooks/useFolioFormat';
import { useFolioBacklinks } from './hooks/useFolioBacklinks';

/** Convert an icon name to an inline SVG HTML string (for DOM manipulation contexts) */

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
  readOnly?: boolean;
  onBack: () => void;
  /** File ▸ New notepad — returns to the home grid and opens the Save modal. */
  onNew?: () => void;
  /** File ▸ Rename — persist the new document name. Throws on failure. */
  onRename?: (next: string) => Promise<void> | void;
  /** Live uniqueness check for the rename input (red-X / green-tick). */
  checkRenameAvailable?: (next: string) => Promise<boolean>;
  /** File ▸ Move — opens the relocate dialog (hosted by PageTab). */
  onMove?: () => void;
  /** Current trash state — drives the Move-to-trash / Restore toggle. */
  trashed?: boolean;
  /** File ▸ Move to trash — opens the confirm (hosted by PageTab). */
  onTrash?: () => void;
  /** File ▸ Restore from trash — opens the confirm (hosted by PageTab). */
  onRestore?: () => void;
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
  /** Breadcrumb deep-link — opens Project & Files at the project root or a folder. */
  onOpenInFiles?: (projectId: string, folderId?: string | null) => void;
}

// ============================================================================
// HELPERS
// ============================================================================


// Save endpoint

// ============================================================================
// ICONS
// ============================================================================

const I = {
  undo: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 7h7a3 3 0 110 6H8" /><path d="M6 4L3 7l3 3" /></svg>,
  redo: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M13 7H6a3 3 0 100 6h2" /><path d="M10 4l3 3-3 3" /></svg>,
  bold: <span style={{ fontWeight: 700, fontSize: 14 }}>B</span>,
  italic: <span style={{ fontStyle: 'italic', fontWeight: 600, fontSize: 14 }}>I</span>,
  underline: <span style={{ textDecoration: 'underline', fontWeight: 600, fontSize: 14 }}>U</span>,
  strike: <span style={{ textDecoration: 'line-through', fontWeight: 600, fontSize: 14 }}>S</span>,
  code: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M5 4L2 8l3 4M11 4l3 4-3 4" /></svg>,
  link: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6.5 9.5a3 3 0 004 0l2-2a3 3 0 00-4-4l-1 1" /><path d="M9.5 6.5a3 3 0 00-4 0l-2 2a3 3 0 004 4l1-1" /></svg>,
  align: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3h12M2 6.5h8M2 10h12M2 13.5h6" /></svg>,
  image: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="2" y="3" width="12" height="10" rx="1.5" /><circle cx="5.5" cy="6.5" r="1.2" /><path d="M2 11l3-3 2 2 3-3 4 4" /></svg>,
  comment: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M2 3a1 1 0 011-1h10a1 1 0 011 1v7a1 1 0 01-1 1H6l-3 3V3z" /></svg>,
  more: <svg width={16} height={16} viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle cx="13" cy="8" r="1.3" /></svg>,
  settings: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="8" r="2" /><path d="M8 2v2M8 12v2M2 8h2M12 8h2M3.8 3.8l1.4 1.4M10.8 10.8l1.4 1.4M3.8 12.2l1.4-1.4M10.8 5.2l1.4-1.4" /></svg>,
  textColor: <svg width={15} height={15} viewBox="0 0 16 16" fill="none"><text x="4" y="11" fontSize="11" fontWeight="700" fill="currentColor">A</text><rect x="3" y="13" width="10" height="2" rx="0.5" fill="#2d72d2" /></svg>,
  highlight: <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M3 13l2-2 6-6 2 2-6 6-2 2-2-2z" /><path d="M9 3l4 4" /></svg>,
  widget: <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M7 2v10M2 7h10" /></svg>,
  outline: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M4 3h8M4 6h6M4 9h8M4 12h5" /></svg>,
  docLinks: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M6.5 9.5a2.5 2.5 0 003.5 0l1.5-1.5a2.5 2.5 0 00-3.5-3.5L7 5.5" /><path d="M9.5 6.5a2.5 2.5 0 00-3.5 0L4.5 8a2.5 2.5 0 003.5 3.5L9 10.5" /></svg>,
  history: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="8" r="6" /><path d="M8 5v3l2 1.5" /></svg>,
  docInfo: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M10 2H5a1.5 1.5 0 00-1.5 1.5v9A1.5 1.5 0 005 14h6a1.5 1.5 0 001.5-1.5V5.5L10 2z" /><path d="M10 2v4h2.5" /><path d="M7 8h2M7 10.5h1" /></svg>,
  chev: <svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3l2 2 2-2" /></svg>,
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

export function FolioEditorInner({ doc, userId, readOnly, onBack, onNew, onRename, checkRenameAvailable, onMove, trashed, onTrash, onRestore, onNavigate, onOpenInFiles, onSave }: FolioEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const [starred, setStarred] = useState(doc.pinned || false);
  // File ▸ Export as PDF / DOCX — drives the Notepad Export progress dialog.
  const [exportFormat, setExportFormat] = useState<ExportFormat | null>(null);
  // Stable accessor for the live editor element — passed to the export modal.
  // Must be identity-stable so the modal's run-once effect isn't re-triggered.
  const getEditorEl = useCallback(() => editorRef.current, []);


  const [showBlockMenu, setShowBlockMenu] = useState(false);
  const [fontSize, setFontSize] = useState(15);
  const [activeSidebar, setActiveSidebar] = useState<string | null>(null);
  const [editMode] = useState<'editing' | 'viewing'>('editing');

  const [showBlockPicker, setShowBlockPicker] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showResourcePicker, setShowResourcePicker] = useState(false);
  const [showOntologyPicker, setShowOntologyPicker] = useState(false);

  // ── Share State ──
  const [showShareModal, setShowShareModal] = useState(false);

  // ── Backlinks State ──
  const canvasAreaRef = useRef<HTMLDivElement>(null);

  // ── Hook-based architecture ──
  const savedSelRange = useRef<Range | null>(null);
  const { isBold, isItalic, isUnderline, isStrike, blockType, setBlockType, updateFormatState } = useFolioFormat();
  
  const {
    saveStatus, isDirty, triggerAutoSave, manualSave, snapshotContent, flushSave
  } = useFolioAutosave({ docId: doc.id, initialContent: doc.metadata?.content, userId, readOnly, editorRef });

  const {
    inboundLinks, outboundLinks, isFetchingLinks
  } = useFolioBacklinks(doc.id, activeSidebar);

  const {
    activeBlock, setActiveBlock, activeBlockEl, setActiveBlockEl, showBlockSidebar, setShowBlockSidebar,
    blockCounter, pendingOntologyBlockType, insertBlock, editorAPI, formatDate, renderLatex,
    updateBlock, handleEditorClick, handleDrop, handlePaste, handleResourceSelect, handleOntologySelect
  } = useFolioBlockSystem({ editorRef, savedSelRange, triggerAutoSave, setShowResourcePicker, setShowOntologyPicker, onNavigate, canvasAreaRef });

  const {
    slashMenuOpen, setSlashMenuOpen, slashMenuPos, setSlashMenuPos, slashQuery, slashSelectedIdx,
    slashAnchorNode, slashStartOffset, slashInsert, handleSlashSelect, setSlashSelectedIdx, setSlashQuery
  } = useFolioSlashCommand({ insertBlock, savedSelRange });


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

    // ── Slash command support (inline popup) ──
    const sel = window.getSelection();
    if (!sel || !sel.focusNode || sel.rangeCount === 0) {
      if (slashMenuOpen) { setSlashMenuOpen(false); setSlashQuery(''); }
      return;
    }
    const node = sel.focusNode;
    const text = node.textContent || '';
    const offset = sel.focusOffset;

    // If slash menu is already open, update the filter query
    if (slashMenuOpen && slashAnchorNode.current === node) {
      const query = text.substring(slashStartOffset.current, offset);
      if (!query.startsWith('/')) {
        setSlashMenuOpen(false); setSlashQuery(''); return;
      }
      setSlashQuery(query.substring(1));
      setSlashSelectedIdx(0);
      return;
    }

    // Detect new '/' typing
    if (node.nodeType === 3 && offset > 0 && text[offset - 1] === '/') {
      if (offset === 1 || /\s/.test(text[offset - 2] || '')) {
        slashAnchorNode.current = node;
        slashStartOffset.current = offset - 1;
        setSlashQuery('');
        setSlashSelectedIdx(0);
        const range = sel.getRangeAt(0);
        const rect = range.getBoundingClientRect();
        const canvasEl = canvasAreaRef.current;
        if (rect && canvasEl) {
          const canvasRect = canvasEl.getBoundingClientRect();
          setSlashMenuPos({
            x: rect.left - canvasRect.left,
            y: rect.bottom - canvasRect.top + canvasEl.scrollTop + 4,
          });
        }
        setSlashMenuOpen(true);
      }
    }
  }, [triggerAutoSave, slashMenuOpen]);


  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    // ── Slash menu keyboard navigation ──
    if (slashMenuOpen) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setSlashSelectedIdx(p => p + 1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSlashSelectedIdx(p => Math.max(0, p - 1)); return; }
      if (e.key === 'Enter') { e.preventDefault(); (window as any).__slashMenuSelect?.(); return; }
      if (e.key === 'Escape') { e.preventDefault(); setSlashMenuOpen(false); setSlashQuery(''); return; }
    }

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
  }, [manualSave, triggerAutoSave, slashMenuOpen]);

  const handleBlur = useCallback(() => {
    snapshotContent();
    if (isDirty.current) { flushSave(); }
  }, [flushSave, snapshotContent, isDirty]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
  }, []);


  // ════════════════════════════════════════════════════════════
  // FORMAT TRACKING
  // ════════════════════════════════════════════════════════════


  // ════════════════════════════════════════════════════════════
  // BLOCK SYSTEM — insertion, selection, update
  // ════════════════════════════════════════════════════════════

  /** Format a date according to CurrentDate block settings */

  /** Render a LaTeX expression to HTML using KaTeX (loaded from CDN) */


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
    buildChecklistDOM(wrapper, settings, editorAPI);
    const blockId = wrapper.getAttribute('data-block-id') || '';
    setActiveBlock(prev => prev?.id === blockId ? { ...prev, settings: { ...settings } } : prev);
    triggerAutoSave();
  }, [buildChecklistDOM, triggerAutoSave]);

  // ════════════════════════════════════════════════════════════
  // CALLOUT — DOM builder
  // ════════════════════════════════════════════════════════════

  /** Build or rebuild the callout DOM inside a wrapper element */
  

  

  

  

  

  

  /** Insert a block element into the editor at the current caret */

  
  // ── Slash menu: remove typed text and insert block ──


  /** Handle ontology selection — insert object property or media block */

  /** Insert a resource link after user selects from ResourcePicker */

  /** Update an existing block in the editor when sidebar settings change */

  /** Handle clicks inside the editor — detect block clicks */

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

      <FolioHeader
        doc={doc}
        onBack={onBack}
        onNew={onNew}
        onRename={onRename}
        checkRenameAvailable={checkRenameAvailable}
        onMove={onMove}
        trashed={trashed}
        onTrash={onTrash}
        onRestore={onRestore}
        onNavigate={onNavigate}
        onOpenInFiles={onOpenInFiles}
        starred={starred}
        setStarred={setStarred}
        readOnly={readOnly}
        saveStatus={saveStatus}
        editMode={editMode}
        setShowShareModal={setShowShareModal}
        onExport={(f) => setExportFormat(f)}
      />

      {/* TOOLBAR */}
      {!readOnly && (
        <div className={styles.toolbar}>
          <button className={styles.toolBtn} onClick={() => exec('undo')} title="Undo">{I.undo}</button>
          <button className={styles.toolBtn} onClick={() => exec('redo')} title="Redo">{I.redo}</button>
          <div className={styles.toolDivider} />
        <button className={styles.toolWidgetBtn} title="Insert widget" onClick={() => {
          // Save cursor position before picker steals focus
          const sel = window.getSelection();
          if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
            savedSelRange.current = sel.getRangeAt(0).cloneRange();
          }
          setShowBlockPicker(true);
        }}>{I.widget} Widget</button>
        <div className={styles.toolDivider} />

        <div style={{ position: 'relative' }}>
          <button className={styles.toolSelect} onClick={() => setShowBlockMenu(p => !p)}>
            <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M2 3h10M2 7h6M2 11h8" /></svg>
            {blockLabel} {I.chev}
          </button>
          {showBlockMenu && (
            <div style={{ position: 'absolute', top: '100%', left: 0, marginTop: 4, width: 180, background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border-strong)', borderRadius: 6, boxShadow: '0 6px 24px var(--ws-shadow-heavy)', zIndex: 20, padding: '4px 0' }}>
              {BLOCKS.map(bt => (
                <button key={bt.id} onClick={() => handleBlockType(bt.id)} style={{ display: 'flex', alignItems: 'center', width: '100%', padding: '7px 14px', border: 'none', background: blockType === bt.id ? 'rgba(45,114,210,0.08)' : 'none', color: blockType === bt.id ? '#2d72d2' : 'var(--ws-text)', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}>
                  {bt.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className={styles.toolDivider} />

        <div className={styles.toolFontSize}>
          <input className={styles.toolFontSizeInput} value={fontSize} onChange={e => { const v = parseInt(e.target.value) || 15; setFontSize(v); if (editorRef.current) editorRef.current.style.fontSize = `${v}px`; }} />
          <div className={styles.toolFontSizeSpinners}>
            <button className={styles.toolFontSizeSpin} onClick={() => changeFontSize(1)}><svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 5l2-2 2 2" /></svg></button>
            <button className={styles.toolFontSizeSpin} onClick={() => changeFontSize(-1)}><svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3l2 2 2-2" /></svg></button>
          </div>
        </div>
        <div className={styles.toolDivider} />

        <button className={`${styles.toolBtn} ${isBold ? styles.toolBtnActive : ''}`} onClick={() => exec('bold')} title="Bold">{I.bold}</button>
        <button className={`${styles.toolBtn} ${isItalic ? styles.toolBtnActive : ''}`} onClick={() => exec('italic')} title="Italic">{I.italic}</button>
        <button className={`${styles.toolBtn} ${isUnderline ? styles.toolBtnActive : ''}`} onClick={() => exec('underline')} title="Underline">{I.underline}</button>
        <button className={styles.toolBtn} onClick={() => {
          const sel = window.getSelection();
          if (sel && sel.toString().trim()) {
            const html = `<code style="background:var(--ws-bg-elevated);padding:2px 4px;border-radius:4px;font-family:monospace;border:1px solid var(--ws-border);color:var(--ws-text);">${sel.toString()}</code>`;
            exec('insertHTML', html);
          } else {
            exec('insertHTML', `<code style="background:var(--ws-bg-elevated);padding:2px 4px;border-radius:4px;font-family:monospace;border:1px solid var(--ws-border);color:var(--ws-text);">code</code>`);
          }
        }} title="Code">{I.code}</button>
        <button className={`${styles.toolBtn} ${isStrike ? styles.toolBtnActive : ''}`} onClick={() => exec('strikeThrough')} title="Strikethrough">{I.strike}</button>
        <div className={styles.toolMenuContainer} title="Text color">
          <button className={styles.toolBtn}>{I.textColor}</button>
          <input type="color" className={styles.toolColorInput} onChange={e => exec('foreColor', e.target.value)} title="Text color" />
        </div>
        <div className={styles.toolMenuContainer} title="Highlight color">
          <button className={styles.toolBtn}>{I.highlight}</button>
          <input type="color" className={styles.toolColorInput} onChange={e => { exec('hiliteColor', e.target.value); exec('backColor', e.target.value); }} title="Highlight color" />
        </div>
        <button className={styles.toolBtn} onClick={() => { const url = prompt('URL:'); if (url) exec('createLink', url); }} title="Link">{I.link}</button>
        <div className={styles.toolMenuContainer}>
          <button className={styles.toolBtn} title="More formatting" onClick={() => setShowMoreMenu(p => !p)}>{I.more}</button>
          {showMoreMenu && (
            <div className={styles.toolMenuDropdown} style={{ right: 0 }}>
              <button className={styles.toolMenuItem} onClick={() => { exec('superscript'); setShowMoreMenu(false); }}>Superscript (X²)</button>
              <button className={styles.toolMenuItem} onClick={() => { exec('subscript'); setShowMoreMenu(false); }}>Subscript (X₂)</button>
              <button className={styles.toolMenuItem} onClick={() => { exec('removeFormat'); setShowMoreMenu(false); }}>Clear Formatting</button>
            </div>
          )}
        </div>
        <div className={styles.toolDivider} />
        {/* ALIGNMENT BUTTONS */}
        <button className={styles.toolBtn} onClick={() => exec('justifyLeft')} title="Align Left">
          <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3h12M2 6.5h8M2 10h12M2 13.5h6" /></svg>
        </button>
        <button className={styles.toolBtn} onClick={() => exec('justifyCenter')} title="Align Center">
          <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3h12M4 6.5h8M2 10h12M5 13.5h6" /></svg>
        </button>
        <button className={styles.toolBtn} onClick={() => exec('justifyRight')} title="Align Right">
          <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3h12M6 6.5h8M2 10h12M8 13.5h6" /></svg>
        </button>
        <button className={styles.toolBtn} onClick={() => exec('justifyFull')} title="Justify">
          <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3h12M2 6.5h12M2 10h12M2 13.5h12" /></svg>
        </button>
        <div className={styles.toolDivider} />
        <button className={styles.toolBtn} title="Image" onClick={() => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = 'image/png, image/jpeg, image/gif, image/webp';
          input.onchange = (ev) => {
            const file = (ev.target as HTMLInputElement).files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = (re) => {
              const base64 = re.target?.result as string;
              insertBlock('image', { url: base64, layout: 'inline' });
            };
            reader.readAsDataURL(file);
          };
          input.click();
        }}>{I.image}</button>
        <button className={styles.toolBtn} title="Add Comment" onClick={() => {
          const sel = window.getSelection();
          if (sel && sel.toString().trim()) {
            const comment = prompt('Enter your comment:');
            if (comment) {
              const html = `<span class="${styles.commentHl}" title="${comment.replace(/"/g, '&quot;')}">${sel.toString()}</span>`;
              exec('insertHTML', html);
            }
          } else {
            alert('Please select some text first to add a comment.');
          }
        }}>{I.comment}</button>
        <div className={styles.toolbarEnd}>
          <button className={styles.toolBtn} title="Settings">{I.settings}</button>
        </div>
      </div>
      )}

      {/* BODY */}
      <div className={styles.body}>
        <div className={styles.sidebar}>
          <button className={`${styles.sidebarBtn} ${activeSidebar === 'outline' ? styles.sidebarBtnActive : ''}`} onClick={() => setActiveSidebar(p => p === 'outline' ? null : 'outline')} title="Outline">{I.outline}</button>
          <button className={`${styles.sidebarBtn} ${activeSidebar === 'links' ? styles.sidebarBtnActive : ''}`} onClick={() => setActiveSidebar(p => p === 'links' ? null : 'links')} title="Links">{I.docLinks}</button>
          <button className={`${styles.sidebarBtn} ${activeSidebar === 'history' ? styles.sidebarBtnActive : ''}`} onClick={() => setActiveSidebar(p => p === 'history' ? null : 'history')} title="History">{I.history}</button>
          <button className={`${styles.sidebarBtn} ${activeSidebar === 'info' ? styles.sidebarBtnActive : ''}`} onClick={() => setActiveSidebar(p => p === 'info' ? null : 'info')} title="Info">{I.docInfo}</button>
        </div>

        {activeSidebar === 'links' && (
          <div className={styles.sidebarPanel}>
            <div className={styles.sidebarPanelHeader}>
              References
            </div>
            {isFetchingLinks ? (
              <div style={{ padding: 20, textAlign: 'center', color: 'var(--ws-text-muted)' }}>Loading...</div>
            ) : (
              <div className={styles.sidebarPanelContent}>
                
                {/* Outbound Links */}
                <div>
                  <div className={styles.sidebarPanelSectionTitle}>
                    Links from this page ({outboundLinks.length})
                  </div>
                  {outboundLinks.length === 0 ? (
                    <div className={styles.sidebarPanelEmpty}>No references found.</div>
                  ) : (
                    <div className={styles.sidebarPanelList}>
                      {outboundLinks.map((link, i) => (
                        <div key={i} className={styles.sidebarPanelListItem}
                          onClick={() => {
                            if (onNavigate) {
                              onNavigate({
                                type: link.resource_type,
                                projectId: doc.project_id || '',
                                itemId: link.resource_id,
                                name: link.resource_name
                              });
                            }
                          }}>
                          <div className={styles.sidebarPanelListItemTitle}>
                            {link.resource_name}
                          </div>
                          <div className={styles.sidebarPanelListItemSubtitle}>{link.resource_type}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Inbound Links */}
                <div>
                  <div className={styles.sidebarPanelSectionTitle}>
                    Linked to this page ({inboundLinks.length})
                  </div>
                  {inboundLinks.length === 0 ? (
                    <div className={styles.sidebarPanelEmpty}>No pages link here.</div>
                  ) : (
                    <div className={styles.sidebarPanelList}>
                      {inboundLinks.map((link, i) => (
                        <div key={i} className={styles.sidebarPanelListItem}
                          onClick={() => {
                            if (onNavigate) {
                              onNavigate({
                                type: 'page',
                                projectId: link.projectId,
                                itemId: link.pageId,
                                name: link.pageName
                              });
                            }
                          }}>
                          <div className={styles.sidebarPanelListItemTitle}>
                            {link.pageName}
                          </div>
                          <div className={styles.sidebarPanelListItemSubtitle}>Updated {new Date(link.updatedAt).toLocaleDateString()}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

              </div>
            )}
          </div>
        )}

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
              contentEditable={readOnly ? false : editMode === 'editing'}
              suppressContentEditableWarning
              onInput={handleInput}
              onPaste={handlePaste}
              onKeyDown={handleKeyDown}
              onBlur={handleBlur}
              onClick={handleEditorClick}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
              data-placeholder={readOnly ? "" : "Start typing, or press / to insert a widget…"}
              spellCheck
            />
          

            {/* ── Slash Command Menu ── */}
            {slashMenuOpen && !readOnly && (
              <SlashMenu
                query={slashQuery}
                selectedIdx={slashSelectedIdx}
                position={slashMenuPos}
                onSelect={handleSlashSelect}
                onHover={setSlashSelectedIdx}
              />
            )}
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

      {/* Share Modal */}
      {showShareModal && (
        <ShareModal
          pageId={doc.id}
          canManage={!readOnly}
          onClose={() => setShowShareModal(false)}
        />
      )}

      {/* Notepad Export — PDF / DOCX progress dialog */}
      {exportFormat && (
        <NotepadExportModal
          fileId={doc.id}
          name={doc.name}
          format={exportFormat}
          getEditor={getEditorEl}
          onClose={() => setExportFormat(null)}
        />
      )}
    </div>
  );
}

export default function FolioEditor(props: FolioEditorProps) {
  return (
    <FolioErrorBoundary>
      <FolioEditorInner {...props} />
    </FolioErrorBoundary>
  );
}
