// lib/pages/export/parseFolio.ts
//
// Parse the folio's saved/live HTML (single contentEditable innerHTML) into
// the format-neutral ExportBlock IR. Runs server-side (jsdom). Folio blocks
// are <div data-block-type data-block-settings>; container blocks keep their
// clean inner HTML in data-*-content attributes; tables are real <table>s;
// visual blocks (math/mermaid/chart) become {type:'capture'} resolved from
// client PNG captures at render time.

import { JSDOM } from 'jsdom';
import type { Align, ExportBlock, ExportList, ListItem, Run, TableCell } from './types';

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

// Callout / quote accent colours keyed by theme (mirrors the editor builders).
const CALLOUT_ACCENT: Record<string, string> = {
  info: '#2d72d2', success: '#23ab5a', warning: '#c87300',
  danger: '#dc3232', purple: '#8250dc', neutral: '#6b7280',
};
const QUOTE_ACCENT: Record<string, string> = {
  blue: '#2d72d2', green: '#23ab5a', orange: '#c87300', gray: '#777',
};

function parseSettings(el: Element): any {
  try { return JSON.parse(el.getAttribute('data-block-settings') || '{}'); } catch { return {}; }
}

function alignOf(el: Element): Align | undefined {
  const a = (el as any).style?.textAlign as string | undefined;
  if (a === 'center' || a === 'right' || a === 'justify') return a;
  return undefined;
}

function cleanText(s: string): string {
  return s.replace(/ /g, ' ').replace(/​/g, '');
}

// ── Inline parsing ──────────────────────────────────────────────────────
function inlineNode(node: ChildNode, marks: Run, out: Run[]): void {
  if (node.nodeType === TEXT_NODE) {
    const text = cleanText(node.textContent || '');
    if (text) out.push({ ...marks, text });
    return;
  }
  if (node.nodeType !== ELEMENT_NODE) return;
  const el = node as Element;
  const tag = el.tagName;

  if (tag === 'BR') { out.push({ ...marks, text: '\n' }); return; }
  // Images embedded inline are surfaced separately — skip in run context.
  if (tag === 'IMG') return;

  const next: Run = { ...marks };
  if (tag === 'B' || tag === 'STRONG') next.bold = true;
  if (tag === 'I' || tag === 'EM') next.italic = true;
  if (tag === 'U' || tag === 'INS') next.underline = true;
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') next.strike = true;
  if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP') next.code = true;
  if (tag === 'A') {
    const href = el.getAttribute('href');
    if (href) next.link = href;
  }
  const style = (el as any).style as CSSStyleDeclaration | undefined;
  const color = style?.color;
  if (color) next.color = color;
  if (tag === 'FONT') {
    const c = el.getAttribute('color');
    if (c) next.color = c;
  }
  const bg = style?.backgroundColor;
  if (bg && bg !== 'transparent' && !/rgba\(0,\s*0,\s*0,\s*0\)/.test(bg)) {
    next.highlight = true;
    next.highlightColor = bg;
  }

  for (const child of Array.from(el.childNodes)) inlineNode(child, next, out);
}

function runsOf(parent: Element): Run[] {
  const out: Run[] = [];
  for (const child of Array.from(parent.childNodes)) inlineNode(child, {} as Run, out);
  return mergeRuns(out);
}

/** Collapse adjacent runs with identical marks; drop empties. */
function mergeRuns(runs: Run[]): Run[] {
  const merged: Run[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && sameMarks(prev, r)) prev.text += r.text;
    else merged.push({ ...r });
  }
  return merged;
}
function sameMarks(a: Run, b: Run): boolean {
  return !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.underline === !!b.underline
    && !!a.strike === !!b.strike && !!a.code === !!b.code && (a.link || '') === (b.link || '')
    && (a.color || '') === (b.color || '') && !!a.highlight === !!b.highlight
    && (a.highlightColor || '') === (b.highlightColor || '');
}

// ── List parsing (nested) ───────────────────────────────────────────────
function parseList(el: Element): ExportList {
  const ordered = el.tagName === 'OL';
  const items: ListItem[] = [];
  for (const li of Array.from(el.children)) {
    if (li.tagName !== 'LI') continue;
    const runs: Run[] = [];
    let children: ExportList | undefined;
    for (const node of Array.from(li.childNodes)) {
      if (node.nodeType === ELEMENT_NODE && ((node as Element).tagName === 'UL' || (node as Element).tagName === 'OL')) {
        children = parseList(node as Element);
      } else {
        inlineNode(node, {} as Run, runs);
      }
    }
    items.push({ runs: mergeRuns(runs), children });
  }
  return { ordered, items };
}

