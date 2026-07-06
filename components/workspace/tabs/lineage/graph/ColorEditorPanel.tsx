// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/lineage/graph/ColorEditorPanel.tsx
// Full color editor — name + SV square + hue slider + hex/RGB inputs
// + preset palette. Used to create a new color group or edit an
// existing one, in place of the simple swatch popover.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import styles from './graph.module.css';

export const PALETTE = [
  '#2d72d2', '#2196f3', '#00bcd4', '#009688',
  '#4caf50', '#8bc34a', '#cddc39', '#ffc107',
  '#ff9800', '#ff5722', '#e91e63', '#9c27b0',
  '#673ab7', '#3f51b5', '#795548', '#607d8b',
  '#ef4444', '#f97316', '#eab308', '#22c55e',
  '#06b6d4', '#8b5cf6', '#ec4899', '#1d1d1f',
];

// ── Color math ──

interface Rgb { r: number; g: number; b: number; }
interface Hsv { h: number; s: number; v: number; }

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

function hsvToRgb(h: number, s: number, v: number): Rgb {
  const c = v * s;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) { r = c; g = x; }
  else if (hp < 2) { r = x; g = c; }
  else if (hp < 3) { g = c; b = x; }
  else if (hp < 4) { g = x; b = c; }
  else if (hp < 5) { r = x; b = c; }
  else { r = c; b = x; }
  const m = v - c;
  return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
}

