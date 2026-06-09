// lib/pages/export/renderDocx.ts
//
// ExportBlock[] → DOCX Buffer via the `docx` library. Native Word elements:
// real headings, runs with marks/links/colour/highlight, bullet+numbered
// lists, tables, callouts/quotes as bordered shaded cells, monospace code,
// and images (captures + inline images) embedded as ImageRun. Image srcs and
// captures must already be data URLs.

import {
  Document, Packer, Paragraph, TextRun, ExternalHyperlink, ImageRun, Table, TableRow,
  TableCell, WidthType, BorderStyle, AlignmentType, HeadingLevel, ShadingType, LevelFormat,
} from 'docx';
import type { Align, ExportBlock, ExportList, Run } from './types';

type Captures = Record<string, { dataUrl: string; width: number; height: number }>;
type DocChild = Paragraph | Table;

const MAX_IMG_W = 600;

// ── Colour helpers ──────────────────────────────────────────────────────
function toHex(color?: string): string | undefined {
  if (!color) return undefined;
  const c = color.trim();
  if (c.startsWith('#')) return c.slice(1).padStart(6, '0').slice(0, 6).toUpperCase();
  const rgb = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(c);
  if (rgb) return [rgb[1], rgb[2], rgb[3]].map((n) => parseInt(n, 10).toString(16).padStart(2, '0')).join('').toUpperCase();
  const named: Record<string, string> = { black: '000000', white: 'FFFFFF', red: 'DC3232', blue: '2D72D2', green: '23AB5A', gray: '777777', grey: '777777' };
  return named[c.toLowerCase()];
}

function alignment(a?: Align) {
  return a === 'center' ? AlignmentType.CENTER : a === 'right' ? AlignmentType.RIGHT : a === 'justify' ? AlignmentType.JUSTIFIED : undefined;
}

// ── Image helpers ───────────────────────────────────────────────────────
function dataUrlToImage(dataUrl: string): { data: Buffer; type: 'png' | 'jpg' | 'gif' | 'bmp' } | null {
  const m = /^data:image\/(png|jpe?g|gif|bmp);base64,(.+)$/i.exec(dataUrl);
  if (!m) return null;
  const fmt = m[1].toLowerCase();
  const type = fmt === 'jpeg' || fmt === 'jpg' ? 'jpg' : (fmt as 'png' | 'gif' | 'bmp');
  return { data: Buffer.from(m[2], 'base64'), type };
}

/** Read intrinsic px size from a PNG/JPEG buffer; null if unknown. */
function imageSize(buf: Buffer): { w: number; h: number } | null {
  if (buf.length > 24 && buf.toString('ascii', 1, 4) === 'PNG') {
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let o = 2;
    while (o < buf.length) {
      if (buf[o] !== 0xff) { o++; continue; }
      const marker = buf[o + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { h: buf.readUInt16BE(o + 5), w: buf.readUInt16BE(o + 7) };
      }
      o += 2 + buf.readUInt16BE(o + 2);
    }
  }
  return null;
}

function imageRun(dataUrl: string, naturalW?: number, naturalH?: number): ImageRun | null {
  const img = dataUrlToImage(dataUrl);
  if (!img) return null;
  let w = naturalW, h = naturalH;
  if (!w || !h) {
    const sz = imageSize(img.data);
    if (sz) { w = sz.w; h = sz.h; }
  }
  if (!w || !h) { w = 480; h = 300; }
  if (w > MAX_IMG_W) { h = Math.round(h * (MAX_IMG_W / w)); w = MAX_IMG_W; }
  return new ImageRun({ data: img.data, type: img.type as any, transformation: { width: w, height: h } });
}

// ── Inline runs ─────────────────────────────────────────────────────────
function makeRun(r: Run, textOverride?: string, brk?: boolean): TextRun {
  const opts: any = { text: textOverride ?? r.text };
  if (brk) opts.break = 1;
  if (r.bold) opts.bold = true;
  if (r.italic) opts.italics = true;
  if (r.underline) opts.underline = {};
  if (r.strike) opts.strike = true;
  const color = toHex(r.color);
  if (color) opts.color = color;
  if (r.code) { opts.font = 'Courier New'; opts.shading = { type: ShadingType.CLEAR, fill: 'F0F0F3' }; }
  if (r.highlight) { const hc = toHex(r.highlightColor) || 'FFF3A8'; opts.shading = { type: ShadingType.CLEAR, fill: hc }; }
  if (r.link && !color) opts.color = '2D72D2';
  if (r.link) opts.underline = {};
  return new TextRun(opts);
}

