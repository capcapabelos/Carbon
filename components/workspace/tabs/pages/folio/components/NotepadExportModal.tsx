'use client';

// components/workspace/tabs/pages/folio/components/NotepadExportModal.tsx
//
// "Notepad Export" progress dialog. On open it:
//   1. rasterizes the folio's visual blocks (math / mermaid / chart) to PNG via
//      html2canvas (rendering math with KaTeX and mermaid fresh when needed),
//   2. POSTs the live HTML + captures to /api/pages/export,
//   3. downloads the returned PDF/DOCX and shows "Finished download".
// The conversion itself (HTML → IR → PDF/DOCX) happens server-side.

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import katex from 'katex';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import type { Capture, ExportFormat } from '@/lib/pages/export/types';
import styles from './notepadExport.module.css';

interface Props {
  fileId: string;
  name: string;
  format: ExportFormat;
  /** Resolves the live contentEditable element (read fresh at capture time). */
  getEditor: () => HTMLElement | null;
  onClose: () => void;
}

type Phase = 'queued' | 'finished' | 'error';

const VISUAL_SELECTOR = '[data-block-type="math-equation"],[data-block-type="latex"],[data-block-type="mermaid"],[data-block-type="chart"]';

/** Render an element off-screen so html2canvas can rasterize it, then clean up. */
async function rasterize(buildInner: (host: HTMLElement) => Promise<void> | void): Promise<Capture | null> {
  const html2canvas = (await import('html2canvas')).default;
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-99999px;top:0;padding:12px 16px;background:#ffffff;display:inline-block;color:#1c1c1f;';
  document.body.appendChild(host);
  try {
    await buildInner(host);
    // Let fonts/layout settle (KaTeX/mermaid paint).
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const canvas = await html2canvas(host, { backgroundColor: '#ffffff', scale: 2, logging: false, useCORS: true });
    return { dataUrl: canvas.toDataURL('image/png'), width: Math.round(canvas.width / 2), height: Math.round(canvas.height / 2) };
  } catch {
    return null;
  } finally {
    host.remove();
  }
}

async function captureVisuals(editor: HTMLElement): Promise<Record<string, Capture>> {
  const captures: Record<string, Capture> = {};
  const blocks = Array.from(editor.querySelectorAll<HTMLElement>(VISUAL_SELECTOR));

  for (const block of blocks) {
    const id = block.getAttribute('data-block-id');
    if (!id) continue;
    const type = block.getAttribute('data-block-type');
    let settings: any = {};
    try { settings = JSON.parse(block.getAttribute('data-block-settings') || '{}'); } catch { /* noop */ }

    let cap: Capture | null = null;
    try {
      if (type === 'math-equation' || type === 'latex') {
        const expr = settings.expression || block.getAttribute('data-latex') || '';
        if (!expr.trim()) continue;
        cap = await rasterize((host) => {
          host.style.fontSize = '20px';
          host.innerHTML = katex.renderToString(expr, { displayMode: true, throwOnError: false });
        });
      } else if (type === 'mermaid') {
        const code = block.getAttribute('data-mermaid-code') || settings.code || '';
        if (!code.trim()) continue;
        cap = await rasterize(async (host) => {
          const mermaid = (await import('mermaid')).default;
          mermaid.initialize({ startOnLoad: false, theme: 'default' });
          const { svg } = await mermaid.render('exp-' + id.replace(/[^a-z0-9]/gi, ''), code);
          host.innerHTML = svg;
        });
      } else if (type === 'chart') {
        // The chart already renders an inline <svg>; rasterize the rendered block.
        const svgEl = block.querySelector('svg');
        if (!svgEl) continue;
        cap = await rasterize((host) => { host.innerHTML = svgEl.outerHTML; host.style.width = '520px'; });
      }
    } catch {
      cap = null;
    }
    if (cap) captures[id] = cap;
  }
  return captures;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export default function NotepadExportModal({ fileId, name, format, getEditor, onClose }: Props) {
  const [phase, setPhase] = useState<Phase>('queued');
  const [error, setError] = useState<string | null>(null);
  const startedRef = useRef(false);

  // Run exactly once per mounted modal. We DON'T cancel on cleanup: this
  // dialog re-renders (and React StrictMode double-invokes effects in dev),
  // and a cleanup-driven `cancelled` flag would abort the single in-flight
  // run's setPhase → the dialog would hang on "Queued" forever even after a
  // successful export. `startedRef` guarantees the work fires once; React 18
  // tolerates a setState after unmount (no-op, no warning).
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    (async () => {
      try {
        const editor = getEditor();
        const html = editor?.innerHTML?.replace(/​/g, '') || '';
        const captures = editor ? await captureVisuals(editor) : {};

        const res = await fetch('/api/pages/export', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileId, name, format, html, captures }),
        });
        if (!res.ok) {
          const msg = await res.json().catch(() => ({}));
          throw new Error(msg?.error || `Export failed (${res.status})`);
        }
        const blob = await res.blob();
        downloadBlob(blob, `${(name || 'document').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'document'}.${format}`);
        setPhase('finished');
      } catch (e: any) {
        setError(e?.message || 'Something went wrong');
        setPhase('error');
      }
    })();
  }, [fileId, name, format, getEditor]);

  const heading = phase === 'finished' ? 'Finished download' : phase === 'error' ? 'Export failed' : 'Queued';
  const bodyText = phase === 'finished'
    ? 'The generated document was downloaded successfully.'
    : phase === 'error'
      ? (error || 'The export could not be completed.')
      : 'The export request was transmitted and is currently queued.';

  return createPortal(
    <div className={styles.overlay} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label="Notepad Export">
        <div className={styles.head}>
          <span className={styles.headIcon}>{renderIconByName('download', 15, '#ffffff')}</span>
          <span className={styles.headTitle}>Notepad Export</span>
          <button className={styles.close} onClick={onClose} aria-label="Close">{renderIconByName('cross', 16, 'currentColor')}</button>
        </div>
        <div className={styles.body}>
          <h2 className={styles.heading}>{heading}</h2>
          <div className={styles.track}>
            <div className={`${styles.fill} ${phase === 'finished' ? styles.fillDone : phase === 'error' ? styles.fillError : styles.fillQueued}`} />
          </div>
          <p className={styles.text}>{bodyText}</p>
          <p className={styles.subtext}>Please note that the export process can take up to one minute.</p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
