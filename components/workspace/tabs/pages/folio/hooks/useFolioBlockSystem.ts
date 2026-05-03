import { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import { BlockEditorAPI } from '../blocks/types';
import { buildImageDOM, upgradeRawImageToBlock } from '../blocks/ImageBlock';
import { buildVideoDOM } from '../blocks/VideoBlock';
import { buildToggleDOM } from '../blocks/ToggleBlock';
import { buildCalloutDOM } from '../blocks/CalloutBlock';
import { buildMermaidDOM } from '../blocks/MermaidBlock';
import { buildFileDOM, buildBookmarkDOM, buildChartDOM, buildChecklistDOM, buildQuoteDOM, buildCodeBlockDOM, buildMathEquationDOM, buildColumnsDOM } from '../blocks/BasicBlocks';
import { buildQueryResultDOM } from '../blocks/QueryResultBlock';
import { buildWorkflowStatusDOM } from '../blocks/WorkflowStatusBlock';
import { BlockData, CurrentDateSettings, TableSettings } from '../sidebar';
import { QuoteSettings } from '../sidebar/QuoteConfig';
import { ToggleSettings } from '../sidebar/ToggleConfig';
import { CodeBlockSettings } from '../sidebar/CodeBlockConfig';
import { MathEquationSettings } from '../sidebar/MathEquationConfig';
import { LaTeXSettings } from '../sidebar/LaTeXConfig';

import { renderToStaticMarkup } from 'react-dom/server';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import type { ResourceItem, OntologySelection } from '../blocks';



/** Convert an icon name to an inline SVG HTML string (for DOM manipulation contexts) */
function iconSvg(name: string, size: number, color: string): string {
  try { return renderToStaticMarkup(renderIconByName(name, size, color) as React.ReactElement); }
  catch { return ''; }
}

export function useFolioBlockSystem({
  editorRef,
  savedSelRange,
  triggerAutoSave,
  setShowResourcePicker,
  setShowOntologyPicker,
  onNavigate,
  canvasAreaRef
}: {
  editorRef: React.RefObject<HTMLDivElement | null>;
  savedSelRange: React.MutableRefObject<Range | null>;
  triggerAutoSave: () => void;
  setShowResourcePicker: (show: boolean) => void;
  setShowOntologyPicker: (show: boolean) => void;
  onNavigate?: (navTarget: any) => void;
  canvasAreaRef: React.RefObject<HTMLDivElement | null>;
}) {
  const [activeBlock, setActiveBlock] = useState<BlockData | null>(null);
  const [activeBlockEl, setActiveBlockEl] = useState<HTMLElement | null>(null);
  const [showBlockSidebar, setShowBlockSidebar] = useState(false);
  const blockCounter = useRef(0);
  const pendingOntologyBlockType = useRef<string>('object-property');
  // BLOCK SYSTEM â€” insertion, selection, update
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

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
        // First try strict â€” if it fails, we show our error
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

  const editorAPI: BlockEditorAPI = useMemo(() => ({
    setActiveBlock,
    setActiveBlockEl,
    setShowBlockSidebar,
    triggerAutoSave,
    renderLatex
  }), [setActiveBlock, setActiveBlockEl, setShowBlockSidebar, triggerAutoSave, renderLatex]);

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

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // CHECKLIST â€” DOM builder + interactive event wiring
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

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
      // Only persist â€” do NOT rebuild DOM (would destroy this input's focus)
      saveChecklistSettings(wrapper, settings);
    });

    textInput.addEventListener('keydown', (e) => {
      // Enter â†’ add new item after this one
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
      // Backspace on empty â†’ remove this item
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

  /** Save checklist settings without rebuilding DOM â€” for text input (preserves focus) */
  const saveChecklistSettings = useCallback((wrapper: HTMLElement, settings: any) => {
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    const blockId = wrapper.getAttribute('data-block-id') || '';
    setActiveBlock(prev => prev?.id === blockId ? { ...prev, settings: { ...settings } } : prev);
    triggerAutoSave();
  }, [triggerAutoSave]);

  /** Full rebuild â€” persist + reconstruct DOM. Use for structural changes (add/remove/check). */
  const rebuildChecklist = useCallback((wrapper: HTMLElement, settings: any) => {
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    buildChecklistDOM(wrapper, settings, editorAPI);
    const blockId = wrapper.getAttribute('data-block-id') || '';
    setActiveBlock(prev => prev?.id === blockId ? { ...prev, settings: { ...settings } } : prev);
    triggerAutoSave();
  }, [buildChecklistDOM, triggerAutoSave]);

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // CALLOUT â€” DOM builder
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

  /** Build or rebuild the callout DOM inside a wrapper element */
  

  

  

  

  

  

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

      // Inline span â€” same as LaTeX, flows with text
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
        // Insert cursor landing zone â€” a zero-width space so the caret can sit after the block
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

      // Inline span â€” text-height, no block wrapper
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
        // Insert cursor landing zone â€” zero-width space so caret can sit after the block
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
      wrapper.setAttribute('data-block-settings', JSON.stringify(meta || {}));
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

    if (blockType === 'object-property' || blockType === 'object-card' || blockType === 'object-property-md' || blockType === 'object-media') {
      pendingOntologyBlockType.current = blockType;
      setShowOntologyPicker(true);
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
      buildChecklistDOM(wrapper, defaultSettings, editorAPI);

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

    if (['image', 'video', 'file', 'bookmark', 'mermaid', 'chart', 'query-result', 'workflow-status'].includes(blockType)) {
      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', blockType);
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      if (blockType === 'image') buildImageDOM(wrapper, meta || {}, editorAPI);
      else if (blockType === 'video') buildVideoDOM(wrapper, meta || {}, editorAPI);
      else if (blockType === 'file') buildFileDOM(wrapper, meta || {}, editorAPI);
      else if (blockType === 'bookmark') buildBookmarkDOM(wrapper, {}, editorAPI);
      else if (blockType === 'mermaid') buildMermaidDOM(wrapper, {}, editorAPI);
      else if (blockType === 'chart') buildChartDOM(wrapper, {}, editorAPI);
      else if (blockType === 'query-result') buildQueryResultDOM(wrapper, meta || {} as any, editorAPI);
      else if (blockType === 'workflow-status') buildWorkflowStatusDOM(wrapper, meta || {} as any, editorAPI);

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


      setActiveBlock({ id: blockId, type: blockType, settings: meta || {} });
      setActiveBlockEl(wrapper);
      if (blockType !== 'image') setShowBlockSidebar(true);
      triggerAutoSave();
      return;
    }

    if (blockType === 'columns') {
      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'columns');
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      buildColumnsDOM(wrapper, editorAPI);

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
      const defaultSettings = {
        style: 'info' as const,
        icon: 'â„¹ï¸',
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

      buildCalloutDOM(wrapper, defaultSettings, editorAPI);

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

    // â”€â”€ DIVIDER â€” simple horizontal rule â”€â”€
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

      // Divider has no sidebar config â€” deselect
      setActiveBlock(null);
      setActiveBlockEl(null);

      triggerAutoSave();
      return;
    }

    // â”€â”€ QUOTE â€” styled blockquote with editable content â”€â”€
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

      buildQuoteDOM(wrapper, defaultSettings, editorAPI);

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

    // â”€â”€ TOGGLE â€” collapsible section with heading + content â”€â”€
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

      buildToggleDOM(wrapper, defaultSettings, editorAPI);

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

    // â”€â”€ CODE BLOCK â€” syntax-highlighted code editor â”€â”€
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

      buildCodeBlockDOM(wrapper, defaultSettings, editorAPI);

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

    // â”€â”€ MATH EQUATION â€” block-level KaTeX display mode â”€â”€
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

      buildMathEquationDOM(wrapper, defaultSettings, editorAPI);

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

  

  

  /** Migrated updateBlock */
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
      buildImageDOM(el, s, editorAPI);
    }
    if (block.type === 'video') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildVideoDOM(el, s, editorAPI);
    }
    if (block.type === 'file') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildFileDOM(el, s, editorAPI);
    }
    if (block.type === 'bookmark') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildBookmarkDOM(el, s, editorAPI);
    }
    if (block.type === 'mermaid') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildMermaidDOM(el, s, editorAPI);
    }
    if (block.type === 'chart') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildChartDOM(el, s, editorAPI);
    }
    if (block.type === 'query-result') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildQueryResultDOM(el, s, editorAPI);
    }
    if (block.type === 'workflow-status') {
      const s = block.settings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildWorkflowStatusDOM(el, s, editorAPI);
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
      buildChecklistDOM(el, s, editorAPI);
    }

    if (block.type === 'callout') {
      const s = block.settings;
      // Preserve the body content before rebuild
      const bodyEl = el.querySelector('[data-callout-body] [contenteditable]') as HTMLElement;
      if (bodyEl) {
        el.setAttribute('data-callout-content', bodyEl.innerHTML);
      }
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildCalloutDOM(el, s, editorAPI);
    }

    if (block.type === 'quote') {
      const s = block.settings as QuoteSettings;
      // Preserve body content before rebuild
      const bodyEl = el.querySelector('[data-quote-body]') as HTMLElement;
      if (bodyEl) {
        el.setAttribute('data-quote-content', bodyEl.innerHTML);
      }
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildQuoteDOM(el, s, editorAPI);
    }

    if (block.type === 'toggle') {
      const s = block.settings as ToggleSettings;
      // Preserve body content before rebuild
      const bodyEl = el.querySelector('[data-toggle-body] [contenteditable]') as HTMLElement;
      if (bodyEl) {
        el.setAttribute('data-toggle-content', bodyEl.innerHTML);
      }
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildToggleDOM(el, s, editorAPI);
    }

    if (block.type === 'code-block') {
      const s = block.settings as CodeBlockSettings;
      // Preserve current code from textarea before rebuild
      const textarea = el.querySelector('textarea') as HTMLTextAreaElement;
      if (textarea) {
        s.code = textarea.value;
      }
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildCodeBlockDOM(el, s, editorAPI);
    }

    if (block.type === 'math-equation') {
      const s = block.settings as MathEquationSettings;
      el.setAttribute('data-block-settings', JSON.stringify(s));
      buildMathEquationDOM(el, s, editorAPI);
    }

    setActiveBlock(block);
    triggerAutoSave();
  }, [formatDate, renderLatex, triggerAutoSave, buildChecklistDOM, buildCalloutDOM, buildQuoteDOM, buildToggleDOM, buildCodeBlockDOM, buildMathEquationDOM]);

  /** Migrated handleEditorClick */
