// components/workspace/tabs/twin/query/QueryGuideModal.tsx
// ══════════════════════════════════════════════════════════════════
// Query Guide — Foundry-style "What's new" modal
// ══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useRef } from 'react';
import css from './QueryGuideModal.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { TEMPLATES } from './query/templates/TemplateLibrary';
import type { TemplateCategory } from './query/templates/TemplateLibrary';

const STORAGE_KEY = 'twin-query-guide-dismissed';

interface QueryGuideModalProps {
  onClose: () => void;
}

export default function QueryGuideModal({ onClose }: QueryGuideModalProps) {
  const [dontShowAgain, setDontShowAgain] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') handleClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [dontShowAgain]);

  const handleOverlayClick = (e: React.MouseEvent) => {
    if (panelRef.current && !panelRef.current.contains(e.target as Node)) handleClose();
  };

  const handleClose = () => {
    if (dontShowAgain) localStorage.setItem(STORAGE_KEY, '1');
    onClose();
  };

  return (
    <div className={css.overlay} onMouseDown={handleOverlayClick}>
      <div className={css.panel} ref={panelRef}>

        {/* ── Header ── */}
        <div className={css.header}>
          <span className={css.headerIconWrap}>
            {renderIconByName('console', 16)}
          </span>
          <h2 className={css.headerTitle}>Welcome to Query Workspace</h2>
          <button className={css.closeBtn} onClick={handleClose} aria-label="Close">
            {renderIconByName('cross', 14)}
          </button>
        </div>

        {/* ── Body ── */}
        <div className={css.body}>

          {/* ─ 1 · Cypher + AI ─ */}
          <article className={css.entry}>
            <div className={css.entryMeta}>
              <div className={css.tags}>
                <span className={css.tag}>Cypher Engine</span>
                <span className={css.tag}>AI Mode</span>
                <span className={`${css.tag} ${css.tagAccent}`}>Feature</span>
              </div>
            </div>
            <h3 className={css.entryTitle}>Cypher Engine + Natural Language</h3>
            <p className={css.entryBody}>
              Write Cypher queries directly or toggle <strong>AI mode</strong> to describe what you
              want in plain language — the system generates Cypher with confidence scoring and
              auto-fix if the first attempt fails.
            </p>
          </article>

          <hr className={css.sep} />

          {/* ─ 2 · Templates ─ */}
          <article className={css.entry}>
            <div className={css.entryMeta}>
              <div className={css.tags}>
                <span className={css.tag}>Templates</span>
                <span className={`${css.tag} ${css.tagAccent}`}>Feature</span>
              </div>
            </div>
            <h3 className={css.entryTitle}>Ready-to-use query templates</h3>
            <p className={css.entryBody}>
              Pre-built queries organized in 5 categories. Click <strong>Templates</strong> in
              the toolbar to browse.
            </p>
            <div className={css.accordionGroup}>
              <TemplateAccordion icon="search" category="discovery" label="Discovery" image="/images/template2.PNG" onImageClick={setLightbox} />
              <TemplateAccordion icon="map-marker" category="spatial" label="Spatial" onImageClick={setLightbox} />
              <TemplateAccordion icon="learning" category="semantic" label="Semantic" onImageClick={setLightbox} />
              <TemplateAccordion icon="layout" category="topology" label="Topology" onImageClick={setLightbox} />
              <TemplateAccordion icon="chart" category="analytics" label="Analytics" onImageClick={setLightbox} />
            </div>
          </article>

          <hr className={css.sep} />

          {/* ─ 3 · Cross-Type Joins ─ */}
          <article className={css.entry}>
            <div className={css.entryMeta}>
              <div className={css.tags}>
                <span className={css.tag}>Cross-Type Joins</span>
                <span className={`${css.tag} ${css.tagAccent}`}>Feature</span>
              </div>
            </div>
            <h3 className={css.entryTitle}>Cross-type joins across instance relationships</h3>
            <p className={css.entryBody}>
              Click <strong>Join</strong> to visually traverse LINKED_TO relationships between
              Object types. Pick source and target types, add property filters, and generate
              Cypher automatically.
            </p>
            <div className={css.imageSlot} onClick={() => setLightbox('/images/Cross-Type-Join.png')}>
              <img src="/images/Cross-Type-Join.png" alt="Cross-Type Join builder" draggable={false} />
            </div>
          </article>

          <hr className={css.sep} />

          {/* ─ 4 · Inline & Bulk Editing ─ */}
          <article className={css.entry}>
            <div className={css.entryMeta}>
              <div className={css.tags}>
                <span className={css.tag}>Editing</span>
                <span className={`${css.tag} ${css.tagGreen}`}>Enhancement</span>
              </div>
            </div>
            <h3 className={css.entryTitle}>Inline & bulk property editing</h3>
            <p className={css.entryBody}>
              Results with an <strong>id</strong> column become editable. <strong>Double-click</strong> any
              cell to edit inline. Use checkboxes to select rows, then <strong>Set property</strong> to
              bulk-update all selected objects. Changes sync to Postgres + Neo4j in real-time.
            </p>
          </article>

          <hr className={css.sep} />

          {/* ─ 5 · Filter & Segment ─ */}
          <article className={css.entry}>
            <div className={css.entryMeta}>
              <div className={css.tags}>
                <span className={css.tag}>Filter</span>
                <span className={css.tag}>Segment</span>
                <span className={`${css.tag} ${css.tagGreen}`}>Enhancement</span>
              </div>
            </div>
            <h3 className={css.entryTitle}>Filter & segment results by any column</h3>
            <p className={css.entryBody}>
              Add column filters with operators (=, &gt;, &lt;, contains, null). Use <strong>Segment</strong> to
              group by any column with inline bar charts. Click a segment to drill down.
            </p>
          </article>

          <hr className={css.sep} />

          {/* ─ 6 · Visualization & Export ─ */}
          <article className={css.entry}>
            <div className={css.entryMeta}>
              <div className={css.tags}>
                <span className={css.tag}>Visualization</span>
                <span className={css.tag}>Export</span>
              </div>
            </div>
            <h3 className={css.entryTitle}>Three result views + export</h3>
            <div className={css.chipRow}>
              <Chip icon="th" label="Table" />
              <Chip icon="graph" label="Graph" />
              <Chip icon="diagram-tree" label="Plan" />
              <Chip icon="export" label="CSV / JSON" />
            </div>
          </article>

          <hr className={css.sep} />

          {/* ─ 7 · Editor ─ */}
          <article className={css.entry}>
            <div className={css.entryMeta}>
              <div className={css.tags}>
                <span className={css.tag}>Editor</span>
                <span className={`${css.tag} ${css.tagGreen}`}>Enhancement</span>
              </div>
            </div>
            <h3 className={css.entryTitle}>Smart editor with autocompletion</h3>
            <p className={css.entryBody}>
              Schema-aware autocomplete for labels, relationships, properties and parameters.
              Query history navigable from the toolbar.
            </p>
            <div className={css.kbdRow}>
              <Kbd keys="⌘ Enter" label="Run query" />
              <Kbd keys="⌘ ↑" label="Previous" />
              <Kbd keys="⌘ ↓" label="Next" />
              <Kbd keys="$param" label="Parameters" />
            </div>
          </article>

          <hr className={css.sep} />

          {/* ─ 8 · Graph Analytics ─ */}
          <article className={css.entry}>
            <div className={css.entryMeta}>
              <div className={css.tags}>
                <span className={css.tag}>Graph Intelligence</span>
                <span className={`${css.tag} ${css.tagAccent}`}>Feature</span>
              </div>
            </div>
            <h3 className={css.entryTitle}>Built-in graph analytics</h3>
            <p className={css.entryBody}>
              The system discovers 13 relationship types automatically — from real links and
              inferred FKs to gravitational pull, co-paths, and structural similarity. Use
              templates to explore these connections.
            </p>
          </article>

        </div>

        {/* ── Footer ── */}
        <div className={css.footer}>
          <label className={css.toggle} onClick={() => setDontShowAgain(p => !p)}>
            <span className={`${css.toggleTrack} ${dontShowAgain ? css.toggleOn : ''}`}>
              <span className={css.toggleThumb} />
            </span>
            Don't show again
          </label>
          <button className={css.footerBtn} onClick={handleClose}>
            Close
          </button>
        </div>

      </div>

      {/* Lightbox */}
      {lightbox && (
        <div className={css.lightbox} onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="Preview" draggable={false} />
          <button className={css.lightboxClose} onClick={() => setLightbox(null)}>
            {renderIconByName('cross', 16)}
          </button>
        </div>
      )}
    </div>
  );
}

