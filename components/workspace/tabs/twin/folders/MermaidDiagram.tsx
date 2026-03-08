// components/workspace/tabs/twin/folders/MermaidDiagram.tsx
// ═══════════════════════════════════════════════════════════════════
// Mermaid Diagram Renderer v3.0
//
// INLINE: Static preview, no interaction. Click anywhere to expand.
// EXPANDED: Fullscreen overlay with zoom (scroll), pan (drag), controls.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useEffect, useRef, useState, useCallback, useId } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';

interface Props {
  chart: string;
  title?: string;
}

export default function MermaidDiagram({ chart, title }: Props) {
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef({ x: 0, y: 0, tx: 0, ty: 0 });
  const uniqueId = useId().replace(/:/g, '_');
  const { darkMode } = useDarkMode();

  // ── Render Mermaid ──
  useEffect(() => {
    if (!chart) return;
    let cancelled = false;
    const render = async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        mermaid.initialize({
          startOnLoad: false,
          theme: darkMode ? 'dark' : 'default',
          securityLevel: 'loose',
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
          flowchart: { useMaxWidth: false, htmlLabels: true, curve: 'basis', padding: 16 },
          themeVariables: darkMode ? {
            primaryColor: '#3b82f6', primaryTextColor: '#e2e8f0',
            primaryBorderColor: '#475569', lineColor: '#64748b',
            secondaryColor: '#1e293b', tertiaryColor: '#0f172a',
            background: '#0f172a', mainBkg: '#1e293b',
            nodeBorder: '#475569', clusterBkg: '#1e293b80',
            clusterBorder: '#334155', titleColor: '#e2e8f0',
            edgeLabelBackground: '#1e293b', nodeTextColor: '#e2e8f0',
          } : {
            primaryColor: '#3b82f6', primaryTextColor: '#1e293b',
            primaryBorderColor: '#cbd5e1', lineColor: '#94a3b8',
            secondaryColor: '#f1f5f9', tertiaryColor: '#f8fafc',
            background: '#ffffff', mainBkg: '#f1f5f9',
            nodeBorder: '#cbd5e1', clusterBkg: '#f1f5f940',
            clusterBorder: '#e2e8f0', titleColor: '#1e293b',
            edgeLabelBackground: '#f1f5f9', nodeTextColor: '#1e293b',
          },
        });
        const diagramId = `mermaid_${uniqueId}_${Date.now()}`;
        const { svg: rendered } = await mermaid.render(diagramId, chart);
        if (!cancelled) {
          // Force text color visibility in both modes.
          // Mermaid sometimes ignores nodeTextColor in subgraphs,
          // cluster labels, and nodes with inline styles.
          const textColor = darkMode ? '#e2e8f0' : '#1e293b';
          const clusterFill = darkMode ? '#1e293b' : '#f1f5f9';
          const clusterStroke = darkMode ? '#334155' : '#cbd5e1';
          const styleOverride = `<style>
            .node text, .nodeLabel, span.nodeLabel,
            .cluster-label text, .cluster-label span,
            .label text, .edgeLabel text, .edgeLabel span,
            text.actor, .loopText text { fill: ${textColor} !important; color: ${textColor} !important; }
            .cluster rect { fill: ${clusterFill} !important; stroke: ${clusterStroke} !important; }
          </style>`;
          const fixed = rendered.includes('<style>')
            ? rendered.replace('<style>', styleOverride + '<style>')
            : rendered.replace(/<svg([^>]*)>/, `<svg$1>${styleOverride}`);
          setSvg(fixed);
          setError(null);
        }
      } catch (err: any) {
        if (!cancelled) { setError('Diagram could not be rendered'); setSvg(''); }
      }
    };
    render();
    return () => { cancelled = true; };
  }, [chart, darkMode, uniqueId]);

  // ── Fullscreen interactions ──
  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault(); e.stopPropagation();
    setTransform(p => ({ ...p, scale: Math.min(Math.max(p.scale * (e.deltaY > 0 ? 0.9 : 1.1), 0.15), 6) }));
  }, []);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setDragging(true);
    dragStart.current = { x: e.clientX, y: e.clientY, tx: transform.x, ty: transform.y };
  }, [transform]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!dragging) return;
    setTransform(p => ({
      ...p,
      x: dragStart.current.tx + (e.clientX - dragStart.current.x),
      y: dragStart.current.ty + (e.clientY - dragStart.current.y),
    }));
  }, [dragging]);

  const handleMouseUp = useCallback(() => setDragging(false), []);

  const zoomIn = () => setTransform(p => ({ ...p, scale: Math.min(p.scale * 1.3, 6) }));
  const zoomOut = () => setTransform(p => ({ ...p, scale: Math.max(p.scale * 0.7, 0.15) }));
  const zoomReset = () => setTransform({ x: 0, y: 0, scale: 1 });

  const openExpanded = () => { setTransform({ x: 0, y: 0, scale: 1 }); setExpanded(true); };

  useEffect(() => {
    if (!expanded) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') setExpanded(false); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [expanded]);

  if (error) {
    return (
      <div style={{ padding: '16px 20px', borderRadius: 10, border: '1px solid var(--ws-border)', background: 'var(--ws-bg-subtle)', color: 'var(--ws-text-tertiary)', fontSize: 12, textAlign: 'center' }}>
        {error}
      </div>
    );
  }
  if (!svg) return null;

  return (
    <>
      {/* ═══ INLINE: Static preview — click to expand ═══ */}
      <div
        onClick={openExpanded}
        style={{
          width: '100%', maxHeight: 380, overflow: 'hidden',
          borderRadius: 10, border: '1px solid var(--ws-border)',
          background: darkMode ? '#0f172a' : '#f8fafc',
          cursor: 'pointer', position: 'relative',
        }}
      >
        <div
          style={{
            width: '100%', overflow: 'hidden',
            display: 'flex', alignItems: 'center',
            justifyContent: 'center', padding: 20, pointerEvents: 'none',
          }}
        >
          <div
            style={{ maxWidth: '100%', overflow: 'hidden' }}
            ref={(el) => {
              // Force SVG to scale to fit container
              if (!el) return;
              const svgEl = el.querySelector('svg');
              if (svgEl) {
                svgEl.style.maxWidth = '100%';
                svgEl.style.height = 'auto';
                svgEl.style.display = 'block';
              }
            }}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
        {/* Fade + hint at bottom */}
        <div style={{
          position: 'absolute', bottom: 0, left: 0, right: 0, height: 48,
          background: `linear-gradient(transparent, ${darkMode ? '#0f172a' : '#f8fafc'})`,
          display: 'flex', alignItems: 'flex-end', justifyContent: 'center', paddingBottom: 8,
        }}>
          <span style={{
            fontSize: 11, color: 'var(--ws-text-tertiary)',
            background: 'var(--ws-bg-elevated)', padding: '3px 12px',
            borderRadius: 6, border: '1px solid var(--ws-border)',
            display: 'flex', alignItems: 'center', gap: 5,
          }}>
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" />
            </svg>
            Click to expand
          </span>
        </div>
      </div>

      {/* ═══ EXPANDED: Fullscreen with zoom + pan ═══ */}
      {expanded && (
        <div
          style={{
            position: 'fixed', inset: 0, zIndex: 9999,
            background: darkMode ? 'rgba(0,0,0,0.95)' : 'rgba(255,255,255,0.97)',
            display: 'flex', flexDirection: 'column',
          }}
        >
          {/* Header */}
          <div style={{
            padding: '10px 16px',
            borderBottom: `1px solid ${darkMode ? '#1e293b' : '#e2e8f0'}`,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            flexShrink: 0,
          }}>
            <span style={{ fontSize: 14, fontWeight: 600, color: darkMode ? '#e2e8f0' : '#1e293b' }}>
              {title || 'Diagram'}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)' }}>
                Scroll to zoom · Drag to pan
              </span>
              <div style={{ display: 'flex', gap: 4 }}>
                <Btn onClick={zoomIn} tip="Zoom in">+</Btn>
                <Btn onClick={zoomOut} tip="Zoom out">−</Btn>
                <Btn onClick={zoomReset} tip="Reset">
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 8a6 6 0 1 1 1.5 4" /><path d="M2 12V8h4" /></svg>
                </Btn>
                <Btn onClick={() => setExpanded(false)} tip="Close (Esc)">
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                </Btn>
              </div>
            </div>
          </div>

          {/* Interactive canvas */}
          <div
            style={{
              flex: 1, overflow: 'hidden',
              cursor: dragging ? 'grabbing' : 'grab', userSelect: 'none',
            }}
            onWheel={handleWheel}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
          >
            <div
              style={{
                transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
                transformOrigin: 'center center',
                transition: dragging ? 'none' : 'transform 0.15s ease-out',
                width: '100%', height: '100%',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                padding: 40,
              }}
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          </div>

          {/* Zoom indicator */}
          {transform.scale !== 1 && (
            <div style={{
              position: 'absolute', bottom: 14, left: 16,
              fontSize: 11, color: 'var(--ws-text-tertiary)',
              background: 'var(--ws-bg-elevated)', padding: '3px 10px',
              borderRadius: 5, border: '1px solid var(--ws-border)',
            }}>
              {(transform.scale * 100).toFixed(0)}%
            </div>
          )}
        </div>
      )}
    </>
  );
}

function Btn({ onClick, tip, children }: { onClick: () => void; tip: string; children: React.ReactNode }) {
  return (
    <button onClick={e => { e.stopPropagation(); onClick(); }} title={tip}
      style={{
        width: 28, height: 28, borderRadius: 6, border: '1px solid var(--ws-border)',
        background: 'var(--ws-bg-elevated)', color: 'var(--ws-text-secondary)',
        cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 14, fontWeight: 600, boxShadow: '0 1px 3px var(--ws-shadow)',
      }}
    >{children}</button>
  );
}