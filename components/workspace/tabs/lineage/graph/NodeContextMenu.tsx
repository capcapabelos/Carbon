'use client';

import React, { useRef, useEffect, useState, useCallback } from 'react';
import { renderIconByName, BP } from '@/components/workspace/tabs/modelmanager/objecttype';
import type { ColorGroup } from './ColorGroupEditor';

// ── Shared types ──

export interface NodeContextMenuProps {
  x: number;
  y: number;
  isPending: boolean;
  isCluster?: boolean;
  isLineageMode?: boolean;
  onClose: () => void;
  onRemove: () => void;
  onDismiss?: () => void;
  onMaterialize?: () => void;
  onCreateLink?: () => void;
  onCreateLinkType?: () => void;
  onShowLineage?: () => void;
  onExpandParents?: () => void;
  onExpandChildren?: () => void;
  onViewInModelManager?: () => void;
  lineageVisible?: boolean;
  hasParents?: boolean;
  hasChildren?: boolean;
  colorGroups?: ColorGroup[];
  currentColorGroupId?: string | null;
  onAssignColor?: (groupId: string | null) => void;
  onAddColorGroup?: () => void;
  onCreateColorAndAssign?: (name: string, color: string) => void;
}

export interface ArtifactContextMenuProps {
  x: number;
  y: number;
  artifactName: string;
  artifactType: string;
  onClose: () => void;
  onRemove: () => void;
  onExpandNodes?: () => void;
  colorGroups?: ColorGroup[];
  currentColorGroupId?: string | null;
  onAssignColor?: (groupId: string | null) => void;
  onAddColorGroup?: () => void;
  onCreateColorAndAssign?: (name: string, color: string) => void;
}

// ── Shared helpers ──

const menuBaseStyle: React.CSSProperties = {
  zIndex: 1000,
  width: 220,
  background: 'var(--ws-bg-elevated, #fff)',
  borderRadius: 10,
  border: '1px solid var(--ws-border, #e5e7eb)',
  boxShadow: '0 8px 30px var(--ws-shadow-heavy, rgba(0,0,0,0.12))',
  padding: '4px 0',
};

function useMenuPosition(ref: React.RefObject<HTMLDivElement | null>, x: number, y: number) {
  const [pos, setPos] = useState<{ left: number; top: number | 'auto'; bottom: number | 'auto' }>({ left: x, top: y, bottom: 'auto' });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;
    let adjustedLeft = x;
    let adjustedTop: number | 'auto' = y;
    let adjustedBottom: number | 'auto' = 'auto';
    if (x + rect.width > vw - margin) adjustedLeft = Math.max(margin, vw - rect.width - margin);
    if (y + rect.height > vh - margin) { adjustedTop = 'auto'; adjustedBottom = vh - y; }
    setPos({ left: adjustedLeft, top: adjustedTop, bottom: adjustedBottom });
  }, [x, y]);
  return pos;
}

function useOutsideClick(ref: React.RefObject<HTMLDivElement | null>, onClose: () => void) {
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [onClose]);
}

function getMenuStyle(pos: { left: number; top: number | 'auto'; bottom: number | 'auto' }): React.CSSProperties {
  return {
    position: 'fixed',
    left: pos.left,
    top: pos.top === 'auto' ? undefined : pos.top,
    bottom: pos.bottom === 'auto' ? undefined : pos.bottom,
    ...menuBaseStyle,
  };
}