/** Check if the guide should auto-show */
export function shouldShowQueryGuide(): boolean {
  if (typeof window === 'undefined') return false;
  return !localStorage.getItem(STORAGE_KEY);
}

/** Reset so the guide shows again */
export function resetQueryGuide(): void {
  localStorage.removeItem(STORAGE_KEY);
}


/* ── Sub-components ── */

function Chip({ icon, label }: { icon: string; label: string }) {
  return (
    <span className={css.chip}>
      <span className={css.chipIcon}>{renderIconByName(icon, 12)}</span>
      {label}
    </span>
  );
}

function Kbd({ keys, label }: { keys: string; label: string }) {
  return (
    <span className={css.kbdChip}>
      <kbd className={css.kbd}>{keys}</kbd>
      <span className={css.kbdLabel}>{label}</span>
    </span>
  );
}

function TemplateAccordion({ icon, category, label, image, onImageClick }: {
  icon: string; category: TemplateCategory; label: string;
  image?: string; onImageClick?: (src: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const items = TEMPLATES.filter(t => t.category === category);

  return (
    <div className={css.accordion}>
      <button className={`${css.accordionHeader} ${open ? css.accordionOpen : ''}`} onClick={() => setOpen(p => !p)}>
        <span className={css.accordionIcon}>{renderIconByName(icon, 13)}</span>
        <span className={css.accordionLabel}>{label}</span>
        <span className={css.accordionCount}>{items.length}</span>
        <svg className={`${css.accordionChevron} ${open ? css.accordionChevronOpen : ''}`} width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="4 6 8 10 12 6" />
        </svg>
      </button>
      {open && (
        <div className={css.accordionBody}>
          {items.map(t => (
            <div key={t.name} className={css.accordionItem}>
              <span className={css.accordionItemName}>{t.name}</span>
              <span className={css.accordionItemDesc}>{t.description}</span>
            </div>
          ))}
          {image && (
            <div className={css.accordionImage} onClick={() => onImageClick?.(image)}>
              <img src={image} alt={label} draggable={false} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}