// ═══════════════════════════════════════════════════════════════════
// TimeSchedulePicker.tsx — the "At a specific time" trigger config.
//
// Shown in the "When to build" section when trigger === 'time'. Lets the user
// pick a recurrence (Run every N Hour/Day/Week/Month), an exact time (HH:MM
// AM/PM), and an international timezone. The machine's timezone is auto-detected
// (Intl) and pre-selected, but fully changeable via a searchable picker.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';

export type TimeUnit = 'Hour' | 'Day' | 'Week' | 'Month';
export interface TimeScheduleConfig {
  every: number;
  unit: TimeUnit;
  hour: number;        // 1-12
  minute: number;      // 0-59
  meridiem: 'AM' | 'PM';
  timezone: string;    // IANA id, e.g. 'Europe/Madrid'
}

const BLUE = '#2d72d2';

// Curated global timezone list (IANA ids) spanning the major offsets. City
// label + localized long name + abbreviation/offset are derived at runtime.
const TZ_IDS = [
  'Pacific/Pago_Pago', 'Pacific/Honolulu', 'Pacific/Marquesas', 'America/Anchorage',
  'America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/Mexico_City',
  'America/New_York', 'America/Bogota', 'America/Caracas', 'America/Sao_Paulo',
  'America/Argentina/Buenos_Aires', 'Atlantic/Azores', 'UTC', 'Europe/London',
  'Europe/Madrid', 'Europe/Paris', 'Europe/Berlin', 'Africa/Lagos',
  'Europe/Athens', 'Africa/Cairo', 'Europe/Moscow', 'Asia/Dubai',
  'Asia/Karachi', 'Asia/Kolkata', 'Asia/Dhaka', 'Asia/Bangkok',
  'Asia/Shanghai', 'Asia/Singapore', 'Asia/Tokyo', 'Asia/Seoul',
  'Australia/Sydney', 'Pacific/Auckland',
];

function detectTimezone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}
const LOCALE = (typeof navigator !== 'undefined' && navigator.language) || 'en';

function cityOf(id: string): string {
  return id.split('/').pop()!.replace(/_/g, ' ');
}

function partsToUTC(parts: Intl.DateTimeFormatPart[]): number {
  const m: Record<string, string> = {};
  for (const p of parts) if (p.type !== 'literal') m[p.type] = p.value;
  return Date.UTC(+m.year, +m.month - 1, +m.day, (+m.hour) % 24, +m.minute, +m.second);
}

