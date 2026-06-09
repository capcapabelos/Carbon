// components/workspace/tabs/pages/folio/blocks/BlockPicker.tsx
/**
 * Block Picker — Palantir Node Notepad-style widget insertion modal
 *
 * UI: Search bar → categorized list (left) + preview panel (right) → Insert button
 * Pure UI component — onInsert callback receives block id.
 */

'use client';

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import styles from './blocks.module.css';

// ============================================================================
// BLOCK DEFINITIONS
// ============================================================================

export interface BlockDef {
  id: string;
  label: string;
  category: string;
  description: string;
  icon: React.ReactNode;
  preview: React.ReactNode;
}

const ico = {
  link: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M6.5 9.5a3 3 0 004 0l2-2a3 3 0 00-4-4l-1 1"/><path d="M9.5 6.5a3 3 0 00-4 0l-2 2a3 3 0 004 4l1-1"/></svg>,
  calendar: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="3" width="12" height="11" rx="1.5"/><path d="M2 6.5h12M5 2v2M11 2v2"/></svg>,
  latex: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 12l3-8h1l3 8M4.5 9h5"/></svg>,
  property: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 6h12M6 6v7"/></svg>,
  markdown: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="1.5" y="3.5" width="13" height="9" rx="1.5"/><path d="M4 9.5V6.5l2 2 2-2v3M11.5 6.5l-1.5 3M11.5 6.5l1.5 3"/></svg>,
  card: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="12" height="12" rx="2"/><path d="M5 6h6M5 9h4"/></svg>,
  graph: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M3 12l3-4 2 2 5-6"/><path d="M10 4h3v3"/></svg>,
  table: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 6.5h12M2 9.5h12M6 6.5v6M10 6.5v6"/></svg>,
  image: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.5" cy="6.5" r="1.2"/><path d="M2 11l3-3 2 2 3-3 4 4"/></svg>,
  callout: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.5" cy="8" r="1"/><path d="M8 6.5h4M8 9.5h3"/></svg>,
  code: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M5 4L2 8l3 4M11 4l3 4-3 4"/></svg>,
  divider: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 8h12"/></svg>,
  toggle: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M6 4l4 4-4 4"/><path d="M3 13h10"/></svg>,
  bookmark: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="12" height="12" rx="1.5"/><path d="M5 6h6M5 8.5h4M5 11h2"/></svg>,
  file: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M10 2H5a1.5 1.5 0 00-1.5 1.5v9A1.5 1.5 0 005 14h6a1.5 1.5 0 001.5-1.5V5.5L10 2z"/><path d="M10 2v4h2.5"/></svg>,
  video: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="3.5" width="12" height="9" rx="1.5"/><path d="M6.5 6.5l3.5 2-3.5 2z" fill="currentColor" stroke="none"/></svg>,
  columns: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="2" y="3" width="5" height="10" rx="1"/><rect x="9" y="3" width="5" height="10" rx="1"/></svg>,
  quote: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 4v8M6 6h7M6 9h5"/></svg>,
  checklist: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="3" width="4" height="4" rx="1"/><path d="M3 5.5l1 1 2-2.5M8 5h6M8 11h6"/><rect x="2" y="9" width="4" height="4" rx="1"/></svg>,
  math: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 4h5l-3 4 3 4H2M10 5v6M8 8h4"/></svg>,
  mermaid: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="3" y="2" width="4" height="3" rx="1"/><rect x="9" y="11" width="4" height="3" rx="1"/><rect x="3" y="11" width="4" height="3" rx="1"/><path d="M5 5v3h6v3M5 8v3"/></svg>,
  pagebreak: <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M2 6h12M2 10h12" strokeDasharray="2 2"/><path d="M4 2v3M4 11v3M12 2v3M12 11v3"/></svg>,
};

// ── Preview components ──

function PreviewSkeleton({ children }: { children: React.ReactNode }) {
  return <div className={styles.previewIllustration}>{children}</div>;
}