// ── Block-level helpers ─────────────────────────────────────────────────
const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE', 'PRE', 'UL', 'OL', 'TABLE', 'HR']);

function hasBlockChildren(el: Element): boolean {
  for (const c of Array.from(el.children)) {
    if (c.getAttribute('data-block-type') || BLOCK_TAGS.has(c.tagName)) return true;
  }
  return false;
}

/** Parse an HTML fragment string (container block inner content) into blocks. */
function parseFragment(html: string): ExportBlock[] {
  const dom = new JSDOM(`<body>${html}</body>`);
  return parseChildren(dom.window.document.body);
}

function parseChildren(parent: Element): ExportBlock[] {
  const blocks: ExportBlock[] = [];
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === TEXT_NODE) {
      const t = cleanText(node.textContent || '').trim();
      if (t) blocks.push({ type: 'paragraph', runs: [{ text: t }] });
      continue;
    }
    if (node.nodeType !== ELEMENT_NODE) continue;
    const el = node as Element;
    const bt = el.getAttribute('data-block-type');
    if (bt) { blocks.push(...parseCustomBlock(el, bt)); continue; }
    blocks.push(...parseStandardElement(el));
  }
  return blocks;
}

function parseStandardElement(el: Element): ExportBlock[] {
  const tag = el.tagName;
  switch (tag) {
    case 'H1': return [{ type: 'heading', level: 1, runs: runsOf(el), align: alignOf(el) }];
    case 'H2': return [{ type: 'heading', level: 2, runs: runsOf(el), align: alignOf(el) }];
    case 'H3':
    case 'H4': return [{ type: 'heading', level: 3, runs: runsOf(el), align: alignOf(el) }];
    case 'BLOCKQUOTE': return [{ type: 'quote', blocks: contentBlocks(el), accent: QUOTE_ACCENT.gray }];
    case 'PRE': return [{ type: 'code', code: cleanText(el.textContent || '') }];
    case 'UL':
    case 'OL': return [{ type: 'list', list: parseList(el) }];
    case 'HR': return [{ type: 'divider' }];
    case 'IMG': return [imageFromImg(el)];
    case 'TABLE': return [parseTable(el)];
    case 'P': {
      const runs = runsOf(el);
      return runs.length ? [{ type: 'paragraph', runs, align: alignOf(el) }] : [{ type: 'spacer' }];
    }
    case 'DIV': {
      if (hasBlockChildren(el)) return parseChildren(el);
      const runs = runsOf(el);
      return runs.length ? [{ type: 'paragraph', runs, align: alignOf(el) }] : [];
    }
    default: {
      const runs = runsOf(el);
      return runs.length ? [{ type: 'paragraph', runs }] : [];
    }
  }
}

/** Blocks from an element that may mix inline + block children (blockquote, cells). */
function contentBlocks(el: Element): ExportBlock[] {
  if (hasBlockChildren(el)) return parseChildren(el);
  const runs = runsOf(el);
  return runs.length ? [{ type: 'paragraph', runs }] : [];
}

function imageFromImg(el: Element): ExportBlock {
  const w = el.getAttribute('width');
  return {
    type: 'image',
    src: el.getAttribute('src') || '',
    alt: el.getAttribute('alt') || undefined,
    width: w ? parseInt(w, 10) || undefined : undefined,
  };
}

function parseTable(table: Element): ExportBlock {
  const rows: TableCell[][] = [];
  const trs = table.querySelectorAll('tr');
  trs.forEach((tr) => {
    const cells: TableCell[] = [];
    Array.from(tr.children).forEach((cell) => {
      if (cell.tagName !== 'TD' && cell.tagName !== 'TH') return;
      cells.push({ blocks: contentBlocks(cell), header: cell.tagName === 'TH' });
    });
    if (cells.length) rows.push(cells);
  });
  return { type: 'table', rows };
}