const Item = ({ label, danger, muted, onClick, sub, icon, onClose }: {
  label: string; danger?: boolean; muted?: boolean; onClick?: () => void; sub?: boolean; icon?: React.ReactNode; onClose?: () => void;
}) => (
  <button onClick={() => { onClick?.(); if (!sub) onClose?.(); }}
    style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 14px', border: 'none', background: 'transparent', cursor: muted ? 'default' : 'pointer', fontFamily: 'inherit', fontSize: 12.5, color: danger ? '#ef4444' : muted ? 'var(--ws-text-quaternary, #c9d1d9)' : 'var(--ws-text, #1d1d1f)', textAlign: 'left', opacity: muted ? 0.6 : 1 }}
    onMouseEnter={e => { if (!muted) e.currentTarget.style.background = 'var(--ws-bg-hover, #f3f4f6)'; }}
    onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
    disabled={muted}>
    {icon}
    <span style={{ flex: 1 }}>{label}</span>
    {sub && <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" opacity={0.3}><path d="M3 2l4 3-4 3" /></svg>}
  </button>
);

const Div = () => <div style={{ height: 1, background: 'var(--ws-border, #e5e7eb)', margin: '4px 0' }} />;

// ═══════════════════════════════════════════════════════════════════
// COLOR POPOVER — Full color picker with gradient, name, hex/rgb
// ═══════════════════════════════════════════════════════════════════

const PRESET_COLORS = [
  '#ef4444', '#9c27b0', '#673ab7', '#3f51b5', '#2d72d2', '#1d1d1f',
  '#ff9800', '#e91e63', '#f06292', '#ce93d8', '#9fa8da', '#607d8b',
  '#4caf50', '#8bc34a', '#cddc39', '#ffc107', '#ff5722', '#795548',
  '#00bcd4', '#26a69a', '#66bb6a', '#ffca28', '#ffa726', '#bcaaa4',
];

function hsvToHex(h: number, s: number, v: number): string {
  const c = v * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  const toHex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!result) return { h: 210, s: 0.8, v: 0.82 };
  const r = parseInt(result[1], 16) / 255;
  const g = parseInt(result[2], 16) / 255;
  const b = parseInt(result[3], 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!result) return { r: 45, g: 114, b: 210 };
  return { r: parseInt(result[1], 16), g: parseInt(result[2], 16), b: parseInt(result[3], 16) };
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function ColorPopover({ anchorX, anchorY, colorGroups, currentColorGroupId, onAssignColor, onCreateColorAndAssign, onClose }: {
  anchorX: number;
  anchorY: number;
  colorGroups: ColorGroup[];
  currentColorGroupId: string | null;
  onAssignColor: (groupId: string | null) => void;
  onCreateColorAndAssign: (name: string, color: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const svAreaRef = useRef<HTMLDivElement>(null);
  const hueBarRef = useRef<HTMLDivElement>(null);

  const defaultColor = '#2D72D2';
  const nextIdx = colorGroups.length + 1;

  const [name, setName] = useState(`New color (${nextIdx})`);
  const [hsv, setHsv] = useState(() => hexToHsv(defaultColor));
  const [draggingSV, setDraggingSV] = useState(false);
  const [draggingHue, setDraggingHue] = useState(false);

  const hex = hsvToHex(hsv.h, hsv.s, hsv.v);
  const rgb = hexToRgb(hex);

  // Position popover
  const [pos, setPos] = useState({ left: anchorX, top: anchorY });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = anchorX;
    let top = anchorY;
    if (left + rect.width > vw - 8) left = Math.max(8, vw - rect.width - 8);
    if (top + rect.height > vh - 8) top = Math.max(8, vh - rect.height - 8);
    setPos({ left, top });
  }, [anchorX, anchorY]);

  // Outside click
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    // Delay to avoid closing from the triggering click
    const t = setTimeout(() => document.addEventListener('mousedown', h), 50);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', h); };
  }, [onClose]);

  // SV drag
  const handleSVMove = useCallback((clientX: number, clientY: number) => {
    const area = svAreaRef.current;
    if (!area) return;
    const rect = area.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    setHsv(prev => ({ ...prev, s, v }));
  }, []);

  const handleHueMove = useCallback((clientX: number) => {
    const bar = hueBarRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    const h = Math.max(0, Math.min(360, (clientX - rect.left) / rect.width * 360));
    setHsv(prev => ({ ...prev, h }));
  }, []);

  useEffect(() => {
    if (!draggingSV && !draggingHue) return;
    const handleMove = (e: MouseEvent) => {
      e.preventDefault();
      if (draggingSV) handleSVMove(e.clientX, e.clientY);
      if (draggingHue) handleHueMove(e.clientX);
    };
    const handleUp = () => { setDraggingSV(false); setDraggingHue(false); };
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
    return () => { document.removeEventListener('mousemove', handleMove); document.removeEventListener('mouseup', handleUp); };
  }, [draggingSV, draggingHue, handleSVMove, handleHueMove]);

  const handleHexChange = (val: string) => {
    const clean = val.replace(/[^a-fA-F0-9]/g, '').slice(0, 6);
    if (clean.length === 6) setHsv(hexToHsv(`#${clean}`));
  };

  const handleRgbChange = (channel: 'r' | 'g' | 'b', val: string) => {
    const num = Math.max(0, Math.min(255, parseInt(val) || 0));
    const cur = hexToRgb(hex);
    cur[channel] = num;
    setHsv(hexToHsv(rgbToHex(cur.r, cur.g, cur.b)));
  };

  const handleSave = () => {
    onCreateColorAndAssign(name, hex);
    onClose();
  };

  const popoverStyle: React.CSSProperties = {
    position: 'fixed',
    left: pos.left,
    top: pos.top,
    zIndex: 1100,
    width: 240,
    background: 'var(--ws-bg-elevated, #fff)',
    borderRadius: 12,
    border: '1px solid var(--ws-border, #e5e7eb)',
    boxShadow: '0 12px 40px var(--ws-shadow-heavy, rgba(0,0,0,0.18))',
    padding: 0,
    overflow: 'hidden',
  };

  const pureHueHex = hsvToHex(hsv.h, 1, 1);

  return (
    <div ref={ref} style={popoverStyle}>
      {/* ── Create new color ── */}
      <div style={{ padding: '14px 14px 0' }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ws-text, #1d1d1f)', marginBottom: 8 }}>Create new color</div>
        {/* Name input */}
        <input
          value={name}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') handleSave(); }}
          style={{
            width: '100%', boxSizing: 'border-box', padding: '7px 10px', borderRadius: 6,
            border: '1.5px solid #2d72d2', background: 'var(--ws-bg-elevated, #fff)',
            fontSize: 13, fontFamily: 'inherit', fontWeight: 500, color: 'var(--ws-text, #1d1d1f)',
            outline: 'none', marginBottom: 10,
          }}
        />
        {/* SV gradient area */}
        <div
          ref={svAreaRef}
          onMouseDown={e => { e.preventDefault(); setDraggingSV(true); handleSVMove(e.clientX, e.clientY); }}
          style={{
            width: '100%', height: 130, borderRadius: 6, cursor: 'crosshair', position: 'relative',
            background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${pureHueHex})`,
            marginBottom: 8,
          }}
        >
          {/* Selector circle */}
          <div style={{
            position: 'absolute',
            left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`,
            width: 14, height: 14, borderRadius: '50%',
            border: '2.5px solid white', boxShadow: '0 1px 4px rgba(0,0,0,0.3)',
            transform: 'translate(-50%, -50%)', pointerEvents: 'none',
            background: hex,
          }} />
        </div>
        {/* Hue bar */}
        <div
          ref={hueBarRef}
          onMouseDown={e => { e.preventDefault(); setDraggingHue(true); handleHueMove(e.clientX); }}
          style={{
            width: '100%', height: 14, borderRadius: 7, cursor: 'pointer', position: 'relative',
            background: 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)',
            marginBottom: 10,
          }}
        >
          <div style={{
            position: 'absolute',
            left: `${(hsv.h / 360) * 100}%`, top: '50%',
            width: 16, height: 16, borderRadius: '50%',
            border: '2.5px solid white', boxShadow: '0 1px 4px rgba(0,0,0,0.3)',
            transform: 'translate(-50%, -50%)', pointerEvents: 'none',
            background: pureHueHex,
          }} />
        </div>
        {/* Hex + RGB inputs */}
        <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
          <div style={{ flex: 1.5 }}>
            <input
              value={hex.replace('#', '').toUpperCase()}
              onChange={e => handleHexChange(e.target.value)}
              maxLength={6}
              style={{
                width: '100%', boxSizing: 'border-box', padding: '5px 6px', borderRadius: 5,
                border: '1px solid var(--ws-border, #e5e7eb)', fontSize: 11, fontFamily: 'monospace',
                color: 'var(--ws-text, #1d1d1f)', background: 'var(--ws-bg-elevated, #fff)', outline: 'none', textAlign: 'center',
              }}
            />
            <div style={{ fontSize: 9, color: 'var(--ws-text-tertiary, #8b949e)', textAlign: 'center', marginTop: 2 }}>Hex</div>
          </div>
          {(['r', 'g', 'b'] as const).map(ch => (
            <div key={ch} style={{ flex: 1 }}>
              <input
                value={rgb[ch]}
                onChange={e => handleRgbChange(ch, e.target.value)}
                type="number" min={0} max={255}
                style={{
                  width: '100%', boxSizing: 'border-box', padding: '5px 4px', borderRadius: 5,
                  border: '1px solid var(--ws-border, #e5e7eb)', fontSize: 11, fontFamily: 'monospace',
                  color: 'var(--ws-text, #1d1d1f)', background: 'var(--ws-bg-elevated, #fff)', outline: 'none', textAlign: 'center',
                }}
              />
              <div style={{ fontSize: 9, color: 'var(--ws-text-tertiary, #8b949e)', textAlign: 'center', marginTop: 2 }}>{ch.toUpperCase()}</div>
            </div>
          ))}
        </div>
        {/* Preset swatches */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 10 }}>
          {PRESET_COLORS.map(c => (
            <div key={c}
              onClick={() => setHsv(hexToHsv(c))}
              style={{
                width: 20, height: 20, borderRadius: 4, background: c, cursor: 'pointer',
                border: hex.toLowerCase() === c.toLowerCase() ? '2px solid var(--ws-text, #1d1d1f)' : '1px solid rgba(0,0,0,0.08)',
                boxShadow: hex.toLowerCase() === c.toLowerCase() ? '0 0 0 1px white inset' : 'none',
                transition: 'transform 0.1s',
              }}
              onMouseEnter={e => (e.currentTarget.style.transform = 'scale(1.15)')}
              onMouseLeave={e => (e.currentTarget.style.transform = 'scale(1)')}
            />
          ))}
        </div>
        {/* Save button */}
        <button onClick={handleSave} style={{
          width: '100%', padding: '8px 0', borderRadius: 8, border: '1px solid var(--ws-border, #e5e7eb)',
          background: 'var(--ws-bg-elevated, #fff)', fontSize: 13, fontWeight: 600,
          color: 'var(--ws-text, #1d1d1f)', cursor: 'pointer', fontFamily: 'inherit',
          transition: 'background 0.1s, border-color 0.1s',
        }}
          onMouseEnter={e => { e.currentTarget.style.background = 'var(--ws-bg-hover, #f3f4f6)'; e.currentTarget.style.borderColor = '#2d72d2'; }}
          onMouseLeave={e => { e.currentTarget.style.background = 'var(--ws-bg-elevated, #fff)'; e.currentTarget.style.borderColor = 'var(--ws-border, #e5e7eb)'; }}
        >
          Save
        </button>
      </div>

      {/* ── Add to existing group ── */}
      {colorGroups.length > 0 && (
        <div style={{ padding: '12px 14px 0' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ws-text, #1d1d1f)', marginBottom: 8 }}>Add to existing group</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 }}>
            {colorGroups.map(g => {
              const isActive = currentColorGroupId === g.id;
              return (
                <button key={g.id}
                  onClick={() => { onAssignColor(isActive ? null : g.id); onClose(); }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 10px',
                    borderRadius: 8, border: `1.5px solid ${isActive ? g.color : 'transparent'}`,
                    background: isActive ? `${g.color}14` : `${g.color}18`,
                    cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 600,
                    color: g.color, textAlign: 'left',
                    transition: 'border-color 0.12s',
                  }}
                  onMouseEnter={e => { if (!isActive) e.currentTarget.style.borderColor = `${g.color}60`; }}
                  onMouseLeave={e => { if (!isActive) e.currentTarget.style.borderColor = 'transparent'; }}
                >
                  <span style={{ flex: 1 }}>{g.name}</span>
                  {isActive ? (
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={g.color} strokeWidth="2"><path d="M3 8l3.5 3.5L13 5" /></svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={g.color} strokeWidth="1.5"><circle cx="8" cy="8" r="6" /><path d="M8 5.5v5M5.5 8h5" /></svg>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Clear colors ── */}
      {currentColorGroupId && (
        <div style={{ borderTop: '1px solid var(--ws-border, #e5e7eb)' }}>
          <button onClick={() => { onAssignColor(null); onClose(); }}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '10px 14px',
              border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
              fontSize: 12, color: 'var(--ws-text-secondary, #57606a)', textAlign: 'left',
            }}
            onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, #f3f4f6)')}
            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="6" /><path d="M5 8h6" /></svg>
            Clear colors
          </button>
        </div>
      )}

      {/* Bottom padding */}
      <div style={{ height: 8 }} />
    </div>
  );
}

// ── Color Item — droplet icon that opens the color popover ──

function ColorItem({ colorGroups, currentColorGroupId, onAssignColor, onCreateColorAndAssign, menuX, menuY }: {
  colorGroups?: ColorGroup[];
  currentColorGroupId?: string | null;
  onAssignColor?: (groupId: string | null) => void;
  onCreateColorAndAssign?: (name: string, color: string) => void;
  menuX: number;
  menuY: number;
}) {
  const [showPopover, setShowPopover] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);

  if (!colorGroups || !onAssignColor || !onCreateColorAndAssign) return null;

  // Get current group color for the icon tint
  const currentGroup = currentColorGroupId ? colorGroups.find(g => g.id === currentColorGroupId) : null;
  const iconColor = currentGroup ? currentGroup.color : '#5C7080';

  return (
    <>
      <button ref={btnRef}
        onClick={e => { e.stopPropagation(); setShowPopover(prev => !prev); }}
        style={{
          display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 14px',
          border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
          fontSize: 12.5, color: 'var(--ws-text, #1d1d1f)', textAlign: 'left',
        }}
        onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, #f3f4f6)')}
        onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
      >
        {/* Droplet icon (BP tint) */}
        <svg width="14" height="14" viewBox="0 0 16 16" fill={iconColor}>
          {(BP['tint'] || BP['cube']).map((d: string, i: number) => <path key={i} d={d} fillRule="evenodd" />)}
        </svg>
        <span style={{ flex: 1 }}>Color node…</span>
        {currentGroup && (
          <span style={{ width: 10, height: 10, borderRadius: 3, background: currentGroup.color, flexShrink: 0 }} />
        )}
      </button>
      {showPopover && (() => {
        // Position popover to the right of the menu
        const popX = menuX + 225;
        const popY = menuY;
        return (
          <ColorPopover
            anchorX={popX}
            anchorY={popY}
            colorGroups={colorGroups}
            currentColorGroupId={currentColorGroupId || null}
            onAssignColor={onAssignColor}
            onCreateColorAndAssign={onCreateColorAndAssign}
            onClose={() => setShowPopover(false)}
          />
        );
      })()}
    </>
  );
}

// ═══════════════════════════════════════════════════════════════════
// NODE CONTEXT MENU
// ═══════════════════════════════════════════════════════════════════

export default function NodeContextMenu({ x, y, isPending, isCluster, isLineageMode, onClose, onRemove, onDismiss, onMaterialize, onCreateLink, onCreateLinkType, onShowLineage, onExpandParents, onExpandChildren, onViewInModelManager, lineageVisible, hasParents, hasChildren, colorGroups, currentColorGroupId, onAssignColor, onAddColorGroup, onCreateColorAndAssign }: NodeContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = useMenuPosition(ref, x, y);
  useOutsideClick(ref, onClose);

  if (isLineageMode) {
    return (
      <div ref={ref} style={getMenuStyle(pos)}>
        <div style={{ padding: '6px 14px 4px', fontSize: 10, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', letterSpacing: 0.5, textTransform: 'uppercase' }}>Data Lineage</div>
        {hasParents && <Item label="Expand parents" onClick={onExpandParents} onClose={onClose} icon={renderIconByName('arrow-left', 14, '#2d72d2')} />}
        {hasChildren && <Item label="Expand children" onClick={onExpandChildren} onClose={onClose} icon={renderIconByName('arrow-right', 14, '#2d72d2')} />}
        <Div />
        <Item label="View in Ontology Manager" onClick={onViewInModelManager} onClose={onClose} icon={renderIconByName('eye-open', 14, 'var(--ws-text-secondary, #57606a)')} />
        <ColorItem colorGroups={colorGroups} currentColorGroupId={currentColorGroupId} onAssignColor={onAssignColor} onCreateColorAndAssign={onCreateColorAndAssign} menuX={pos.left} menuY={typeof pos.top === 'number' ? pos.top : 100} />
        <Div />
        <Item label="Exit lineage view" onClick={onShowLineage} onClose={onClose} icon={renderIconByName('data-lineage', 14, '#ef4444')} />
        <Item label="Remove node" danger onClick={onRemove} onClose={onClose} />
      </div>
    );
  }

  if (isPending) {
    return (
      <div ref={ref} style={getMenuStyle(pos)}>
        <div style={{ padding: '8px 14px 4px', fontSize: 10, fontWeight: 600, color: '#d97706', letterSpacing: 0.5 }}>PENDING LINK TARGET</div>
        <Item label="Materialize as real object…" onClick={onMaterialize} onClose={onClose} />
        <Div /><Item label="View AI reasoning" muted onClose={onClose} /><Item label="Search for matching object" muted onClose={onClose} /><Div />
        <Item label="Dismiss pending link" danger onClick={onDismiss} onClose={onClose} />
        <Item label="Remove from graph" onClick={onRemove} onClose={onClose} />
      </div>
    );
  }

  if (isCluster) {
    return (
      <div ref={ref} style={getMenuStyle(pos)}>
        <Item label={lineageVisible ? 'Exit lineage view' : 'View data lineage'} onClick={onShowLineage} onClose={onClose} icon={renderIconByName('data-lineage', 14, '#2d72d2')} />
        <Div />
        <Item label="Create Link Type" onClick={onCreateLinkType} onClose={onClose} icon={renderIconByName('new-link', 14, '#2d72d2')} />
        <Div />
        <Item label="Expand objects" muted sub onClose={onClose} /><Item label="Search Around" muted sub onClose={onClose} /><Div />
        <Item label="Remove from graph" danger onClick={onRemove} onClose={onClose} />
      </div>
    );
  }

  return (
    <div ref={ref} style={getMenuStyle(pos)}>
      <Item label={lineageVisible ? 'Exit lineage view' : 'View data lineage'} onClick={onShowLineage} onClose={onClose} icon={renderIconByName('data-lineage', 14, lineageVisible ? '#ef4444' : '#2d72d2')} />
      <Div />
      <Item label="Create a Link" onClick={onCreateLink} onClose={onClose} icon={renderIconByName('link', 14, '#2d72d2')} />
      <Div />
      <Item label="Search Around" sub onClose={onClose} /><Item label="Actions" sub onClose={onClose} /><Item label="Open linked events" sub onClose={onClose} /><Item label="Open linked series" sub onClose={onClose} /><Div />
      <Item label="Edit styling" onClose={onClose} /><Item label="Reorder" sub onClose={onClose} /><Item label="Move to layer" sub onClose={onClose} /><Div />
      <Item label="Selection" sub onClose={onClose} /><Item label="Filter to selection" onClose={onClose} /><Div />
      <Item label="Copy" sub onClose={onClose} /><Item label="Open in…" onClose={onClose} /><Div />
      <Item label="Remove node" danger onClick={onRemove} onClose={onClose} />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// ARTIFACT CONTEXT MENU
// ═══════════════════════════════════════════════════════════════════

export function ArtifactContextMenu({ x, y, artifactName, artifactType, onClose, onRemove, onExpandNodes, colorGroups, currentColorGroupId, onAssignColor, onAddColorGroup, onCreateColorAndAssign }: ArtifactContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = useMenuPosition(ref, x, y);
  useOutsideClick(ref, onClose);

  const ARTIFACT_TYPE_LABELS: Record<string, string> = {
    credential: 'Source', sync: 'Sync', dataset: 'Dataset', mapping: 'Mapping',
    link_type: 'Link Type', object_type: 'Object Type',
    media_set: 'Media Set', unstructured_dataset: 'Unstructured Dataset', table_export: 'Table Export',
  };
  // Humanise any unmapped type (e.g. training_run → "Training Run") instead of
  // silently mislabelling it "Object Type".
  const typeLabel = ARTIFACT_TYPE_LABELS[artifactType]
    || artifactType.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

  return (
    <div ref={ref} style={getMenuStyle(pos)}>
      <div style={{ padding: '6px 14px 4px', fontSize: 10, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', letterSpacing: 0.5, textTransform: 'uppercase' }}>{typeLabel}</div>
      <div style={{ padding: '2px 14px 6px', fontSize: 12, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{artifactName}</div>
      <Div />
      <ColorItem colorGroups={colorGroups} currentColorGroupId={currentColorGroupId} onAssignColor={onAssignColor} onCreateColorAndAssign={onCreateColorAndAssign} menuX={pos.left} menuY={typeof pos.top === 'number' ? pos.top : 100} />
      <Div />
      {onExpandNodes && <Item label="Expand nodes" onClick={onExpandNodes} onClose={onClose} icon={renderIconByName('expand-all', 14, '#2d72d2')} />}
      <Item label="Remove artifact" danger onClick={onRemove} onClose={onClose} />
    </div>
  );
}
