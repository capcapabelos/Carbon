// lib/pages/export/renderPdf.ts
//
// ExportBlock[] → PDF Buffer via pdfmake. Image srcs and visual-block captures
// must already be resolved to data URLs (the route does remote-image fetching
// before calling here). Text is real selectable text; tables/lists/callouts
// use pdfmake's native layout.

import type { Align, ExportBlock, ExportList, Run } from './types';
import { getPdfPrinter } from './pdfFonts';

const CONTENT_WIDTH = 515; // A4 portrait minus default 40pt margins
const PX_TO_PT = 0.75;

type Captures = Record<string, { dataUrl: string; width: number; height: number }>;

/** pdfkit only decodes PNG and JPEG — anything else would throw at render. */
function isPdfSafeImage(src?: string): boolean {
  return !!src && /^data:image\/(png|jpe?g);base64,/i.test(src);
}

function runToInline(r: Run): any {
  const decoration: string[] = [];
  if (r.underline) decoration.push('underline');
  if (r.strike) decoration.push('lineThrough');
  const node: any = { text: r.text };
  if (r.bold) node.bold = true;
  if (r.italic) node.italics = true;
  if (decoration.length) node.decoration = decoration;
  if (r.code) { node.font = 'Courier'; node.fontSize = 10; node.background = '#f0f0f3'; }
  if (r.color) node.color = r.color;
  if (r.highlight) node.background = r.highlightColor || '#fff3a8';
  if (r.link) { node.link = r.link; node.color = r.color || '#2d72d2'; node.decoration = ['underline']; }
  return node;
}

function runsToText(runs: Run[]): any[] {
  return runs.length ? runs.map(runToInline) : [{ text: '' }];
}

function imgWidth(natural: number | undefined, fallback = CONTENT_WIDTH): number {
  if (!natural) return fallback;
  return Math.min(Math.round(natural * PX_TO_PT), CONTENT_WIDTH);
}

function imageNode(src: string, width: number | undefined, align?: Align): any {
  const node: any = { image: src, width: imgWidth(width), margin: [0, 6, 0, 6] };
  if (align === 'center') node.alignment = 'center';
  else if (align === 'right') node.alignment = 'right';
  return node;
}

function listToPdf(list: ExportList): any {
  const items = list.items.map((it) => {
    const text = runsToText(it.runs);
    if (it.children) {
      const sub = listToPdf(it.children);
      return { stack: [{ text }, sub] };
    }
    return { text };
  });
  return list.ordered ? { ol: items, margin: [0, 2, 0, 2] } : { ul: items, margin: [0, 2, 0, 2] };
}

function captureNode(b: Extract<ExportBlock, { type: 'capture' }>, captures: Captures): any {
  const cap = captures[b.key];
  if (cap?.dataUrl && isPdfSafeImage(cap.dataUrl)) {
    return { image: cap.dataUrl, width: imgWidth(cap.width, b.kind === 'math' ? 240 : 460), alignment: 'center', margin: [0, 8, 0, 8] };
  }
  // No client capture available — show a labelled fallback so nothing is lost.
  const label = b.kind === 'math' ? 'Equation' : b.kind === 'mermaid' ? 'Diagram' : 'Chart';
  return {
    table: { widths: ['*'], body: [[{ text: b.fallback || label, font: 'Courier', fontSize: 9, color: '#555', margin: [8, 6, 8, 6] }]] },
    layout: { fillColor: () => '#f6f6f8', hLineColor: () => '#e0e0e6', vLineColor: () => '#e0e0e6', hLineWidth: () => 0.5, vLineWidth: () => 0.5 },
    margin: [0, 6, 0, 6],
  };
}