const handleEditorClick = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const editor = editorRef.current;

    // Capture clicked block BEFORE deselect rebuilds DOM (prevents orphaning)
    const clickedBlockEl = target.closest('[data-block-id]') as HTMLElement | null;

    // Deselect all blocks first
    editor?.querySelectorAll('[data-block-selected="true"]').forEach(el => {
      el.setAttribute('data-block-selected', 'false');
      const bType = el.getAttribute('data-block-type');
      const bSettings = JSON.parse(el.getAttribute('data-block-settings') || '{}');
      if (bType === 'image') buildImageDOM(el as HTMLElement, bSettings, editorAPI);
      else if (bType === 'video') buildVideoDOM(el as HTMLElement, bSettings, editorAPI);
    });


    // Check if clicked on a raw image (pasted from web/HTML)
    const rawImg = target.closest('img');
    const isInsideBlock = target.closest('[data-block-id]');
    if (rawImg && !isInsideBlock) {
      const wrapper = upgradeRawImageToBlock(rawImg, editorAPI);
      if (wrapper) {
        const blockId = wrapper.getAttribute('data-block-id') || '';
        const settings = JSON.parse(wrapper.getAttribute('data-block-settings') || '{}');
        setActiveBlock({ id: blockId, type: 'image', settings });
        setActiveBlockEl(wrapper);
        e.stopPropagation();
        triggerAutoSave();
        return;
      }
    }

    // Check if clicked on a resource link ΓÇö navigate directly
    const resourceLink = target.closest('[data-block-type="resource-link"]') as HTMLElement | null;
    if (resourceLink) {
      const navStr = resourceLink.getAttribute('data-block-nav');
      if (navStr && onNavigate) {
        try {
          const navTarget = JSON.parse(navStr);
          onNavigate(navTarget);
        } catch { }
      }
      return;
    }

    // Use pre-captured clickedBlockEl (target may be orphaned after DOM rebuild)
    const blockEl = clickedBlockEl;
    if (blockEl) {
      const blockId = blockEl.getAttribute('data-block-id') || '';
      const blockType = blockEl.getAttribute('data-block-type') || '';

      // Page break ΓÇö no sidebar, no selection, just ignore
      if (blockType === 'page-break' || blockType === 'divider') return;

      const settingsStr = blockEl.getAttribute('data-block-settings') || '{}';
      let settings: any = {};
      try { settings = JSON.parse(settingsStr); } catch { }

      setActiveBlock({ id: blockId, type: blockType, settings });
      setActiveBlockEl(blockEl);
      if (blockType !== 'image') setShowBlockSidebar(true);

      // Block-level blocks (table, checklist, media) ΓÇö also visually select
      if (blockEl.getAttribute('data-block-inline') !== 'true') {
        e.stopPropagation();
        blockEl.setAttribute('data-block-selected', 'true');
        if (blockType === 'image') buildImageDOM(blockEl, settings, editorAPI);
        else if (blockType === 'video') buildVideoDOM(blockEl, settings, editorAPI);
      }
      return;
    }

    // Clicked on normal content
    setActiveBlock(null);
    setActiveBlockEl(null);

    // ΓöÇΓöÇ Click in empty space: ensure cursor lands at the clicked Y position ΓöÇΓöÇ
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

  /** Migrated handleDrop */