// ── Custom (data-block-type) blocks ─────────────────────────────────────
function parseCustomBlock(el: Element, type: string): ExportBlock[] {
  const s = parseSettings(el);
  const id = el.getAttribute('data-block-id') || '';

  switch (type) {
    case 'callout': {
      const inner = el.getAttribute('data-callout-content') || '';
      return [{
        type: 'callout',
        emoji: s.icon,
        title: s.title || undefined,
        accent: CALLOUT_ACCENT[s.style || 'info'] || CALLOUT_ACCENT.info,
        blocks: inner ? parseFragment(inner) : [],
      }];
    }
    case 'quote': {
      const inner = el.getAttribute('data-quote-content') || '';
      return [{
        type: 'quote',
        accent: QUOTE_ACCENT[s.color || 'blue'] || QUOTE_ACCENT.blue,
        blocks: inner ? parseFragment(inner) : [],
      }];
    }
    case 'toggle': {
      const inner = el.getAttribute('data-toggle-content') || '';
      return [{ type: 'toggle', heading: s.heading || '', blocks: inner ? parseFragment(inner) : [] }];
    }
    case 'code-block': {
      const code = el.getAttribute('data-code-content') || s.code || '';
      return [{ type: 'code', language: s.language, code: cleanText(code) }];
    }
    case 'math-equation':
    case 'latex':
      return [{ type: 'capture', key: id, kind: 'math', fallback: s.expression || cleanText(el.textContent || '') }];
    case 'mermaid':
      return [{ type: 'capture', key: id, kind: 'mermaid', fallback: el.getAttribute('data-mermaid-code') || s.code || '' }];
    case 'chart':
      return [{ type: 'capture', key: id, kind: 'chart', fallback: s.title || 'Chart' }];
    case 'table': {
      const inner = el.querySelector('table');
      return inner ? [parseTable(inner)] : [];
    }
    case 'checklist': {
      const items = (s.items || []).map((it: any) => ({ checked: !!it.checked, text: cleanText(it.text || '') }));
      return [{ type: 'checklist', items }];
    }
    case 'page-break':
      return [{ type: 'divider' }];
    case 'image': {
      if (!s.url) return [];
      const layout = s.layout || 'inline';
      const align: Align | undefined = layout === 'center' || layout === 'full-width' ? 'center'
        : layout === 'wrap-right' ? 'right' : undefined;
      return [{
        type: 'image', src: s.url, alt: s.altText || undefined, caption: s.caption || undefined,
        width: typeof s.width === 'number' ? s.width : undefined, align,
      }];
    }
    case 'video':
      return s.url ? [{ type: 'linkCard', url: s.url, title: s.title || 'Video', icon: '🎬' }] : [];
    case 'file': {
      if (!s.url) return [];
      const isData = String(s.url).startsWith('data:');
      return [{
        type: 'linkCard',
        url: isData ? '' : s.url,
        title: s.fileName || 'Attached file',
        description: isData ? 'Embedded file' : undefined,
        icon: '📎',
      }];
    }
    case 'bookmark':
      return s.url ? [{ type: 'linkCard', url: s.url, title: s.title, description: s.description, icon: '🔖' }] : [];
    case 'columns': {
      // The columns block holds a flex row of contenteditable column divs.
      const cols: ExportBlock[][] = [];
      el.querySelectorAll('[contenteditable]').forEach((c) => cols.push(parseChildren(c)));
      return cols.length ? [{ type: 'columns', columns: cols }] : [];
    }
    case 'current-date': {
      const text = cleanText(el.textContent || '').trim();
      return text ? [{ type: 'date', text }] : [];
    }
    case 'resource-link': {
      const a = el.querySelector('a');
      const text = cleanText(el.textContent || '').trim() || 'Linked resource';
      const href = a?.getAttribute('href') || s.url || '';
      return [{ type: 'paragraph', runs: [{ text, link: href || undefined, color: '#2d72d2' }] }];
    }
    case 'object-media':
    case 'object-card':
    case 'object-property':
    case 'object-property-md': {
      const img = el.querySelector('img');
      if (img) return [imageFromImg(img)];
      const text = cleanText(el.textContent || '').replace(/\s+/g, ' ').trim();
      return text ? [{ type: 'paragraph', runs: [{ text }] }] : [];
    }
    default: {
      const text = cleanText(el.textContent || '').replace(/\s+/g, ' ').trim();
      return text ? [{ type: 'paragraph', runs: [{ text }] }] : [];
    }
  }
}

/** Entry point — parse the top-level folio HTML into the export IR. */
export function parseFolioHtml(html: string): ExportBlock[] {
  const dom = new JSDOM(`<body>${html || ''}</body>`);
  const body = dom.window.document.body;
  // Strip editor-only chrome that may have leaked into saved content.
  body.querySelectorAll('script, .resize-handle, .image-floating-toolbar, .emoji-picker-popup').forEach((n) => n.remove());
  return parseChildren(body);
}
