// ═══════════════════════════════════════════════════════════════════
// AnnotationLayer — Self-contained annotation system for the graph canvas
//
// Tools: text · rect · ellipse · arrow · freehand
// Features: drag-to-move, resize handles, inline text editing
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback, useEffect, useRef, type RefObject } from 'react';

// ── Types ──────────────────────────────────────────────────────────

export type AnnotationTool = 'text' | 'rect' | 'ellipse' | 'arrow' | 'freehand';

interface BaseAnnotation { id: string; x: number; y: number; color?: string }

interface TextAnnotation extends BaseAnnotation { type: 'text'; text: string; width?: number; height?: number }
interface RectAnnotation extends BaseAnnotation { type: 'rect'; width: number; height: number; text: string; fill?: string; stroke?: string }
interface EllipseAnnotation extends BaseAnnotation { type: 'ellipse'; width: number; height: number; text: string; fill?: string; stroke?: string }
interface ArrowAnnotation extends BaseAnnotation { type: 'arrow'; points: [number, number][]; stroke?: string }
interface FreehandAnnotation extends BaseAnnotation { type: 'freehand'; points: [number, number][]; stroke?: string; strokeWidth?: number }

export type AnnotationItem = TextAnnotation | RectAnnotation | EllipseAnnotation | ArrowAnnotation | FreehandAnnotation;

type HasBounds = TextAnnotation | RectAnnotation | EllipseAnnotation;
function hasBounds(a: AnnotationItem): a is HasBounds { return a.type === 'text' || a.type === 'rect' || a.type === 'ellipse'; }

// ── Drawing / interaction state ──
interface DrawState { tool: AnnotationTool; startX: number; startY: number; currentX: number; currentY: number; points?: [number, number][] }
type HandlePos = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
interface DragState { id: string; startX: number; startY: number; origX: number; origY: number }
interface ResizeState { id: string; handle: HandlePos; startX: number; startY: number; orig: { x: number; y: number; w: number; h: number } }