function blockToPdf(b: ExportBlock, captures: Captures): any | any[] {
  switch (b.type) {
    case 'paragraph':
      return { text: runsToText(b.runs), alignment: b.align, margin: [0, 0, 0, 6], lineHeight: 1.25 };
    case 'heading': {
      const sizes = { 1: 22, 2: 17, 3: 14 } as const;
      return { text: runsToText(b.runs), fontSize: sizes[b.level], bold: true, alignment: b.align, margin: [0, b.level === 1 ? 6 : 10, 0, 6] };
    }
    case 'quote':
      return {
        table: { widths: ['*'], body: [[{ stack: blocksToPdf(b.blocks, captures), margin: [12, 8, 10, 8] }]] },
        layout: {
          fillColor: () => '#fafafa',
          hLineWidth: () => 0, vLineWidth: (i: number) => (i === 0 ? 3 : 0),
          vLineColor: () => b.accent || '#777',
        },
        margin: [0, 6, 0, 6],
      };
    case 'callout': {
      const head: any[] = [];
      if (b.emoji) head.push({ text: b.emoji + '  ', fontSize: 13 });
      if (b.title) head.push({ text: b.title, bold: true, color: b.accent });
      const inner: any[] = [];
      if (head.length) inner.push({ text: head, margin: [0, 0, 0, 4] });
      inner.push(...blocksToPdf(b.blocks, captures));
      return {
        table: { widths: ['*'], body: [[{ stack: inner, margin: [12, 10, 12, 10] }]] },
        layout: {
          fillColor: () => tint(b.accent || '#2d72d2'),
          hLineWidth: () => 0, vLineWidth: (i: number) => (i === 0 ? 3 : 0),
          vLineColor: () => b.accent || '#2d72d2',
        },
        margin: [0, 8, 0, 8],
      };
    }
    case 'toggle': {
      const inner: any[] = [];
      if (b.heading) inner.push({ text: b.heading, bold: true, margin: [0, 0, 0, 4] });
      inner.push(...blocksToPdf(b.blocks, captures));
      return { stack: inner, margin: [0, 6, 0, 6] };
    }
    case 'list':
      return listToPdf(b.list);
    case 'checklist':
      return {
        stack: b.items.map((it) => ({
          text: [{ text: (it.checked ? '☑' : '☐') + '  ' }, { text: it.text, decoration: it.checked ? ['lineThrough'] : undefined, color: it.checked ? '#888' : undefined }],
          margin: [0, 1, 0, 1],
        })),
        margin: [0, 4, 0, 4],
      };
    case 'code':
      return {
        table: { widths: ['*'], body: [[{ text: b.code || ' ', font: 'Courier', fontSize: 9.5, color: '#e2e8f0', preserveLeadingSpaces: true, lineHeight: 1.3, margin: [10, 8, 10, 8] }]] },
        layout: { fillColor: () => '#1a1a2e', hLineWidth: () => 0, vLineWidth: () => 0 },
        margin: [0, 6, 0, 8],
      };
    case 'image':
      return isPdfSafeImage(b.src)
        ? captionStack(imageNode(b.src, b.width, b.align), b.caption)
        : { text: b.alt || (b.caption ? `[${b.caption}]` : '[image]'), italics: true, color: '#888', margin: [0, 4, 0, 4] };
    case 'table':
      return {
        table: {
          headerRows: b.rows[0]?.some((c) => c.header) ? 1 : 0,
          widths: b.rows[0] ? b.rows[0].map(() => '*') : ['*'],
          body: b.rows.map((row) => row.map((cell) => ({
            stack: blocksToPdf(cell.blocks, captures),
            fillColor: cell.header ? '#f2f2f5' : undefined,
            bold: cell.header || undefined,
            margin: [5, 4, 5, 4],
          }))),
        },
        layout: { hLineColor: () => '#d8d8de', vLineColor: () => '#d8d8de', hLineWidth: () => 0.5, vLineWidth: () => 0.5 },
        margin: [0, 6, 0, 8],
      };
    case 'divider':
      return { canvas: [{ type: 'line', x1: 0, y1: 0, x2: CONTENT_WIDTH, y2: 0, lineWidth: 1, lineColor: '#e0e0e6' }], margin: [0, 8, 0, 8] };
    case 'date':
      return { text: b.text, color: '#555', margin: [0, 2, 0, 6] };
    case 'linkCard':
      return {
        table: { widths: ['*'], body: [[{
          stack: [
            { text: [{ text: (b.icon ? b.icon + '  ' : '') }, { text: b.title || b.url, bold: true }] },
            ...(b.description ? [{ text: b.description, fontSize: 10, color: '#666', margin: [0, 2, 0, 0] }] : []),
            ...(b.url ? [{ text: b.url, fontSize: 9, color: '#2d72d2', link: b.url, margin: [0, 2, 0, 0] }] : []),
          ],
          margin: [12, 8, 12, 8],
        }]] },
        layout: { fillColor: () => '#fafafa', hLineColor: () => '#e0e0e6', vLineColor: () => '#e0e0e6', hLineWidth: () => 0.5, vLineWidth: () => 0.5 },
        margin: [0, 6, 0, 6],
      };
    case 'columns':
      return { columns: b.columns.map((col) => ({ width: '*', stack: blocksToPdf(col, captures) })), columnGap: 16, margin: [0, 6, 0, 6] };
    case 'capture':
      return captureNode(b, captures);
    case 'spacer':
      return { text: ' ', margin: [0, 2, 0, 2] };
    default:
      return { text: '' };
  }
}

function captionStack(image: any, caption?: string): any {
  if (!caption) return image;
  return { stack: [image, { text: caption, fontSize: 10, italics: true, color: '#666', alignment: 'center', margin: [0, 2, 0, 6] }] };
}

function blocksToPdf(blocks: ExportBlock[], captures: Captures): any[] {
  const out: any[] = [];
  for (const b of blocks) {
    const node = blockToPdf(b, captures);
    if (Array.isArray(node)) out.push(...node);
    else out.push(node);
  }
  return out;
}

/** Lighten a hex accent into a soft callout fill. */
function tint(hex: string): string {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return '#f4f7fb';
  const mix = (c: number) => Math.round(c + (255 - c) * 0.9);
  const r = mix(parseInt(m[1], 16)), g = mix(parseInt(m[2], 16)), b = mix(parseInt(m[3], 16));
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

export function renderPdf(title: string, blocks: ExportBlock[], captures: Captures): Promise<Buffer> {
  const content: any[] = [
    { text: title || 'Untitled', fontSize: 26, bold: true, margin: [0, 0, 0, 16] },
    ...blocksToPdf(blocks, captures),
  ];
  const docDefinition = {
    content,
    defaultStyle: { font: 'Roboto', fontSize: 11, color: '#1c1c1f', lineHeight: 1.2 },
    pageMargins: [40, 48, 40, 54] as [number, number, number, number],
    footer: (current: number, total: number) => ({ text: `${current} / ${total}`, alignment: 'center', fontSize: 9, color: '#999', margin: [0, 16, 0, 0] }),
    info: { title },
  };

  const printer = getPdfPrinter();
  const pdfDoc = printer.createPdfKitDocument(docDefinition);
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    pdfDoc.on('data', (c: Buffer) => chunks.push(c));
    pdfDoc.on('end', () => resolve(Buffer.concat(chunks)));
    pdfDoc.on('error', reject);
    pdfDoc.end();
  });
}