function tzOffsetMinutes(tz: string, date: Date): number {
  const opts: Intl.DateTimeFormatOptions = { hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' };
  try {
    const utc = partsToUTC(new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' }).formatToParts(date));
    const local = partsToUTC(new Intl.DateTimeFormat('en-US', { ...opts, timeZone: tz }).formatToParts(date));
    return Math.round((local - utc) / 60000);
  } catch { return 0; }
}

function offsetLabel(min: number): string {
  const sign = min < 0 ? '-' : '+';
  const abs = Math.abs(min);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

function tzName(tz: string, date: Date, type: 'short' | 'long'): string {
  try {
    return new Intl.DateTimeFormat(LOCALE, { timeZone: tz, timeZoneName: type })
      .formatToParts(date).find(p => p.type === 'timeZoneName')?.value || '';
  } catch { return ''; }
}

export default function TimeSchedulePicker({ value, onChange }: { value: TimeScheduleConfig; onChange: (v: TimeScheduleConfig) => void }) {
  const [tzOpen, setTzOpen] = useState(false);
  const [tzSearch, setTzSearch] = useState('');
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const tzBtnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // A single "now" for all offset/name computations this render.
  const now = useMemo(() => new Date(), [value.timezone, tzOpen]);
  const current = useMemo(detectTimezone, []);

  const set = (patch: Partial<TimeScheduleConfig>) => onChange({ ...value, ...patch });

  // Build the row models (city/long/short/offset), current tz pinned first.
  const rows = useMemo(() => {
    const ids = Array.from(new Set([current, 'UTC', ...TZ_IDS]));
    return ids.map(id => {
      const off = tzOffsetMinutes(id, now);
      return { id, city: cityOf(id), long: tzName(id, now, 'long'), short: tzName(id, now, 'short') || offsetLabel(off).replace(':00', '').replace('+0', '+').replace('-0', '-'), off, isCurrent: id === current };
    });
  }, [current, now]);

  const filteredRows = useMemo(() => {
    const q = tzSearch.trim().toLowerCase();
    const base = q
      ? rows.filter(r => r.city.toLowerCase().includes(q) || r.long.toLowerCase().includes(q) || r.short.toLowerCase().includes(q) || r.id.toLowerCase().includes(q))
      : rows;
    // pin current + UTC, then the rest sorted west→east by offset
    const pinned = base.filter(r => r.isCurrent || r.id === 'UTC');
    const rest = base.filter(r => !r.isCurrent && r.id !== 'UTC').sort((a, b) => a.off - b.off);
    return [...pinned, ...rest];
  }, [rows, tzSearch]);

  const selected = useMemo(() => {
    const off = tzOffsetMinutes(value.timezone, now);
    return { city: cityOf(value.timezone), short: tzName(value.timezone, now, 'short') || offsetLabel(off), offset: offsetLabel(off) };
  }, [value.timezone, now]);

  // Close the tz panel on outside click.
  useEffect(() => {
    if (!tzOpen) return;
    const h = (e: MouseEvent) => {
      if (panelRef.current?.contains(e.target as Node) || tzBtnRef.current?.contains(e.target as Node)) return;
      setTzOpen(false);
    };
    const t = setTimeout(() => document.addEventListener('mousedown', h), 40);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', h); };
  }, [tzOpen]);

  const openTz = () => { setAnchorRect(tzBtnRef.current?.getBoundingClientRect() || null); setTzSearch(''); setTzOpen(true); };

  const fieldBox: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', border: '1px solid var(--ws-border, #cbd5e1)', borderRadius: 6, background: 'var(--ws-bg-elevated, #fff)', height: 30 };
  const numInput: React.CSSProperties = { width: 42, border: 'none', background: 'transparent', textAlign: 'center', fontSize: 13, color: 'var(--ws-text, #1d1d1f)', outline: 'none', fontFamily: 'inherit' };
  const rowLabel: React.CSSProperties = { fontSize: 12.5, color: 'var(--ws-text-secondary, #5c7080)', width: 64, flexShrink: 0 };

  const summaryMin = String(value.minute).padStart(2, '0');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Summary line */}
      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)' }}>
        At {value.hour}:{summaryMin}{value.meridiem.toLowerCase()} ({value.timezone})
      </div>

      {/* Run every N [unit] */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={rowLabel}>Run every</span>
        <div style={fieldBox}>
          <input
            type="number" min={1} value={value.every}
            onChange={e => set({ every: Math.max(1, parseInt(e.target.value || '1', 10) || 1) })}
            style={numInput}
          />
        </div>
        <div style={{ position: 'relative', flex: 1 }}>
          <select
            value={value.unit}
            onChange={e => set({ unit: e.target.value as TimeUnit })}
            style={{ width: '100%', appearance: 'none', WebkitAppearance: 'none', height: 30, padding: '0 28px 0 10px', border: '1px solid var(--ws-border, #cbd5e1)', borderRadius: 6, background: 'var(--ws-bg-elevated, #fff)', fontSize: 13, color: 'var(--ws-text, #1d1d1f)', cursor: 'pointer' }}
          >
            {(['Hour', 'Day', 'Week', 'Month'] as TimeUnit[]).map(u => <option key={u} value={u}>{u}</option>)}
          </select>
          <span style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5"><path d="M4 6l4 4 4-4" /></svg>
          </span>
        </div>
      </div>

      {/* At HH : MM [AM/PM] */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={rowLabel}>At</span>
        <div style={fieldBox}>
          <input type="number" min={1} max={12} value={value.hour}
            onChange={e => { const h = parseInt(e.target.value || '12', 10); set({ hour: Math.min(12, Math.max(1, isNaN(h) ? 12 : h)) }); }}
            style={numInput} />
          <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>:</span>
          <input type="number" min={0} max={59} value={value.minute}
            onChange={e => { const m = parseInt(e.target.value || '0', 10); set({ minute: Math.min(59, Math.max(0, isNaN(m) ? 0 : m)) }); }}
            style={numInput} />
        </div>
        {/* AM/PM stepper */}
        <div style={{ ...fieldBox, padding: '0 4px 0 10px', gap: 6 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)', width: 22 }}>{value.meridiem}</span>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <button onClick={() => set({ meridiem: value.meridiem === 'AM' ? 'PM' : 'AM' })} style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, height: 12, color: 'var(--ws-text-tertiary, #8b949e)' }} aria-label="AM/PM up">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 10l4-4 4 4" /></svg>
            </button>
            <button onClick={() => set({ meridiem: value.meridiem === 'AM' ? 'PM' : 'AM' })} style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, height: 12, color: 'var(--ws-text-tertiary, #8b949e)' }} aria-label="AM/PM down">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6l4 4 4-4" /></svg>
            </button>
          </div>
        </div>
      </div>

      {/* Timezone selector */}
      <div style={{ paddingLeft: 74 }}>
        <button
          ref={tzBtnRef}
          onClick={() => (tzOpen ? setTzOpen(false) : openTz())}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 30, padding: '0 10px', border: '1px solid var(--ws-border, #cbd5e1)', borderRadius: 6, background: 'var(--ws-bg-elevated, #fff)', fontSize: 13, color: 'var(--ws-text, #1d1d1f)', cursor: 'pointer' }}
        >
          {selected.city} ({selected.short}) {selected.offset}
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5"><path d="M4 6l4 4 4-4" /></svg>
        </button>
      </div>

      {/* Timezone dropdown — opens UPWARD (anchored above the button) and is
          clamped to the viewport so it never collides with the screen edges.
          position:fixed so the sidebar's overflow doesn't clip it. */}
      {tzOpen && anchorRect && (() => {
        const PANEL_W = 340, GAP = 6, M = 8;
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
        const left = Math.max(M, Math.min(anchorRect.left, vw - PANEL_W - M));
        const bottom = vh - anchorRect.top + GAP;          // grow upward from above the button
        const maxHeight = Math.min(360, Math.max(160, anchorRect.top - M - GAP));
        return (
        <div
          ref={panelRef}
          style={{ position: 'fixed', left, bottom, width: PANEL_W, maxHeight, zIndex: 50, display: 'flex', flexDirection: 'column', background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)', borderRadius: 8, boxShadow: '0 -8px 28px rgba(15,23,42,0.18)', overflow: 'hidden' }}
        >
          <div style={{ padding: 8, borderBottom: '1px solid var(--ws-border, #e5e7eb)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, border: `1px solid ${BLUE}`, borderRadius: 6, padding: '6px 10px' }}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></svg>
              <input autoFocus value={tzSearch} onChange={e => setTzSearch(e.target.value)} placeholder="Search for timezones..."
                style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: 13, width: '100%', color: 'var(--ws-text, #1d1d1f)', fontFamily: 'inherit' }} />
            </div>
          </div>
          <div style={{ overflowY: 'auto' }}>
            {filteredRows.length === 0 ? (
              <div style={{ padding: '16px', fontSize: 12.5, color: 'var(--ws-text-tertiary, #8b949e)', textAlign: 'center' }}>No timezones match</div>
            ) : filteredRows.map(r => (
              <button key={r.id}
                onClick={() => { set({ timezone: r.id }); setTzOpen(false); }}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, width: '100%', padding: '8px 12px', border: 'none', background: r.id === value.timezone ? 'var(--ws-bg-active, #eef4fd)' : 'transparent', cursor: 'pointer', textAlign: 'left' }}
              >
                <span style={{ fontSize: 13, color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {r.city}, {r.isCurrent ? 'Current timezone' : r.long}
                </span>
                <span style={{ fontSize: 12, color: BLUE, flexShrink: 0 }}>{r.short}</span>
              </button>
            ))}
          </div>
        </div>
        );
      })()}
    </div>
  );
}