// ── Constants ──
const TOOLS: { id: AnnotationTool; label: string; icon: React.ReactNode }[] = [
  { id: 'text', label: 'Text', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 3h10M8 3v10M5 13h6" /></svg> },
  { id: 'rect', label: 'Rectangle', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="3" width="12" height="10" rx="1" /></svg> },
  { id: 'ellipse', label: 'Ellipse', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><ellipse cx="8" cy="8" rx="6" ry="4" /></svg> },
  { id: 'arrow', label: 'Arrow', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 13L13 3M13 3H7M13 3v6" /></svg> },
  { id: 'freehand', label: 'Draw', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 13c2-3 4-8 5-8s1 4 3 4 2-3 2-3" /></svg> },
];
const TOOL_CURSORS: Record<AnnotationTool, string> = { text: 'text', rect: 'crosshair', ellipse: 'crosshair', arrow: 'crosshair', freehand: 'crosshair' };
const ANN_FONT = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
const HANDLE_R = 4;
const HANDLE_POSITIONS: HandlePos[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const HANDLE_CURSORS: Record<HandlePos, string> = { nw: 'nwse-resize', n: 'ns-resize', ne: 'nesw-resize', e: 'ew-resize', se: 'nwse-resize', s: 'ns-resize', sw: 'nesw-resize', w: 'ew-resize' };

function arrowHead(x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1, dy = y2 - y1, len = Math.sqrt(dx * dx + dy * dy);
  if (len === 0) return { ax1: x2, ay1: y2, ax2: x2, ay2: y2 };
  const ux = dx / len, uy = dy / len, px = -uy, py = ux, al = 12, aw = 5;
  return { ax1: x2 - al * ux + aw * px, ay1: y2 - al * uy + aw * py, ax2: x2 - al * ux - aw * px, ay2: y2 - al * uy - aw * py };
}

function getBounds(a: HasBounds): { w: number; h: number } {
  if (a.type === 'text') return { w: a.width || 200, h: a.height || Math.max(32, (a.text || '').split('\n').length * 18 + 16) };
  return { w: a.width, h: a.height };
}

function handleXY(pos: HandlePos, w: number, h: number): [number, number] {
  const mx = w / 2, my = h / 2;
  switch (pos) {
    case 'nw': return [0, 0]; case 'n': return [mx, 0]; case 'ne': return [w, 0];
    case 'e': return [w, my]; case 'se': return [w, h]; case 's': return [mx, h];
    case 'sw': return [0, h]; case 'w': return [0, my];
  }
}

// ── Hook ───────────────────────────────────────────────────────────

export function useAnnotationLayer(config: {
  viewOffset: { x: number; y: number }; zoom: number;
  canvasRef: RefObject<HTMLDivElement | null>; initial?: AnnotationItem[];
}) {
  const { viewOffset, zoom, canvasRef } = config;

  const [items, setItems] = useState<AnnotationItem[]>(config.initial || []);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [active, setActive] = useState(false);
  const [tool, setTool] = useState<AnnotationTool>('text');
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawing, setDrawing] = useState<DrawState | null>(null);
  const [dragging, setDragging] = useState<DragState | null>(null);
  const [resizing, setResizing] = useState<ResizeState | null>(null);
  const drawingRef = useRef<DrawState | null>(null);
  const draggingRef = useRef<DragState | null>(null);
  const resizingRef = useRef<ResizeState | null>(null);
  drawingRef.current = drawing;
  draggingRef.current = dragging;
  resizingRef.current = resizing;

  const toGraph = useCallback((e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: (e.clientX - rect.left - viewOffset.x) / zoom, y: (e.clientY - rect.top - viewOffset.y) / zoom };
  }, [canvasRef, viewOffset, zoom]);

  const toScreen = useCallback((e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }, [canvasRef]);

  const exit = useCallback(() => { setActive(false); setCursorPos(null); setDrawing(null); }, []);

  const togglePicker = useCallback(() => { setPickerOpen(p => { if (p) exit(); return !p; }); }, [exit]);
  const startTool = useCallback((t: AnnotationTool) => { setTool(t); setPickerOpen(false); setActive(true); setCursorPos(null); setDrawing(null); setSelectedId(null); }, []);

  // ── Drag to move ──
  const startDrag = useCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const ann = items.find(a => a.id === id);
    if (!ann) return;
    const g = toGraph(e);
    setDragging({ id, startX: g.x, startY: g.y, origX: ann.x, origY: ann.y });
    setSelectedId(id);
  }, [items, toGraph]);

  // ── Resize handle ──
  const startResize = useCallback((id: string, handle: HandlePos, e: React.MouseEvent) => {
    e.stopPropagation();
    const ann = items.find(a => a.id === id);
    if (!ann || !hasBounds(ann)) return;
    const g = toGraph(e);
    const { w, h } = getBounds(ann);
    setResizing({ id, handle, startX: g.x, startY: g.y, orig: { x: ann.x, y: ann.y, w, h } });
  }, [items, toGraph]);

  // ── Global mouse move (drag / resize / drawing) ──
  useEffect(() => {
    const dr = draggingRef, rs = resizingRef;
    if (!dragging && !resizing) return;
    const move = (e: MouseEvent) => {
      const g = toGraph(e);
      if (dr.current) {
        const d = dr.current;
        const dx = g.x - d.startX, dy = g.y - d.startY;
        setItems(prev => prev.map(a => a.id === d.id ? { ...a, x: d.origX + dx, y: d.origY + dy } : a));
      }
      if (rs.current) {
        const r = rs.current;
        const dx = g.x - r.startX, dy = g.y - r.startY;
        const o = r.orig;
        let nx = o.x, ny = o.y, nw = o.w, nh = o.h;
        if (r.handle.includes('w')) { nx = o.x + dx; nw = o.w - dx; }
        if (r.handle.includes('e')) { nw = o.w + dx; }
        if (r.handle.includes('n')) { ny = o.y + dy; nh = o.h - dy; }
        if (r.handle.includes('s')) { nh = o.h + dy; }
        if (nw < 30) { if (r.handle.includes('w')) nx = o.x + o.w - 30; nw = 30; }
        if (nh < 20) { if (r.handle.includes('n')) ny = o.y + o.h - 20; nh = 20; }
        setItems(prev => prev.map(a => {
          if (a.id !== r.id) return a;
          if (a.type === 'text') return { ...a, x: nx, y: ny, width: nw, height: nh };
          if (a.type === 'rect' || a.type === 'ellipse') return { ...a, x: nx, y: ny, width: nw, height: nh };
          return a;
        }));
      }
    };
    const up = () => { setDragging(null); setResizing(null); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, [dragging, resizing, toGraph]);

  // ── Canvas handlers (drawing tools) ──
  const onMouseMove = useCallback((e: React.MouseEvent) => {
    if (!active) return;
    setCursorPos(toScreen(e));
    const d = drawingRef.current;
    if (!d) return;
    const g = toGraph(e);
    if (d.tool === 'freehand') {
      setDrawing(prev => prev ? { ...prev, currentX: g.x, currentY: g.y, points: [...(prev.points || []), [g.x, g.y]] } : prev);
    } else {
      setDrawing(prev => prev ? { ...prev, currentX: g.x, currentY: g.y } : prev);
    }
  }, [active, toScreen, toGraph]);

  const onMouseDown = useCallback((e: React.MouseEvent) => {
    if (!active || tool !== 'freehand') return;
    e.stopPropagation();
    const g = toGraph(e);
    setDrawing({ tool: 'freehand', startX: g.x, startY: g.y, currentX: g.x, currentY: g.y, points: [[g.x, g.y]] });
  }, [active, tool, toGraph]);

  const onMouseUp = useCallback(() => {
    const d = drawingRef.current;
    if (!d || d.tool !== 'freehand') return;
    if (d.points && d.points.length > 2) {
      setItems(prev => [...prev, { id: `ann-${Date.now()}`, type: 'freehand', x: 0, y: 0, points: d.points!, stroke: '#94a3b8', strokeWidth: 2 }]);
    }
    setDrawing(null); setActive(false); setCursorPos(null);
  }, []);

  const onClick = useCallback((e: React.MouseEvent) => {
    if (!active || tool === 'freehand') return;
    e.stopPropagation();
    const g = toGraph(e);
    const d = drawingRef.current;

    if (tool === 'text') {
      const id = `ann-${Date.now()}`;
      setItems(prev => [...prev, { id, type: 'text', x: g.x, y: g.y, text: '' }]);
      setEditingId(id); setSelectedId(id); exit(); return;
    }

    if (tool === 'rect' || tool === 'ellipse') {
      if (!d) { setDrawing({ tool, startX: g.x, startY: g.y, currentX: g.x, currentY: g.y }); }
      else {
        const dx = Math.abs(g.x - d.startX), dy = Math.abs(g.y - d.startY);
        if (dx < 10 && dy < 10) return;
        const id = `ann-${Date.now()}`;
        setItems(prev => [...prev, { id, type: tool as 'rect' | 'ellipse', x: Math.min(d.startX, g.x), y: Math.min(d.startY, g.y), width: dx, height: dy, text: '', stroke: '#94a3b8', fill: 'rgba(148,163,184,0.08)' }]);
        setEditingId(id); setSelectedId(id); exit();
      }
      return;
    }

    if (tool === 'arrow') {
      if (!d || d.tool !== 'arrow') {
        setDrawing({ tool: 'arrow', startX: g.x, startY: g.y, currentX: g.x, currentY: g.y, points: [[g.x, g.y]] });
      } else {
        setDrawing(prev => prev ? { ...prev, points: [...(prev.points || []), [g.x, g.y]], currentX: g.x, currentY: g.y } : prev);
      }
    }
  }, [active, tool, toGraph, exit]);

  const onContextMenu = useCallback((e: React.MouseEvent) => {
    const d = drawingRef.current;
    if (!d || d.tool !== 'arrow') return;
    e.preventDefault(); e.stopPropagation();
    const g = toGraph(e);
    const pts = [...(d.points || []), [g.x, g.y]] as [number, number][];
    if (pts.length >= 2) {
      setItems(prev => [...prev, { id: `ann-${Date.now()}`, type: 'arrow', x: pts[0][0], y: pts[0][1], points: pts, stroke: '#94a3b8' }]);
    }
    exit();
  }, [toGraph, exit]);

  useEffect(() => {
    if (!active && !pickerOpen) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (active) exit(); else if (pickerOpen) setPickerOpen(false); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [active, pickerOpen, exit]);

  useEffect(() => {
    if (!drawing || drawing.tool !== 'freehand') return;
    const h = () => onMouseUp();
    window.addEventListener('mouseup', h);
    return () => window.removeEventListener('mouseup', h);
  }, [drawing, onMouseUp]);

  const deleteItem = useCallback((id: string) => { setItems(prev => prev.filter(a => a.id !== id)); if (editingId === id) setEditingId(null); if (selectedId === id) setSelectedId(null); }, [editingId, selectedId]);
  const updateText = useCallback((id: string, text: string) => { setItems(prev => prev.map(a => a.id === id && 'text' in a ? { ...a, text } as any : a)); setEditingId(null); }, []);
  const selectItem = useCallback((id: string) => { setSelectedId(prev => prev === id ? null : id); }, []);

  const isClickTool = tool !== 'freehand';

  const deselect = useCallback(() => { setSelectedId(null); }, []);

  return {
    items, setItems, pickerOpen, active, tool, deselect,
    toggle: togglePicker,
    canvasHandlers: {
      onMouseMove: active ? onMouseMove : undefined,
      onMouseDown: active && tool === 'freehand' ? onMouseDown : undefined,
      onClick: active && isClickTool ? onClick : undefined,
      onContextMenu: active && tool === 'arrow' ? onContextMenu : undefined,
      cursor: active ? TOOL_CURSORS[tool] : undefined,
    },
    svgProps: { items, editingId, setEditingId, updateText, deleteItem, drawing, selectedId, selectItem, startDrag, startResize },
    overlayProps: { pickerOpen, active, tool, startTool, cursorPos, drawing },
  };
}

// ── Selection handles overlay ──────────────────────────────────────

function SelectionHandles({ ann, onStartDrag, onStartResize }: {
  ann: HasBounds;
  onStartDrag: (id: string, e: React.MouseEvent) => void;
  onStartResize: (id: string, handle: HandlePos, e: React.MouseEvent) => void;
}) {
  const { w, h } = getBounds(ann);
  return (
    <>
      {/* Selection outline */}
      {ann.type === 'ellipse' ? (
        <ellipse cx={w / 2} cy={h / 2} rx={w / 2 + 2} ry={h / 2 + 2}
          fill="none" stroke="#2d72d2" strokeWidth={1} strokeDasharray="4 3" opacity={0.6} />
      ) : (
        <rect x={-2} y={-2} width={w + 4} height={h + 4} rx={ann.type === 'rect' ? 5 : 7}
          fill="none" stroke="#2d72d2" strokeWidth={1} strokeDasharray="4 3" opacity={0.6} />
      )}
      {/* Drag surface */}
      <rect x={0} y={0} width={w} height={h} fill="transparent"
        style={{ cursor: 'grab' }}
        onMouseDown={e => onStartDrag(ann.id, e)} />
      {/* Resize handles */}
      {HANDLE_POSITIONS.map(pos => {
        const [hx, hy] = handleXY(pos, w, h);
        return (
          <circle key={pos} cx={hx} cy={hy} r={HANDLE_R}
            fill="white" stroke="#2d72d2" strokeWidth={1.5}
            style={{ cursor: HANDLE_CURSORS[pos] }}
            onMouseDown={e => { e.stopPropagation(); onStartResize(ann.id, pos, e); }} />
        );
      })}
    </>
  );
}

// ── SVG Layer ──────────────────────────────────────────────────────

export function AnnotationSVGLayer({ items, editingId, setEditingId, updateText, deleteItem, drawing, selectedId, selectItem, startDrag, startResize }: {
  items: AnnotationItem[];
  editingId: string | null;
  setEditingId: (id: string | null) => void;
  updateText: (id: string, text: string) => void;
  deleteItem: (id: string) => void;
  drawing: DrawState | null;
  selectedId: string | null;
  selectItem: (id: string) => void;
  startDrag: (id: string, e: React.MouseEvent) => void;
  startResize: (id: string, handle: HandlePos, e: React.MouseEvent) => void;
}) {
  return (
    <>
      {items.map(ann => {
        const isSel = selectedId === ann.id;
        const isEditing = editingId === ann.id;

        // ── Text ──
        if (ann.type === 'text') {
          const w = ann.width || 200;
          const h = ann.height || Math.max(32, (ann.text || '').split('\n').length * 18 + 16);
          return (
            <g key={ann.id} style={{ transform: `translate(${ann.x}px, ${ann.y}px)` }}>
              {isEditing ? (
                <foreignObject x={0} y={0} width={w + 20} height={h + 60} style={{ overflow: 'visible' }}>
                  <textarea autoFocus defaultValue={ann.text}
                    onBlur={e => updateText(ann.id, e.currentTarget.value)}
                    onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.blur(); }}
                    style={{ width: w, minHeight: 60, padding: '8px 10px', border: '1.5px solid #2d72d2', borderRadius: 6, background: 'var(--ws-bg-elevated, #fff)', fontFamily: ANN_FONT, fontSize: 12, lineHeight: 1.5, color: 'var(--ws-text, #1d1d1f)', resize: 'vertical', outline: 'none', boxShadow: '0 2px 12px rgba(45,114,210,0.15)' }} />
                </foreignObject>
              ) : (
                <>
                  <g onClick={e => { e.stopPropagation(); selectItem(ann.id); }}
                    onDoubleClick={e => { e.stopPropagation(); setEditingId(ann.id); }}
                    onMouseDown={e => { e.stopPropagation(); startDrag(ann.id, e); }}
                    style={{ cursor: 'grab' }}>
                    <rect x={0} y={0} width={w} height={h} rx={6}
                      fill="var(--ws-bg-elevated, rgba(255,255,255,0.92))"
                      stroke={isSel ? '#2d72d2' : 'var(--ws-border, #e5e7eb)'} strokeWidth={isSel ? 1.5 : 1} />
                    {ann.text ? ann.text.split('\n').map((line, i) => (
                      <text key={i} x={10} y={20 + i * 18} fontSize={12} fill="var(--ws-text, #1d1d1f)" fontFamily={ANN_FONT}>{line}</text>
                    )) : (
                      <text x={10} y={20} fontSize={12} fill="var(--ws-text-quaternary, #c9d1d9)" fontFamily={ANN_FONT} fontStyle="italic">Double-click to edit…</text>
                    )}
                  </g>
                  {isSel && <SelectionHandles ann={{ ...ann, width: w, height: h }} onStartDrag={startDrag} onStartResize={startResize} />}
                </>
              )}
            </g>
          );
        }

        // ── Rect ──
        if (ann.type === 'rect') return (
          <g key={ann.id} style={{ transform: `translate(${ann.x}px, ${ann.y}px)` }}>
            <rect x={0} y={0} width={ann.width} height={ann.height} rx={4}
              fill={ann.fill || 'rgba(148,163,184,0.08)'} stroke={isSel ? '#2d72d2' : (ann.stroke || '#94a3b8')} strokeWidth={isSel ? 1.5 : 1.5} />
            {isEditing ? (
              <foreignObject x={4} y={4} width={ann.width - 8} height={ann.height - 8} style={{ overflow: 'visible' }}>
                <textarea autoFocus defaultValue={ann.text}
                  onBlur={e => updateText(ann.id, e.currentTarget.value)}
                  onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.blur(); }}
                  style={{ width: '100%', height: '100%', padding: '4px 6px', border: 'none', borderRadius: 2, background: 'transparent', fontFamily: ANN_FONT, fontSize: 12, lineHeight: 1.5, color: 'var(--ws-text, #1d1d1f)', resize: 'none', outline: 'none' }} />
              </foreignObject>
            ) : (
              <>
                <g onClick={e => { e.stopPropagation(); selectItem(ann.id); }}
                  onDoubleClick={e => { e.stopPropagation(); setEditingId(ann.id); }}
                  onMouseDown={e => { e.stopPropagation(); startDrag(ann.id, e); }}
                  style={{ cursor: 'grab' }}>
                  <rect x={0} y={0} width={ann.width} height={ann.height} fill="transparent" />
                  {ann.text ? ann.text.split('\n').map((line, i) => (
                    <text key={i} x={10} y={20 + i * 18} fontSize={12} fill="var(--ws-text, #1d1d1f)" fontFamily={ANN_FONT}>{line}</text>
                  )) : (
                    <text x={ann.width / 2} y={ann.height / 2 + 4} textAnchor="middle" fontSize={11} fill="var(--ws-text-quaternary, #c9d1d9)" fontFamily={ANN_FONT} fontStyle="italic">Double-click to edit…</text>
                  )}
                </g>
                {isSel && <SelectionHandles ann={ann} onStartDrag={startDrag} onStartResize={startResize} />}
              </>
            )}
          </g>
        );

        // ── Ellipse ──
        if (ann.type === 'ellipse') return (
          <g key={ann.id} style={{ transform: `translate(${ann.x}px, ${ann.y}px)` }}>
            <ellipse cx={ann.width / 2} cy={ann.height / 2} rx={ann.width / 2} ry={ann.height / 2}
              fill={ann.fill || 'rgba(148,163,184,0.08)'} stroke={isSel ? '#2d72d2' : (ann.stroke || '#94a3b8')} strokeWidth={1.5} />
            {isEditing ? (
              <foreignObject x={ann.width * 0.15} y={ann.height * 0.2} width={ann.width * 0.7} height={ann.height * 0.6} style={{ overflow: 'visible' }}>
                <textarea autoFocus defaultValue={ann.text}
                  onBlur={e => updateText(ann.id, e.currentTarget.value)}
                  onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.blur(); }}
                  style={{ width: '100%', height: '100%', padding: '4px 6px', border: 'none', borderRadius: 2, background: 'transparent', fontFamily: ANN_FONT, fontSize: 12, lineHeight: 1.5, color: 'var(--ws-text, #1d1d1f)', resize: 'none', outline: 'none' }} />
              </foreignObject>
            ) : (
              <>
                <g onClick={e => { e.stopPropagation(); selectItem(ann.id); }}
                  onDoubleClick={e => { e.stopPropagation(); setEditingId(ann.id); }}
                  onMouseDown={e => { e.stopPropagation(); startDrag(ann.id, e); }}
                  style={{ cursor: 'grab' }}>
                  <ellipse cx={ann.width / 2} cy={ann.height / 2} rx={ann.width / 2} ry={ann.height / 2} fill="transparent" />
                  {ann.text ? ann.text.split('\n').map((line, i) => (
                    <text key={i} x={ann.width / 2} y={ann.height * 0.35 + i * 18} textAnchor="middle" fontSize={12} fill="var(--ws-text, #1d1d1f)" fontFamily={ANN_FONT}>{line}</text>
                  )) : (
                    <text x={ann.width / 2} y={ann.height / 2 + 4} textAnchor="middle" fontSize={11} fill="var(--ws-text-quaternary, #c9d1d9)" fontFamily={ANN_FONT} fontStyle="italic">Double-click to edit…</text>
                  )}
                </g>
                {isSel && <SelectionHandles ann={ann} onStartDrag={startDrag} onStartResize={startResize} />}
              </>
            )}
          </g>
        );

        // ── Arrow ──
        if (ann.type === 'arrow' && ann.points.length >= 2) {
          const pts = ann.points;
          const last = pts[pts.length - 1], prev = pts[pts.length - 2];
          const { ax1, ay1, ax2, ay2 } = arrowHead(prev[0], prev[1], last[0], last[1]);
          const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0]},${p[1]}`).join(' ');
          return (
            <g key={ann.id}>
              <path d={d} fill="none" stroke={ann.stroke || '#94a3b8'} strokeWidth={1.5} strokeLinejoin="round" />
              <polygon points={`${last[0]},${last[1]} ${ax1},${ay1} ${ax2},${ay2}`} fill={ann.stroke || '#94a3b8'} />
            </g>
          );
        }

        // ── Freehand ──
        if (ann.type === 'freehand' && ann.points.length > 1) {
          const d = `M${ann.points[0][0]},${ann.points[0][1]} ${ann.points.slice(1).map(p => `L${p[0]},${p[1]}`).join(' ')}`;
          return <path key={ann.id} d={d} fill="none" stroke={ann.stroke || '#94a3b8'} strokeWidth={ann.strokeWidth || 2} strokeLinecap="round" strokeLinejoin="round" />;
        }

        return null;
      })}

      {/* Live preview */}
      {drawing && (() => {
        const d = drawing;
        const w = Math.abs(d.currentX - d.startX), h = Math.abs(d.currentY - d.startY);
        const x = Math.min(d.startX, d.currentX), y = Math.min(d.startY, d.currentY);

        if ((d.tool === 'rect' || d.tool === 'ellipse') && (w > 2 || h > 2)) {
          if (d.tool === 'rect') return <rect x={x} y={y} width={w} height={h} rx={4} fill="rgba(148,163,184,0.08)" stroke="#2d72d2" strokeWidth={1.5} strokeDasharray="4 3" />;
          return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} fill="rgba(148,163,184,0.08)" stroke="#2d72d2" strokeWidth={1.5} strokeDasharray="4 3" />;
        }

        if (d.tool === 'arrow' && d.points && d.points.length >= 1) {
          const pts = d.points;
          const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0]},${p[1]}`).join(' ') + ` L${d.currentX},${d.currentY}`;
          const lastPt = pts[pts.length - 1];
          const { ax1, ay1, ax2, ay2 } = arrowHead(lastPt[0], lastPt[1], d.currentX, d.currentY);
          return (
            <g>
              <path d={pathD} fill="none" stroke="#2d72d2" strokeWidth={1.5} strokeDasharray="4 3" strokeLinejoin="round" />
              <polygon points={`${d.currentX},${d.currentY} ${ax1},${ay1} ${ax2},${ay2}`} fill="#2d72d2" opacity={0.7} />
            </g>
          );
        }

        if (d.tool === 'freehand' && d.points && d.points.length > 1) {
          const path = `M${d.points[0][0]},${d.points[0][1]} ${d.points.slice(1).map(p => `L${p[0]},${p[1]}`).join(' ')}`;
          return <path d={path} fill="none" stroke="#2d72d2" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" opacity={0.7} />;
        }
        return null;
      })()}
    </>
  );
}