const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();

    // 1. Check for File Drop
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (file.type.indexOf('image') !== -1) {
          const reader = new FileReader();
          reader.onload = (re) => {
            const base64 = re.target?.result as string;
            insertBlock('image', { url: base64, layout: 'inline' });
          };
          reader.readAsDataURL(file);
        }
      }
      return;
    }

    // 2. Check for internal block drag
    const dragData = e.dataTransfer.getData('application/folio-block');
    if (!dragData) return;

    try {
      const { blockId } = JSON.parse(dragData);
      const editor = editorRef.current;
      if (!editor) return;

      const draggedEl = editor.querySelector(`[data-block-id="${blockId}"]`);
      if (!draggedEl) return;

      const children = Array.from(editor.children);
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
    } catch { }
  }, [triggerAutoSave, insertBlock]);

  /** Migrated handlePaste */
const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (items) {
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) {
          const file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            const reader = new FileReader();
            reader.onload = (re) => {
              const base64 = re.target?.result as string;
              insertBlock('image', { url: base64, layout: 'inline' });
            };
            reader.readAsDataURL(file);
            return;
          }
        }
      }
    }
    triggerAutoSave();
  }, [triggerAutoSave, insertBlock]);

  /** Migrated handleResourceSelect */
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
      project: '≡ƒôü', folder: '≡ƒôé', dataset: '≡ƒôè', page: '≡ƒôä',
      graph: '≡ƒöù', notebook: '≡ƒôô',
      dashboard: '≡ƒôê', file: '≡ƒôÄ',
    };
    const isObjectType = resource.type === 'object_type';
    const icon = isObjectType ? iconSvg('cube', 12, '#2d72d2') : (typeIcons[resource.type] || '≡ƒôä');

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

  /** Migrated handleOntologySelect */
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

    // ΓöÇΓöÇ OBJECT PROPERTY ΓÇö inline span ΓöÇΓöÇ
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

    // ΓöÇΓöÇ OBJECT MEDIA ΓÇö block-level embed ΓöÇΓöÇ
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

    if (pending === 'object-card') {
      const blockId = `block-object-card-${Date.now()}-${blockCounter.current}`;
      const settings = {
        objectId: obj.id, objectName: obj.name,
        objectTypeId: ot.id, objectTypeName: ot.name,
        objectTypeIcon: iconName, objectTypeColor: color,
        properties: obj.properties,
        showProperties: true, showDescription: true,
      };

      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'object-card');
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      const card = document.createElement('div');
      card.className = 'blockObjectCard';
      card.style.cssText = `
        border: 1px solid var(--ws-border-strong);
        border-radius: 6px;
        padding: 12px 16px;
        background: var(--ws-bg-elevated);
        display: flex;
        align-items: flex-start;
        gap: 12px;
        cursor: pointer;
        user-select: none;
        margin: 8px 0;
      `;

      const iconWrap = document.createElement('div');
      iconWrap.style.cssText = `
        width: 32px; height: 32px; min-width: 32px;
        border-radius: 50%;
        background: ${color}1A;
        display: flex; align-items: center; justify-content: center;
        color: ${color};
      `;
      iconWrap.innerHTML = iconHtml;
      card.appendChild(iconWrap);

      const content = document.createElement('div');
      content.style.cssText = 'flex: 1; min-width: 0;';
      
      const titleWrap = document.createElement('div');
      titleWrap.style.cssText = 'display: flex; align-items: center; gap: 8px; margin-bottom: 4px;';
      titleWrap.innerHTML = `<span style="font-weight: 600; font-size: 14px; color: var(--ws-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${obj.name}</span><span style="font-size: 11px; padding: 2px 6px; border-radius: 4px; background: var(--ws-bg-subtle); border: 1px solid var(--ws-border); color: var(--ws-text-secondary); white-space: nowrap;">${ot.name}</span>`;
      content.appendChild(titleWrap);

      const propText = document.createElement('div');
      propText.style.cssText = 'font-size: 12px; color: var(--ws-text-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
      propText.innerHTML = `Configure visible properties in the sidebar.`;
      content.appendChild(propText);

      card.appendChild(content);
      wrapper.appendChild(card);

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

      editor.querySelectorAll('[data-block-selected="true"]').forEach(el => el.setAttribute('data-block-selected', 'false'));
      wrapper.setAttribute('data-block-selected', 'true');

      setActiveBlock({ id: blockId, type: 'object-card', settings });
      setActiveBlockEl(wrapper);
      setShowBlockSidebar(true);
      triggerAutoSave();
      return;
    }

    if (pending === 'object-property-md') {
      const blockId = `block-object-property-md-${Date.now()}-${blockCounter.current}`;
      const settings = {
        objectId: obj.id, objectName: obj.name,
        objectTypeId: ot.id, objectTypeName: ot.name,
        objectTypeIcon: iconName, objectTypeColor: color,
        properties: obj.properties,
        markdownProperty: '',
      };

      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'object-property-md');
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      const card = document.createElement('div');
      card.className = 'blockMarkdownCard';
      card.style.cssText = `
        border: 1px solid var(--ws-border-strong);
        border-radius: 6px;
        background: var(--ws-bg-subtle);
        margin: 8px 0;
        overflow: hidden;
      `;

      const header = document.createElement('div');
      header.style.cssText = `
        display: flex; align-items: center; gap: 8px;
        padding: 6px 12px;
        background: var(--ws-bg-elevated);
        border-bottom: 1px solid var(--ws-border);
        font-size: 11px; color: var(--ws-text-secondary);
      `;
      header.innerHTML = `<span style="display:inline-flex;align-items:center">${iconSvg(iconName, 12, color)}</span><span style="font-weight:600;color:var(--ws-text)">${obj.name}</span><span style="color:var(--ws-text-quaternary);margin-left:auto">Markdown Sync</span>`;
      card.appendChild(header);

      const content = document.createElement('div');
      content.style.cssText = 'padding: 16px; font-size: 13px; color: var(--ws-text-tertiary); font-style: italic; background: var(--ws-bg);';
      content.innerHTML = 'Select a markdown property in the sidebar to render its contents here.';
      card.appendChild(content);

      wrapper.appendChild(card);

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

      editor.querySelectorAll('[data-block-selected="true"]').forEach(el => el.setAttribute('data-block-selected', 'false'));
      wrapper.setAttribute('data-block-selected', 'true');

      setActiveBlock({ id: blockId, type: 'object-property-md', settings });
      setActiveBlockEl(wrapper);
      setShowBlockSidebar(true);
      triggerAutoSave();
      return;
    }
  }, [triggerAutoSave]);

  return {
    activeBlock,
    setActiveBlock,
    activeBlockEl,
    setActiveBlockEl,
    showBlockSidebar,
    setShowBlockSidebar,
    blockCounter,
    pendingOntologyBlockType,
    insertBlock,
    editorAPI,
    formatDate,
    renderLatex,
    updateBlock,
    handleEditorClick,
    handleDrop,
    handlePaste,
    handleResourceSelect,
    handleOntologySelect
  };
}
