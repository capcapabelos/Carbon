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

          {/* ─ 1 · SQL + AI ─ */}
          <article className={css.entry}>
            <div className={css.entryMeta}>
              <div className={css.tags}>
                <span className={css.tag}>SQL</span>
                <span className={css.tag}>AI</span>
              </div>
            </div>
            <h3 className={css.entryTitle}>Write SQL or ask in natural language</h3>
            <p className={css.entryBody}>
              Query your Twin directly with SQL. Toggle <strong>AI mode</strong> to describe what
              you need in plain language — the system generates and runs SQL for you.
            </p>
          </article>

          <hr className={css.sep} />

          {/* ─ 2 · Templates ─ */}
          <article className={css.entry}>
            <div className={css.entryMeta}>
              <div className={css.tags}>
                <span className={css.tag}>Templates</span>
              </div>
            </div>
            <h3 className={css.entryTitle}>Pre-built query templates</h3>
            <p className={css.entryBody}>
              Click <strong>Templates</strong> in the toolbar. Organized in 5 categories with
              multi-value parameters.
            </p>
            <div className={css.accordionGroup}>
              <TemplateAccordion icon="search" category="discovery" label="Discovery" onImageClick={setLightbox} />
              <TemplateAccordion icon="map-marker" category="spatial" label="Spatial" onImageClick={setLightbox} />
              <TemplateAccordion icon="learning" category="semantic" label="Semantic" onImageClick={setLightbox} />
              <TemplateAccordion icon="layout" category="topology" label="Topology" onImageClick={setLightbox} />
              <TemplateAccordion icon="chart" category="analytics" label="Analytics" onImageClick={setLightbox} />
            </div>
          </article>

          <hr className={css.sep} />

          {/* ─ 3 · Table + Graph ─ */}
          <article className={css.entry}>
            <div className={css.entryMeta}>
              <div className={css.tags}>
                <span className={css.tag}>Output</span>
              </div>
            </div>
            <h3 className={css.entryTitle}>Table and Graph views</h3>
            <p className={css.entryBody}>
              Switch between <strong>Table</strong> and <strong>Graph</strong> to see the same
              results as rows or as interactive nodes. Right-click any cell to copy, filter,
              inspect, or find neighbors.
            </p>
            <div className={css.chipRow}>
              <Chip icon="th" label="Table" />
              <Chip icon="graph" label="Graph" />
              <Chip icon="export" label="CSV / JSON" />
            </div>
          </article>

          <hr className={css.sep} />

          {/* ─ 4 · Context menu ─ */}
          <article className={css.entry}>
            <div className={css.entryMeta}>
              <div className={css.tags}>
                <span className={css.tag}>Interact</span>
              </div>
            </div>
            <h3 className={css.entryTitle}>Right-click to explore</h3>
            <p className={css.entryBody}>
              Right-click any cell in table view or any node in graph view to access actions:
              copy, filter by value, inspect properties in the Twin panel, find neighbors,
              or edit the cell directly.
            </p>
          </article>

          <hr className={css.sep} />

          {/* ─ 5 · Cross-Type Joins ─ */}
          <article className={css.entry}>
            <div className={css.entryMeta}>
              <div className={css.tags}>
                <span className={css.tag}>Join Builder</span>
              </div>
            </div>
            <h3 className={css.entryTitle}>Visual cross-type join builder</h3>
            <p className={css.entryBody}>
              Click <strong>Join</strong> to visually pick source and target types, add property
              filters, and generate SQL — no manual query writing needed.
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