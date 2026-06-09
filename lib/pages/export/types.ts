// lib/pages/export/types.ts
//
// Intermediate representation for folio export. The folio document is a
// single contentEditable serialized as HTML (project_files.metadata.content)
// with custom blocks as <div data-block-type data-block-settings>. We parse
// that HTML once into this format-neutral IR, then render it to PDF (pdfmake)
// and DOCX (docx) from the same tree.
//
// "Visual" blocks (math / mermaid / chart) are rendered to PNG on the client
// via html2canvas (WYSIWYG, no server browser) and embedded as images keyed
// by their block id — see ExportPayload.captures.

export type ExportFormat = 'pdf' | 'docx';

/** Inline text run with marks. */
export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  /** Hyperlink target (absolute URL or in-app reference, rendered as a link). */
  link?: string;
  /** Hex/rgb text colour. */
  color?: string;
  /** Hex/rgb highlight (background) colour. */
  highlight?: boolean;
  highlightColor?: string;
}

export type Align = 'left' | 'center' | 'right' | 'justify';

export interface ListItem {
  runs: Run[];
  /** Nested sub-list (ordered/unordered), rendered indented. */
  children?: ExportList;
}

export interface ExportList {
  ordered: boolean;
  items: ListItem[];
}

export interface TableCell {
  blocks: ExportBlock[];
  header?: boolean;
}

/** A captured raster image (PNG data URL) for a visual block. */
export interface Capture {
  /** PNG data URL produced client-side via html2canvas. */
  dataUrl: string;
  /** Natural pixel size of the capture (before any scale factor). */
  width: number;
  height: number;
}

export type ExportBlock =
  | { type: 'paragraph'; runs: Run[]; align?: Align }
  | { type: 'heading'; level: 1 | 2 | 3; runs: Run[]; align?: Align }
  | { type: 'quote'; blocks: ExportBlock[]; accent?: string }
  | { type: 'callout'; emoji?: string; title?: string; accent?: string; blocks: ExportBlock[] }
  | { type: 'toggle'; heading: string; blocks: ExportBlock[] }
  | { type: 'list'; list: ExportList }
  | { type: 'checklist'; items: { checked: boolean; text: string }[] }
  | { type: 'code'; language?: string; code: string }
  | { type: 'image'; src: string; alt?: string; caption?: string; width?: number; align?: Align }
  | { type: 'table'; rows: TableCell[][] }
  | { type: 'divider' }
  | { type: 'date'; text: string }
  | { type: 'linkCard'; url: string; title?: string; description?: string; icon?: string }
  | { type: 'columns'; columns: ExportBlock[][] }
  // Visual blocks resolved from client captures (keyed by block id). `kind`
  // labels the source so a missing capture can render a sensible fallback.
  | { type: 'capture'; key: string; kind: 'math' | 'mermaid' | 'chart'; fallback?: string }
  | { type: 'spacer' };

/** The request body POSTed to /api/pages/export. */
export interface ExportPayload {
  /** project_files id — used for auth + filename + (optional) server-side content load. */
  fileId: string;
  /** Document title (used for the filename + cover heading). */
  name: string;
  format: ExportFormat;
  /** Live editor HTML (preferred — captures unsaved edits). */
  html: string;
  /** PNG captures of visual blocks, keyed by data-block-id. */
  captures?: Record<string, Capture>;
}