/** A run's text may contain '\n' → emit a TextRun with a line break per segment. */
function runToTextRuns(r: Run): TextRun[] {
  const parts = r.text.split('\n');
  return parts.map((p, i) => makeRun(r, p, i > 0));
}

function runsToChildren(runs: Run[]): (TextRun | ExternalHyperlink)[] {
  const out: (TextRun | ExternalHyperlink)[] = [];
  for (const r of runs) {
    const trs = runToTextRuns(r);
    if (r.link && /^https?:\/\//i.test(r.link)) out.push(new ExternalHyperlink({ link: r.link, children: trs }));
    else out.push(...trs);
  }
  return out.length ? out : [new TextRun('')];
}

// ── Block conversion ────────────────────────────────────────────────────
function shadedCell(blocks: ExportBlock[], captures: Captures, accent: string, fill?: string): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      left: { style: BorderStyle.SINGLE, size: 18, color: accent },
      insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    },
    rows: [new TableRow({
      children: [new TableCell({
        shading: fill ? { type: ShadingType.CLEAR, fill } : undefined,
        margins: { top: 120, bottom: 120, left: 160, right: 160 },
        children: ensureParagraphs(blocksToDocx(blocks, captures)),
      })],
    })],
  });
}

function blockToDocx(b: ExportBlock, captures: Captures): DocChild[] {
  switch (b.type) {
    case 'paragraph':
      return [new Paragraph({ children: runsToChildren(b.runs), alignment: alignment(b.align), spacing: { after: 120 } })];
    case 'heading': {
      const level = b.level === 1 ? HeadingLevel.HEADING_1 : b.level === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3;
      return [new Paragraph({ children: runsToChildren(b.runs), heading: level, alignment: alignment(b.align), spacing: { before: 160, after: 80 } })];
    }
    case 'quote':
      return [shadedCell(b.blocks, captures, toHex(b.accent) || '777777', 'FAFAFA'), spacer()];
    case 'callout': {
      const inner: ExportBlock[] = [];
      if (b.title || b.emoji) {
        inner.push({ type: 'paragraph', runs: [{ text: `${b.emoji ? b.emoji + '  ' : ''}${b.title || ''}`.trim(), bold: true, color: b.accent }] });
      }
      inner.push(...b.blocks);
      return [shadedCell(inner, captures, toHex(b.accent) || '2D72D2', tint(b.accent || '2D72D2')), spacer()];
    }
    case 'toggle': {
      const out: DocChild[] = [];
      if (b.heading) out.push(new Paragraph({ children: [new TextRun({ text: b.heading, bold: true })], spacing: { after: 60 } }));
      out.push(...blocksToDocx(b.blocks, captures));
      return out;
    }
    case 'list':
      return listToDocx(b.list, 0);
    case 'checklist':
      return b.items.map((it) => new Paragraph({
        children: [new TextRun({ text: (it.checked ? '☑  ' : '☐  ') }), new TextRun({ text: it.text, strike: it.checked || undefined, color: it.checked ? '888888' : undefined })],
        spacing: { after: 40 },
      }));
    case 'code':
      return [new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: noBorders(),
        rows: [new TableRow({ children: [new TableCell({
          shading: { type: ShadingType.CLEAR, fill: '1A1A2E' },
          margins: { top: 120, bottom: 120, left: 160, right: 160 },
          children: (b.code || ' ').split('\n').map((line) => new Paragraph({
            children: [new TextRun({ text: line || ' ', font: 'Courier New', size: 19, color: 'E2E8F0' })],
          })),
        })] })],
      }), spacer()];
    case 'image': {
      if (!b.src?.startsWith('data:')) return [new Paragraph({ children: [new TextRun({ text: b.alt || '[image]', italics: true, color: '888888' })] })];
      const run = imageRun(b.src, b.width);
      if (!run) return [];
      const out: DocChild[] = [new Paragraph({ children: [run], alignment: alignment(b.align) || AlignmentType.CENTER, spacing: { before: 80, after: 40 } })];
      if (b.caption) out.push(new Paragraph({ children: [new TextRun({ text: b.caption, italics: true, color: '666666', size: 18 })], alignment: AlignmentType.CENTER, spacing: { after: 120 } }));
      return out;
    }
    case 'table':
      return [new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: b.rows.map((row) => new TableRow({
          children: row.map((cell) => new TableCell({
            shading: cell.header ? { type: ShadingType.CLEAR, fill: 'F2F2F5' } : undefined,
            margins: { top: 60, bottom: 60, left: 100, right: 100 },
            children: ensureParagraphs(blocksToDocx(cell.blocks, captures)),
          })),
        })),
      }), spacer()];
    case 'divider':
      return [new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'E0E0E6', space: 1 } }, spacing: { before: 120, after: 120 } })];
    case 'date':
      return [new Paragraph({ children: [new TextRun({ text: b.text, color: '555555' })], spacing: { after: 120 } })];
    case 'linkCard': {
      const children: Paragraph[] = [new Paragraph({ children: [new TextRun({ text: `${b.icon ? b.icon + '  ' : ''}${b.title || b.url}`, bold: true })] })];
      if (b.description) children.push(new Paragraph({ children: [new TextRun({ text: b.description, color: '666666', size: 20 })] }));
      if (b.url) children.push(new Paragraph({ children: [new ExternalHyperlink({ link: b.url, children: [new TextRun({ text: b.url, color: '2D72D2', underline: {}, size: 18 })] })] }));
      return [new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [new TableRow({ children: [new TableCell({ shading: { type: ShadingType.CLEAR, fill: 'FAFAFA' }, margins: { top: 120, bottom: 120, left: 160, right: 160 }, children })] })],
      }), spacer()];
    }
    case 'columns':
      return [new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: noBorders(),
        rows: [new TableRow({
          children: b.columns.map((col) => new TableCell({ margins: { left: 80, right: 80, top: 40, bottom: 40 }, children: ensureParagraphs(blocksToDocx(col, captures)) })),
        })],
      }), spacer()];
    case 'capture': {
      const cap = captures[b.key];
      if (cap?.dataUrl) {
        const run = imageRun(cap.dataUrl, cap.width, cap.height);
        if (run) return [new Paragraph({ children: [run], alignment: AlignmentType.CENTER, spacing: { before: 120, after: 120 } })];
      }
      const label = b.kind === 'math' ? 'Equation' : b.kind === 'mermaid' ? 'Diagram' : 'Chart';
      return [new Paragraph({ children: [new TextRun({ text: b.fallback || label, font: 'Courier New', color: '555555', size: 18 })], alignment: AlignmentType.CENTER, spacing: { after: 120 } })];
    }
    case 'spacer':
      return [spacer()];
    default:
      return [];
  }
}