// ── HTML Overlay ───────────────────────────────────────────────────

export function AnnotationOverlay({ pickerOpen, active, tool, startTool, cursorPos, drawing }: {
  pickerOpen: boolean; active: boolean; tool: AnnotationTool;
  startTool: (t: AnnotationTool) => void;
  cursorPos: { x: number; y: number } | null; drawing: DrawState | null;
}) {
  const currentTool = TOOLS.find(t => t.id === tool);
  const hint = tool === 'text' ? 'Click to place text'
    : tool === 'arrow' ? (drawing ? 'Click to add points — right-click to finish' : 'Click to start arrow')
    : tool === 'freehand' ? 'Click & drag to draw'
    : (drawing ? 'Click to set second corner' : 'Click to set first corner');

  return (
    <>
      {pickerOpen && (
        <div style={{ position: 'absolute', top: 44, left: '50%', transform: 'translateX(-50%)', zIndex: 60, display: 'flex', flexDirection: 'column', padding: '4px 0', borderRadius: 10, background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)', boxShadow: '0 8px 30px rgba(0,0,0,0.14)', minWidth: 150 }}>
          <div style={{ padding: '6px 12px 4px', fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', letterSpacing: 0.3 }}>ANNOTATE</div>
          {TOOLS.map(t => (
            <button key={t.id} onClick={() => startTool(t.id)}
              style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '7px 12px', border: 'none', cursor: 'pointer', fontFamily: ANN_FONT, fontSize: 12.5, color: 'var(--ws-text, #1d1d1f)', textAlign: 'left', background: 'transparent' }}
              onMouseEnter={e => { e.currentTarget.style.background = 'var(--ws-bg-hover, #f3f4f6)'; }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}>
              <span style={{ width: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: 'var(--ws-text-tertiary, #8b949e)' }}>{t.icon}</span>
              {t.label}
            </button>
          ))}
        </div>
      )}

      {active && cursorPos && currentTool && (
        <div style={{ position: 'absolute', left: cursorPos.x, top: cursorPos.y, transform: 'translate(12px, 12px)', zIndex: 50, pointerEvents: 'none', display: 'flex', alignItems: 'center', gap: 6 }}>
          <div style={{ padding: '3px 8px', borderRadius: 5, fontSize: 10, fontWeight: 600, background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)', boxShadow: '0 2px 6px rgba(0,0,0,0.08)', color: 'var(--ws-text-secondary, #57606a)', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 4 }}>
            {currentTool.icon}
            {currentTool.label}
          </div>
        </div>
      )}

      {active && (
        <div style={{ position: 'absolute', top: 56, left: '50%', transform: 'translateX(-50%)', zIndex: 50, display: 'flex', alignItems: 'center', gap: 10, padding: '8px 18px', borderRadius: 10, background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)', boxShadow: '0 4px 16px rgba(0,0,0,0.1)', fontSize: 13, color: 'var(--ws-text, #1d1d1f)' }}>
          <span style={{ fontWeight: 600 }}>{hint}</span>
          <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>or press</span>
          <kbd style={{ padding: '2px 6px', borderRadius: 4, background: 'var(--ws-bg-hover, #f3f4f6)', border: '1px solid var(--ws-border, #e5e7eb)', fontSize: 11, fontWeight: 600, color: 'var(--ws-text-secondary, #57606a)', fontFamily: ANN_FONT }}>Esc</kbd>
          <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>to cancel</span>
        </div>
      )}
    </>
  );
}