function rgbToHsv(r: number, g: number, b: number): Hsv {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = h * 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

function rgbToHex({ r, g, b }: Rgb): string {
  return [r, g, b].map(x => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function hexToRgb(hex: string): Rgb | null {
  let h = hex.replace('#', '').trim();
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}

const HUE_GRADIENT = 'linear-gradient(to right, #f00 0%, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00 100%)';

// ── Component ──

interface Props {
  mode: 'create' | 'edit';
  initialName: string;
  initialColor: string;
  onSave: (name: string, color: string) => void;
  onCancel: () => void;
  /** Edit mode only — removes the color group. Omit to hide Delete. */
  onDelete?: () => void;
}

export default function ColorEditorPanel({ mode, initialName, initialColor, onSave, onCancel, onDelete }: Props) {
  const initRgb = hexToRgb(initialColor) || { r: 45, g: 114, b: 210 };
  const [name, setName] = useState(initialName);
  const [hsv, setHsv] = useState<Hsv>(() => rgbToHsv(initRgb.r, initRgb.g, initRgb.b));

  const rgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
  const hex = rgbToHex(rgb);
  const cssColor = `#${hex}`;

  const svRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef<null | 'sv' | 'hue'>(null);

  // Keep hex field editable without fighting derived value while focused
  const [hexText, setHexText] = useState(hex);
  const hexFocused = useRef(false);
  useEffect(() => { if (!hexFocused.current) setHexText(hex); }, [hex]);

  const updateSv = useCallback((clientX: number, clientY: number) => {
    const el = svRef.current; if (!el) return;
    const rect = el.getBoundingClientRect();
    const s = clamp((clientX - rect.left) / rect.width, 0, 1);
    const v = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
    setHsv(prev => ({ ...prev, s, v }));
  }, []);

  const updateHue = useCallback((clientX: number) => {
    const el = hueRef.current; if (!el) return;
    const rect = el.getBoundingClientRect();
    const h = clamp((clientX - rect.left) / rect.width, 0, 1) * 360;
    setHsv(prev => ({ ...prev, h }));
  }, []);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (draggingRef.current === 'sv') updateSv(e.clientX, e.clientY);
      else if (draggingRef.current === 'hue') updateHue(e.clientX);
    };
    const up = () => { draggingRef.current = null; };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [updateSv, updateHue]);

  const setFromRgb = useCallback((next: Rgb) => {
    const h = rgbToHsv(next.r, next.g, next.b);
    // Preserve hue for grayscale so the hue slider doesn't snap to red
    setHsv(prev => ({ h: h.s === 0 ? prev.h : h.h, s: h.s, v: h.v }));
  }, []);

  const onHexChange = (val: string) => {
    setHexText(val.replace('#', ''));
    const c = hexToRgb(val);
    if (c) setFromRgb(c);
  };

  const onRgbChange = (ch: keyof Rgb, val: string) => {
    const n = parseInt(val, 10);
    if (Number.isNaN(n)) return;
    setFromRgb({ ...rgb, [ch]: clamp(n, 0, 255) });
  };

  const hueColor = `#${rgbToHex(hsvToRgb(hsv.h, 1, 1))}`;

  return (
    <div className={styles.colorEditor} onKeyDown={e => { if (e.key === 'Escape') onCancel(); }}>
      <div className={styles.colorEditorTitle}>{mode === 'create' ? 'Create new color' : 'Edit color'}</div>

      <input
        className={styles.colorEditorName}
        value={name}
        onChange={e => setName(e.target.value)}
        placeholder="Color name"
        autoFocus
      />

      {/* SV square */}
      <div
        ref={svRef}
        className={styles.colorEditorSv}
        style={{
          backgroundColor: hueColor,
          backgroundImage: 'linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, rgba(255,255,255,0))',
        }}
        onPointerDown={e => { draggingRef.current = 'sv'; updateSv(e.clientX, e.clientY); }}
      >
        <div
          className={styles.colorEditorSvHandle}
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: cssColor }}
        />
      </div>

      {/* Hue slider + preview */}
      <div className={styles.colorEditorHueRow}>
        <div
          ref={hueRef}
          className={styles.colorEditorHue}
          style={{ backgroundImage: HUE_GRADIENT }}
          onPointerDown={e => { draggingRef.current = 'hue'; updateHue(e.clientX); }}
        >
          <div className={styles.colorEditorHueHandle} style={{ left: `${(hsv.h / 360) * 100}%` }} />
        </div>
        <div className={styles.colorEditorPreview} style={{ background: cssColor }} />
      </div>

      {/* Hex + RGB inputs */}
      <div className={styles.colorEditorInputs}>
        <div className={styles.colorEditorField} style={{ flex: 1.7 }}>
          <input
            className={styles.colorEditorInput}
            value={hexText}
            onChange={e => onHexChange(e.target.value)}
            onFocus={() => { hexFocused.current = true; }}
            onBlur={() => { hexFocused.current = false; setHexText(hex); }}
            maxLength={7}
          />
          <span className={styles.colorEditorInputLabel}>Hex</span>
        </div>
        {(['r', 'g', 'b'] as const).map(ch => (
          <div key={ch} className={styles.colorEditorField}>
            <input
              className={styles.colorEditorInput}
              type="number"
              min={0}
              max={255}
              value={rgb[ch]}
              onChange={e => onRgbChange(ch, e.target.value)}
            />
            <span className={styles.colorEditorInputLabel}>{ch.toUpperCase()}</span>
          </div>
        ))}
      </div>

      {/* Preset palette */}
      <div className={styles.colorEditorPresets}>
        {PALETTE.map(c => {
          const selected = c.toLowerCase() === cssColor.toLowerCase();
          return (
            <button
              key={c}
              type="button"
              className={`${styles.colorEditorPreset} ${selected ? styles.colorEditorPresetSelected : ''}`}
              style={{ background: c }}
              onClick={() => { const rc = hexToRgb(c); if (rc) setFromRgb(rc); }}
            />
          );
        })}
      </div>

      <div className={styles.colorEditorActions}>
        <button
          type="button"
          className={`${styles.colorEditorBtn} ${styles.colorEditorBtnSave}`}
          onClick={() => onSave(name.trim() || 'New color', cssColor)}
        >
          Save
        </button>
        {mode === 'edit' && onDelete && (
          <button
            type="button"
            className={`${styles.colorEditorBtn} ${styles.colorEditorBtnDelete}`}
            onClick={onDelete}
          >
            Delete
          </button>
        )}
        <button
          type="button"
          className={`${styles.colorEditorBtn} ${styles.colorEditorBtnCancel}`}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