function listToDocx(list: ExportList, level: number): DocChild[] {
  const out: DocChild[] = [];
  for (const it of list.items) {
    const base: any = { children: runsToChildren(it.runs), spacing: { after: 40 } };
    if (list.ordered) base.numbering = { reference: 'ol', level };
    else base.bullet = { level };
    out.push(new Paragraph(base));
    if (it.children) out.push(...listToDocx(it.children, level + 1));
  }
  return out;
}

function blocksToDocx(blocks: ExportBlock[], captures: Captures): DocChild[] {
  const out: DocChild[] = [];
  for (const b of blocks) out.push(...blockToDocx(b, captures));
  return out;
}

function ensureParagraphs(children: DocChild[]): DocChild[] {
  return children.length ? children : [new Paragraph({ children: [new TextRun('')] })];
}
function spacer(): Paragraph { return new Paragraph({ children: [new TextRun('')], spacing: { after: 40 } }); }
function noBorders() {
  const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  return { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none };
}
function tint(hex: string): string {
  const h = toHex(hex) || '2D72D2';
  const mix = (c: number) => Math.round(c + (255 - c) * 0.9);
  const r = mix(parseInt(h.slice(0, 2), 16)), g = mix(parseInt(h.slice(2, 4), 16)), b = mix(parseInt(h.slice(4, 6), 16));
  return [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export async function renderDocx(title: string, blocks: ExportBlock[], captures: Captures): Promise<Buffer> {
  const body: DocChild[] = [
    new Paragraph({ children: [new TextRun({ text: title || 'Untitled', bold: true, size: 52 })], spacing: { after: 240 } }),
    ...blocksToDocx(blocks, captures),
  ];
  const doc = new Document({
    numbering: {
      config: [{
        reference: 'ol',
        levels: [0, 1, 2, 3].map((lvl) => ({
          level: lvl,
          format: LevelFormat.DECIMAL,
          text: `%${lvl + 1}.`,
          alignment: AlignmentType.START,
          style: { paragraph: { indent: { left: 360 * (lvl + 1), hanging: 260 } } },
        })),
      }],
    },
    styles: { default: { document: { run: { font: 'Calibri', size: 22, color: '1C1C1F' } } } },
    sections: [{ children: body as any }],
  });
  return Packer.toBuffer(doc);
}