const BLOCKS: BlockDef[] = [
  // ── INLINE MENTION ──
  {
    id: 'resource-link',
    label: 'Resource Link',
    category: 'Inline Mention',
    description: 'Insert an inline link to a resource, page, or external URL within your document.',
    icon: ico.link,
    preview: (
      <PreviewSkeleton>
        <div className={styles.skelRow}>
          <div className={styles.skelLine} style={{ width: '30%' }} />
          <span className={styles.skelTag}>{ico.link}<span>Resource</span></span>
          <div className={styles.skelLine} style={{ width: '25%' }} />
        </div>
        <div className={styles.skelLine} style={{ width: '80%' }} />
        <div className={styles.skelLine} style={{ width: '55%' }} />
      </PreviewSkeleton>
    ),
  },
  {
    id: 'current-date',
    label: 'Current Date',
    category: 'Inline Mention',
    description: 'Insert the current date as a dynamic timestamp that updates automatically.',
    icon: ico.calendar,
    preview: (
      <PreviewSkeleton>
        <div className={styles.skelRow}>
          <div className={styles.skelLine} style={{ width: '20%' }} />
          <span className={styles.skelTag}>{ico.calendar}<span>Mar 18, 2026</span></span>
          <div className={styles.skelLine} style={{ width: '30%' }} />
        </div>
        <div className={styles.skelLine} style={{ width: '70%' }} />
      </PreviewSkeleton>
    ),
  },
  {
    id: 'latex',
    label: 'LaTeX',
    category: 'Inline Mention',
    description: 'Insert an inline LaTeX formula rendered with mathematical notation.',
    icon: ico.latex,
    preview: (
      <PreviewSkeleton>
        <div className={styles.skelRow}>
          <div className={styles.skelLine} style={{ width: '15%' }} />
          <span className={styles.skelTag} style={{ fontStyle: 'italic', fontFamily: 'Georgia, serif' }}>E = mc²</span>
          <div className={styles.skelLine} style={{ width: '25%' }} />
        </div>
        <div className={styles.skelLine} style={{ width: '60%' }} />
      </PreviewSkeleton>
    ),
  },
  {
    id: 'object-property',
    label: 'Object Property',
    category: 'Inline Mention',
    description: 'Inline reference to a property of an object from the ontology.',
    icon: ico.property,
    preview: (
      <PreviewSkeleton>
        <div className={styles.skelRow}>
          <span className={styles.skelTag}>{ico.property}<span>Object Property</span></span>
          <div className={styles.skelBlock} style={{ width: '100px', height: 24 }} />
        </div>
        <div className={styles.skelRow}>
          <div className={styles.skelBlock} style={{ width: '100px', height: 24 }} />
          <div className={styles.skelBlock} style={{ width: '100px', height: 24 }} />
        </div>
      </PreviewSkeleton>
    ),
  },

  // ── EMBED ──
  {
    id: 'object-property-md',
    label: 'Object Property Markdown',
    category: 'Embed',
    description: 'Embed a rich-text property from an object, rendered as Markdown with live updates.',
    icon: ico.markdown,
    preview: (
      <PreviewSkeleton>
        <div className={styles.skelBlock} style={{ width: '100%', height: 14 }} />
        <div className={styles.skelBlock} style={{ width: '85%', height: 14 }} />
        <div className={styles.skelBlock} style={{ width: '60%', height: 14 }} />
      </PreviewSkeleton>
    ),
  },
  {
    id: 'object-card',
    label: 'Object Card',
    category: 'Embed',
    description: 'Embed a compact card showing an object\'s key properties and metadata.',
    icon: ico.card,
    preview: (
      <PreviewSkeleton>
        <div style={{ border: '1px solid var(--ws-border-strong)', borderRadius: 6, padding: 12, background: 'var(--ws-bg-elevated)' }}>
          <div className={styles.skelRow}>
            <div className={styles.skelCircle} />
            <div style={{ flex: 1 }}>
              <div className={styles.skelLine} style={{ width: '60%', marginBottom: 6 }} />
              <div className={styles.skelLine} style={{ width: '40%' }} />
            </div>
          </div>
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'object-media',
    label: 'Object Media',
    category: 'Embed',
    description: 'Render a media preview (image, PDF) from an object property containing a URL, attachment, or Base64 string.',
    icon: ico.image,
    preview: (
      <PreviewSkeleton>
        <div style={{ border: '1px solid var(--ws-border-strong)', borderRadius: 6, overflow: 'hidden', background: 'var(--ws-bg-elevated)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderBottom: '1px solid var(--ws-border)', fontSize: 11, color: 'var(--ws-text-secondary)' }}>
            <span style={{ fontSize: 13 }}>📦</span>
            <span style={{ fontWeight: 600 }}>Object</span>
          </div>
          <div style={{ height: 56, background: 'var(--ws-bg-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width={28} height={28} viewBox="0 0 28 28" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1"><rect x="3" y="5" width="22" height="18" rx="3" /><circle cx="9" cy="13" r="2.5" /><path d="M3 20l6-6 4 4 5-5 7 7" /></svg>
          </div>
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'chart',
    label: 'Graph / Chart',
    category: 'Embed',
    description: 'Embed an interactive chart or graph visualization from your data sources.',
    icon: ico.graph,
    preview: (
      <PreviewSkeleton>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 60, padding: '0 8px' }}>
          {[40, 65, 35, 80, 55, 70, 45].map((h, i) => (
            <div key={i} style={{ flex: 1, height: `${h}%`, background: i === 3 ? '#2d72d2' : '#d8e4f0', borderRadius: 2 }} />
          ))}
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'query-result',
    label: 'Query Result',
    category: 'Embed',
    description: 'Embed a live data table from any dataset. Auto-refreshes to show the latest rows.',
    icon: ico.table,
    preview: (
      <PreviewSkeleton>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 0, border: '1px solid var(--ws-border-strong)', borderRadius: 4, overflow: 'hidden' }}>
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} style={{ height: 18, background: i < 3 ? 'var(--ws-bg-subtle)' : 'var(--ws-bg-elevated)', borderBottom: i < 6 ? '1px solid var(--ws-border)' : 'none', borderRight: (i % 3) < 2 ? '1px solid var(--ws-border)' : 'none' }} />
          ))}
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'workflow-status',
    label: 'Workflow Status',
    category: 'Embed',
    description: 'Embed a live status card for any workflow — shows run status and last execution.',
    icon: ico.graph,
    preview: (
      <PreviewSkeleton>
        <div style={{ border: '1px solid var(--ws-border-strong)', borderRadius: 6, padding: 12, background: 'var(--ws-bg-elevated)' }}>
          <div className={styles.skelRow}>
            <div className={styles.skelCircle} />
            <div style={{ flex: 1 }}>
              <div className={styles.skelLine} style={{ width: '50%', marginBottom: 6 }} />
              <div className={styles.skelLine} style={{ width: '30%' }} />
            </div>
          </div>
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'table',
    label: 'Table',
    category: 'Embed',
    description: 'Insert a structured data table with configurable rows and columns.',
    icon: ico.table,
    preview: (
      <PreviewSkeleton>
        <div style={{ border: '1px solid var(--ws-border-strong)', borderRadius: 4, overflow: 'hidden' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 0 }}>
            {Array.from({ length: 9 }).map((_, i) => (
              <div key={i} style={{ height: 22, background: i < 3 ? 'var(--ws-bg-subtle)' : 'var(--ws-bg-elevated)', borderBottom: i < 6 ? '1px solid var(--ws-border)' : 'none', borderRight: (i % 3) < 2 ? '1px solid var(--ws-border)' : 'none' }} />
            ))}
          </div>
        </div>
      </PreviewSkeleton>
    ),
  },

  // ── MEDIA ──
  {
    id: 'image',
    label: 'Image',
    category: 'Media',
    description: 'Upload or embed an image from a URL. Supports drag & drop and clipboard paste.',
    icon: ico.image,
    preview: (
      <PreviewSkeleton>
        <div style={{ height: 80, background: 'var(--ws-bg-subtle)', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <svg width={32} height={32} viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary)" strokeWidth="1"><rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.5" cy="6.5" r="1.2"/><path d="M2 11l3-3 2 2 3-3 4 4"/></svg>
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'video',
    label: 'Video Embed',
    category: 'Media',
    description: 'Embed a video from YouTube, Vimeo, or a direct URL into your document.',
    icon: ico.video,
    preview: (
      <PreviewSkeleton>
        <div style={{ height: 80, background: 'var(--ws-text)', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <svg width={28} height={28} viewBox="0 0 16 16" fill="none"><path d="M6 4.5l5.5 3.5-5.5 3.5z" fill="#fff"/></svg>
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'file',
    label: 'File Attachment',
    category: 'Media',
    description: 'Attach a file to your document. Viewers can download it directly.',
    icon: ico.file,
    preview: (
      <PreviewSkeleton>
        <div style={{ border: '1px solid var(--ws-border-strong)', borderRadius: 6, padding: 12, display: 'flex', alignItems: 'center', gap: 10, background: 'var(--ws-bg-elevated)' }}>
          <div style={{ width: 32, height: 32, borderRadius: 6, background: 'var(--ws-bg-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {ico.file}
          </div>
          <div style={{ flex: 1 }}>
            <div className={styles.skelLine} style={{ width: '50%', marginBottom: 6 }} />
            <div className={styles.skelLine} style={{ width: '30%', height: 8 }} />
          </div>
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'bookmark',
    label: 'Bookmark',
    category: 'Media',
    description: 'Create a rich URL preview card with title, description, and favicon.',
    icon: ico.bookmark,
    preview: (
      <PreviewSkeleton>
        <div style={{ border: '1px solid var(--ws-border-strong)', borderRadius: 6, overflow: 'hidden', display: 'flex', background: 'var(--ws-bg-elevated)' }}>
          <div style={{ flex: 1, padding: 10 }}>
            <div className={styles.skelLine} style={{ width: '70%', height: 12, marginBottom: 6 }} />
            <div className={styles.skelLine} style={{ width: '90%', marginBottom: 4 }} />
            <div className={styles.skelLine} style={{ width: '50%' }} />
          </div>
          <div style={{ width: 80, background: 'var(--ws-bg-subtle)', flexShrink: 0 }} />
        </div>
      </PreviewSkeleton>
    ),
  },

  // ── LAYOUT ──
  {
    id: 'columns',
    label: 'Columns',
    category: 'Layout',
    description: 'Split your content into 2 or 3 side-by-side columns for richer layouts.',
    icon: ico.columns,
    preview: (
      <PreviewSkeleton>
        <div style={{ display: 'flex', gap: 8 }}>
          <div style={{ flex: 1, background: 'var(--ws-bg-subtle)', borderRadius: 4, padding: 10 }}>
            <div className={styles.skelLine} style={{ width: '80%', marginBottom: 6 }} />
            <div className={styles.skelLine} style={{ width: '60%' }} />
          </div>
          <div style={{ flex: 1, background: 'var(--ws-bg-subtle)', borderRadius: 4, padding: 10 }}>
            <div className={styles.skelLine} style={{ width: '70%', marginBottom: 6 }} />
            <div className={styles.skelLine} style={{ width: '50%' }} />
          </div>
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'divider',
    label: 'Divider',
    category: 'Layout',
    description: 'Insert a horizontal rule to visually separate sections of your document.',
    icon: ico.divider,
    preview: (
      <PreviewSkeleton>
        <div className={styles.skelLine} style={{ width: '40%', marginBottom: 8 }} />
        <hr style={{ border: 'none', borderTop: '1px solid var(--ws-border-strong)', margin: '4px 0' }} />
        <div className={styles.skelLine} style={{ width: '60%', marginTop: 8 }} />
      </PreviewSkeleton>
    ),
  },
  {
    id: 'toggle',
    label: 'Toggle',
    category: 'Layout',
    description: 'Create a collapsible section that readers can expand or collapse.',
    icon: ico.toggle,
    preview: (
      <PreviewSkeleton>
        <div style={{ border: '1px solid var(--ws-border-strong)', borderRadius: 6, overflow: 'hidden' }}>
          <div style={{ padding: '8px 12px', background: 'var(--ws-bg-subtle)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <svg width={10} height={10} viewBox="0 0 10 10" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5"><path d="M3 2l4 3-4 3"/></svg>
            <div className={styles.skelLine} style={{ width: '50%' }} />
          </div>
          <div style={{ padding: '8px 12px 10px', borderTop: '1px solid var(--ws-border)' }}>
            <div className={styles.skelLine} style={{ width: '80%', marginBottom: 4 }} />
            <div className={styles.skelLine} style={{ width: '55%' }} />
          </div>
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'quote',
    label: 'Quote Block',
    category: 'Layout',
    description: 'Insert a styled blockquote to highlight quoted text or important callouts.',
    icon: ico.quote,
    preview: (
      <PreviewSkeleton>
        <div style={{ borderLeft: '3px solid #2d72d2', padding: '6px 14px', background: 'var(--ws-bg-subtle)', borderRadius: '0 4px 4px 0' }}>
          <div className={styles.skelLine} style={{ width: '80%', marginBottom: 4 }} />
          <div className={styles.skelLine} style={{ width: '55%' }} />
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'callout',
    label: 'Callout',
    category: 'Layout',
    description: 'Highlight important information with a colored callout box (info, warning, tip).',
    icon: ico.callout,
    preview: (
      <PreviewSkeleton>
        <div style={{ display: 'flex', gap: 10, padding: 12, background: 'var(--ws-bg-subtle)', borderRadius: 6, border: '1px solid var(--ws-border-strong)' }}>
          <span style={{ fontSize: 16 }}>💡</span>
          <div style={{ flex: 1 }}>
            <div className={styles.skelLine} style={{ width: '70%', marginBottom: 4 }} />
            <div className={styles.skelLine} style={{ width: '50%' }} />
          </div>
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'page-break',
    label: 'Page Break',
    category: 'Layout',
    description: 'Force a page break at this position when printing or exporting to PDF.',
    icon: ico.pagebreak,
    preview: (
      <PreviewSkeleton>
        <div className={styles.skelLine} style={{ width: '60%', marginBottom: 8 }} />
        <div style={{ borderTop: '2px dashed var(--ws-border-strong)', margin: '4px 0', position: 'relative' }}>
          <span style={{ position: 'absolute', top: -8, left: '50%', transform: 'translateX(-50%)', background: 'var(--ws-bg-subtle)', padding: '0 8px', fontSize: 10, color: 'var(--ws-text-quaternary)' }}>Page break</span>
        </div>
        <div className={styles.skelLine} style={{ width: '45%', marginTop: 14 }} />
      </PreviewSkeleton>
    ),
  },

  // ── ADVANCED ──
  {
    id: 'code-block',
    label: 'Code Block',
    category: 'Advanced',
    description: 'Insert a syntax-highlighted code block with language selection.',
    icon: ico.code,
    preview: (
      <PreviewSkeleton>
        <div style={{ background: '#1e1e2e', borderRadius: 6, padding: 12, fontFamily: 'monospace', fontSize: 11.5, lineHeight: 1.7, color: '#cdd6f4' }}>
          <div><span style={{ color: '#cba6f7' }}>const</span> <span style={{ color: '#89b4fa' }}>greeting</span> = <span style={{ color: '#a6e3a1' }}>"Hello"</span>;</div>
          <div><span style={{ color: '#cba6f7' }}>function</span> <span style={{ color: '#89dceb' }}>say</span>() {'{'}</div>
          <div style={{ paddingLeft: 16 }}><span style={{ color: '#cba6f7' }}>return</span> greeting;</div>
          <div>{'}'}</div>
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'math-equation',
    label: 'Math Equation',
    category: 'Advanced',
    description: 'Insert a block-level mathematical equation rendered from LaTeX notation.',
    icon: ico.math,
    preview: (
      <PreviewSkeleton>
        <div style={{ textAlign: 'center', padding: '16px 0', fontFamily: 'Georgia, serif', fontSize: 18, color: 'var(--ws-text)', fontStyle: 'italic' }}>
          ∫₀^∞ e^(-x²) dx = √π / 2
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'checklist',
    label: 'Checklist / To-Do',
    category: 'Advanced',
    description: 'Create an interactive checklist with items that can be checked off.',
    icon: ico.checklist,
    preview: (
      <PreviewSkeleton>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {['Draft outline', 'Review content', 'Final approval'].map((t, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ width: 16, height: 16, borderRadius: 3, border: i === 0 ? '2px solid #2d72d2' : '2px solid #ccc', background: i === 0 ? '#2d72d2' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {i === 0 && <svg width={10} height={10} viewBox="0 0 10 10" fill="none" stroke="#fff" strokeWidth="2"><path d="M2 5l2 2 4-4"/></svg>}
              </div>
              <span style={{ fontSize: 12.5, color: i === 0 ? 'var(--ws-text-tertiary)' : 'var(--ws-text)', textDecoration: i === 0 ? 'line-through' : 'none' }}>{t}</span>
            </div>
          ))}
        </div>
      </PreviewSkeleton>
    ),
  },
  {
    id: 'mermaid',
    label: 'Mermaid Diagram',
    category: 'Advanced',
    description: 'Create flowcharts, sequence diagrams, and more using Mermaid syntax.',
    icon: ico.mermaid,
    preview: (
      <PreviewSkeleton>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: 8 }}>
          <div style={{ padding: '4px 16px', background: 'var(--ws-bg-subtle)', borderRadius: 4, fontSize: 11, color: 'var(--ws-text-secondary)', border: '1px solid var(--ws-border-strong)' }}>Start</div>
          <svg width={2} height={16}><line x1="1" y1="0" x2="1" y2="16" stroke="var(--ws-text-tertiary)" strokeWidth="1.5"/></svg>
          <div style={{ padding: '4px 16px', background: '#e8f5e9', borderRadius: 4, fontSize: 11, color: '#2e7d32', border: '1px solid var(--ws-border-strong)' }}>Process</div>
          <svg width={2} height={16}><line x1="1" y1="0" x2="1" y2="16" stroke="var(--ws-text-tertiary)" strokeWidth="1.5"/></svg>
          <div style={{ padding: '4px 16px', background: 'var(--ws-bg-subtle)', borderRadius: 4, fontSize: 11, color: '#e65100', border: '1px solid var(--ws-border-strong)' }}>End</div>
        </div>
      </PreviewSkeleton>
    ),
  },
];

// Category display order
const CATEGORY_ORDER = ['Inline Mention', 'Embed', 'Media', 'Layout', 'Advanced'];

// ============================================================================
// COMPONENT
// ============================================================================

interface BlockPickerProps {
  onInsert: (blockId: string, meta?: Record<string, any>) => void;
  onClose: () => void;
}

export default function BlockPicker({ onInsert, onClose }: BlockPickerProps) {
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(BLOCKS[0]?.id || null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Table size state (minimum 2×2)
  const [tableCols, setTableCols] = useState(7);
  const [tableRows, setTableRows] = useState(2);
  const setTableColsSafe = (n: number) => setTableCols(Math.max(2, n));
  const setTableRowsSafe = (n: number) => setTableRows(Math.max(2, n));

  // Focus search on mount
  useEffect(() => { searchRef.current?.focus(); }, []);

  // Close on Escape
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [onClose]);

  // Filter blocks
  const filtered = useMemo(() => {
    if (!search.trim()) return BLOCKS;
    const q = search.toLowerCase();
    return BLOCKS.filter(b =>
      b.label.toLowerCase().includes(q) ||
      b.category.toLowerCase().includes(q) ||
      b.description.toLowerCase().includes(q)
    );
  }, [search]);

  // Group by category
  const grouped = useMemo(() => {
    const map = new Map<string, BlockDef[]>();
    for (const b of filtered) {
      if (!map.has(b.category)) map.set(b.category, []);
      map.get(b.category)!.push(b);
    }
    // Sort by order
    const sorted: Array<{ category: string; blocks: BlockDef[] }> = [];
    for (const cat of CATEGORY_ORDER) {
      if (map.has(cat)) sorted.push({ category: cat, blocks: map.get(cat)! });
    }
    // Any remaining
    for (const [cat, blocks] of map) {
      if (!CATEGORY_ORDER.includes(cat)) sorted.push({ category: cat, blocks });
    }
    return sorted;
  }, [filtered]);

  // Selected block
  const selected = useMemo(() => BLOCKS.find(b => b.id === selectedId), [selectedId]);

  // Auto-select first when search changes
  useEffect(() => {
    if (filtered.length > 0 && (!selectedId || !filtered.find(b => b.id === selectedId))) {
      setSelectedId(filtered[0].id);
    }
  }, [filtered, selectedId]);

  // Keyboard nav
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const idx = filtered.findIndex(b => b.id === selectedId);
      const next = e.key === 'ArrowDown'
        ? Math.min(idx + 1, filtered.length - 1)
        : Math.max(idx - 1, 0);
      setSelectedId(filtered[next]?.id || null);
      // Scroll into view
      const el = listRef.current?.querySelector(`[data-block-id="${filtered[next]?.id}"]`);
      el?.scrollIntoView({ block: 'nearest' });
    }
    if (e.key === 'Enter' && selectedId) {
      e.preventDefault();
      doInsert();
    }
  }, [filtered, selectedId, onInsert]);

  // Insert with metadata for special blocks
  const doInsert = useCallback(() => {
    if (!selectedId) return;
    if (selectedId === 'table') {
      onInsert(selectedId, { rows: tableRows, cols: tableCols });
    } else if (selectedId === 'image') {
      const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/*';
      input.onchange = (ev) => {
        const file = (ev.target as HTMLInputElement)?.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (re) => {
          onInsert('image', { url: re.target?.result, layout: 'inline' });
        };
        reader.readAsDataURL(file);
      };
      input.click();
    } else {
      onInsert(selectedId);
    }
  }, [selectedId, onInsert, tableRows, tableCols]);

  return (
    <div className={styles.overlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal} onKeyDown={handleKeyDown}>

        {/* Search */}
        <div className={styles.searchBar}>
          <svg className={styles.searchIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5l3 3"/></svg>
          <input
            ref={searchRef}
            className={styles.searchInput}
            placeholder="Search for a widget"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {search && (
            <button className={styles.searchClear} onClick={() => setSearch('')}>
              <svg width={12} height={12} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 3l6 6M9 3l-6 6"/></svg>
            </button>
          )}
        </div>

        {/* Body */}
        <div className={styles.body}>

          {/* Left: categorized list */}
          <div className={styles.listPanel} ref={listRef}>
            {grouped.length === 0 && (
              <div className={styles.noResults}>No blocks match "{search}"</div>
            )}
            {grouped.map(group => (
              <div key={group.category}>
                <div className={styles.categoryLabel}>{group.category}</div>
                {group.blocks.map(block => (
                  <div
                    key={block.id}
                    data-block-id={block.id}
                    className={`${styles.blockItem} ${selectedId === block.id ? styles.blockItemActive : ''}`}
                    onClick={() => setSelectedId(block.id)}
                    onDoubleClick={() => {
                      if (block.id === 'table') {
                        onInsert(block.id, { rows: tableRows, cols: tableCols });
                      } else if (block.id === 'image') {
                        const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/*';
                        input.onchange = (ev) => {
                          const file = (ev.target as HTMLInputElement)?.files?.[0];
                          if (!file) return;
                          const reader = new FileReader();
                          reader.onload = (re) => {
                            onInsert('image', { url: re.target?.result, layout: 'inline' });
                          };
                          reader.readAsDataURL(file);
                        };
                        input.click();
                      } else {
                        onInsert(block.id);
                      }
                    }}
                  >
                    <span className={styles.blockItemIcon}>{block.icon}</span>
                    <span className={styles.blockItemLabel}>{block.label}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>

          {/* Right: preview */}
          <div className={styles.previewPanel}>
            {selected ? (
              <>
                <h3 className={styles.previewTitle}>{selected.label}</h3>

                {/* Table: interactive grid size selector */}
                {selected.id === 'table' ? (
                  <>
                    <div className={styles.tableSelector}>
                      {/* Grid visual — 10×10, highlights tableCols × tableRows cells */}
                      <div className={styles.tableGrid}>
                        {Array.from({ length: 10 }).map((_, r) => (
                          <div key={r} className={styles.tableGridRow}>
                            {Array.from({ length: 10 }).map((_, c) => (
                              <div
                                key={c}
                                className={`${styles.tableGridCell} ${c < tableCols && r < tableRows ? styles.tableGridCellActive : ''}`}
                              />
                            ))}
                          </div>
                        ))}
                      </div>

                      {/* Row numbers (right side, 2–10) */}
                      <div className={styles.tableAxisRight}>
                        {Array.from({ length: 9 }).map((_, i) => (
                          <span
                            key={i}
                            className={`${styles.tableAxisNum} ${i + 2 === tableRows ? styles.tableAxisNumActive : ''}`}
                            onClick={() => setTableRowsSafe(i + 2)}
                          >{i + 2}</span>
                        ))}
                      </div>
                    </div>

                    {/* Column numbers (below grid, 2–10) */}
                    <div className={styles.tableAxisBottom}>
                      {Array.from({ length: 9 }).map((_, i) => (
                        <span
                          key={i}
                          className={`${styles.tableAxisNum} ${i + 2 === tableCols ? styles.tableAxisNumActive : ''}`}
                          onClick={() => setTableColsSafe(i + 2)}
                        >{i + 2}</span>
                      ))}
                    </div>

                    <p className={styles.previewDesc}>{selected.description}</p>
                  </>
                ) : (
                  <>
                    <div className={styles.previewBox}>
                      {selected.preview}
                    </div>
                    <p className={styles.previewDesc}>{selected.description}</p>
                  </>
                )}

                <button className={styles.insertBtn} onClick={doInsert}>
                  Insert
                </button>
              </>
            ) : (
              <div className={styles.previewEmpty}>
                <svg className={styles.previewEmptyIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1"><rect x="2" y="2" width="12" height="12" rx="2"/><path d="M8 5v6M5 8h6"/></svg>
                <span style={{ fontSize: 13 }}>Select a block to preview</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
