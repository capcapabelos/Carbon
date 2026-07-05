// components/workspace/tabs/objectexplorer/ConfigureChartModal.tsx
// ═══════════════════════════════════════════════════════════════════
// "Configure Chart" — opens from a chart card's gear. The control set is
// chart-type aware: every type shows property / chart type / display-as /
// sort; a GRID PLOT (a 2-D cross-tab) additionally shows a Y-axis "group
// by" property, axis limits, a color scale and a value-label toggle.
// The chart-type dropdown is populated ONLY from the property's allowed
// set (chartTypes.ts). Dropdowns render in a portal so they are never
// clipped by the modal. Changes apply live to the card.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check, X, ArrowDown, ArrowUp } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { EASE, type Tokens } from './tokens';
import {
  DISPLAY_AS_LABEL, COLOR_SCALES, type ChartConfig, type ChartTypeId, type DisplayAs, type DateGrain,
  allowedChartTypes, displayAsOptions, sortApplies, reconcileConfig,
  chartTypeLabel, chartTypeIcon, intervalApplies, isDateGroup, measureApplies, groupApplies,
} from './chartTypes';

interface Prop {
  id: string;
  column_name: string;
  display_name: string;
  data_type: string;
  role?: string | null;
  enabled?: boolean;
  sort_order?: number;
}

export interface ConfigureChartModalProps {
  t: Tokens;
  darkMode: boolean;
  typeId: string;
  typeName: string;
  samples: any[];          // sample objects of the type (for the pie distinct gate)
  prop: Prop;              // the currently charted property
  config: ChartConfig;
  onClose: () => void;
  onChange: (prop: Prop, config: ChartConfig) => void;
}

export default function ConfigureChartModal({
  t, darkMode, typeId, typeName, samples, prop, config, onClose, onChange,
}: ConfigureChartModalProps) {
  const [properties, setProperties] = useState<Prop[]>([prop]);
  const [column, setColumn] = useState(prop.column_name);
  const [cfg, setCfg] = useState<ChartConfig>(config);

  useEffect(() => {
    let alive = true;
    const ac = new AbortController();
    fetch(`/api/model?objectTypeId=${typeId}`, { signal: ac.signal })
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(meta => {
        if (!alive) return;
        const all: Prop[] = (meta?.properties || []).filter((p: any) => p.enabled !== false);
        all.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
        if (all.length) setProperties(all);
      });
    return () => { alive = false; ac.abort(); };
  }, [typeId]);

  const propByCol = (col: string) => properties.find(p => p.column_name === col) || prop;
  const selectedProp = propByCol(column);
  const dataType = selectedProp.data_type;

  const distinctOf = (col: string) => {
    const seen = new Set<string>();
    for (const o of samples) {
      const v = o?.properties?.[col];
      if (v !== null && v !== undefined && v !== '') seen.add(String(v));
    }
    return seen.size;
  };
  const distinct = useMemo(() => distinctOf(column), [column, samples]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = (nextCol: string, nextCfg: ChartConfig) => {
    setColumn(nextCol); setCfg(nextCfg); onChange(propByCol(nextCol), nextCfg);
  };

  const isGrid = cfg.chartType === 'grid_plot';
  // Every distribution-style chart counts objects → "Count of {type}". Only the
  // single-stat scalar menu (Count / Sum / Avg / …) uses plain measure labels.
  const namedCount = cfg.chartType !== 'single_stat';
  const showSort = sortApplies(cfg.chartType, dataType);

  const typeOptions = useMemo(
    () => allowedChartTypes(dataType, distinct).map(id => ({
      value: id, label: chartTypeLabel(id, dataType), icon: chartTypeIcon(id, dataType),
    })),
    [dataType, distinct]);

  const measureOptions = displayAsOptions(cfg.chartType, dataType).map(m => ({
    value: m,
    label: m === 'COUNT' && namedCount ? `Count of ${typeName}` : DISPLAY_AS_LABEL[m],
  }));

  const yPropOptions = properties
    .filter(p => p.column_name !== column)
    .map(p => ({ value: p.column_name, label: p.display_name || p.column_name }));

  // ── handlers ──
  const pickProperty = (col: string) => apply(col, reconcileConfig(cfg, propByCol(col).data_type, distinctOf(col)));
  const pickChartType = (ct: string) => {
    const id = ct as ChartTypeId;
    const measures = displayAsOptions(id, dataType);
    const da = measures.includes(cfg.displayAs) ? cfg.displayAs : 'COUNT';
    apply(column, { ...cfg, chartType: id, displayAs: da });
  };
  const set = (patch: Partial<ChartConfig>) => apply(column, { ...cfg, ...patch });

  return (
    <div onMouseDown={onClose} style={{
      position: 'fixed', inset: 0, zIndex: 1100,
      display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(17,20,24,0.32)',
    }}>
      <div onMouseDown={e => e.stopPropagation()} style={{
        width: 'min(440px, 92vw)', maxHeight: '88vh', display: 'flex', flexDirection: 'column',
        borderRadius: 4, overflow: 'hidden', background: t.surface, color: t.text,
        border: `1px solid ${t.border}`,
        boxShadow: darkMode ? '0 24px 70px rgba(0,0,0,0.55)' : '0 24px 70px rgba(17,20,24,0.22)',
      }}>
        {/* Header */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 9, padding: '12px 14px', flexShrink: 0,
          background: t.surfaceAlt, borderBottom: `1px solid ${t.border}`,
        }}>
          <span style={{ display: 'flex', flexShrink: 0 }}>{renderIconByName('cog', 16, t.textMuted)}</span>
          <span style={{ flex: 1, fontSize: 14, fontWeight: 650, letterSpacing: '-0.01em' }}>Configure Chart</span>
          <button onClick={onClose} aria-label="Close" style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, flexShrink: 0,
            borderRadius: 4, border: 'none', background: 'transparent', cursor: 'pointer', color: t.textFaint,
          }}><X size={16} /></button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 16px 18px' }}>
          <Field t={t} label="Select a property to chart">
            <Select t={t} value={column}
              options={properties.map(p => ({ value: p.column_name, label: p.display_name || p.column_name }))}
              onChange={pickProperty} />
          </Field>

          <Field t={t} label="Select a chart type">
            <Select t={t} value={cfg.chartType} options={typeOptions} onChange={pickChartType} />
          </Field>

          {(isGrid || groupApplies(cfg.chartType)) && (
            <div style={{ marginBottom: 15 }}>
              <Select t={t} variant="chip" placeholder="+ Group by" value={cfg.yProperty || ''}
                options={isGrid ? yPropOptions : [{ value: '', label: 'None' }, ...yPropOptions]}
                onChange={v => set({ yProperty: v })} />
            </div>
          )}

          {measureApplies(cfg.chartType) && (
            <Field t={t} label="Display as">
              <Select t={t} value={cfg.displayAs} options={measureOptions} onChange={v => set({ displayAs: v as DisplayAs })} />
            </Field>
          )}

          {showSort && (
            <Field t={t} label="Sort by">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Select t={t} value={cfg.sortBy.field}
                  options={[{ value: 'count', label: 'Count' }, { value: 'label', label: 'Label' }]}
                  onChange={f => set({ sortBy: { ...cfg.sortBy, field: f as 'count' | 'label' } })} />
                <DirToggle t={t} dir={cfg.sortBy.direction}
                  onChange={d => set({ sortBy: { ...cfg.sortBy, direction: d } })} />
              </div>
            </Field>
          )}

          {intervalApplies(cfg.chartType, dataType) && (
            <Field t={t} label="Interval size">
              <Segmented t={t} value={cfg.interval || 'optimal'}
                options={[{ value: 'optimal', label: 'Optimal' }, { value: 'granular', label: 'Most granular' }, { value: 'custom', label: 'Custom' }]}
                onChange={v => set({ interval: v as ChartConfig['interval'] })} />
            </Field>
          )}
          {intervalApplies(cfg.chartType, dataType) && cfg.interval === 'custom' && (
            isDateGroup(dataType) ? (
              <Field t={t} label="Bucket by">
                <Select t={t} value={cfg.bucket || 'month'} onChange={v => set({ bucket: v as DateGrain })}
                  options={[
                    { value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' },
                    { value: 'quarter', label: 'Quarter' }, { value: 'year', label: 'Year' },
                  ]} />
              </Field>
            ) : (
              <Field t={t} label="Bins">
                <NumberStepper t={t} value={cfg.binCount ?? 10} min={2} onChange={v => set({ binCount: v })} />
              </Field>
            )
          )}

          {isGrid && (
            <>
              <Field t={t} label="X-Axis Limit">
                <NumberStepper t={t} value={cfg.xLimit ?? 10} onChange={v => set({ xLimit: v })} />
              </Field>
              <Field t={t} label="Y-Axis Limit">
                <NumberStepper t={t} value={cfg.yLimit ?? 10} onChange={v => set({ yLimit: v })} />
              </Field>
              <Field t={t} label="Color Scale">
                <ColorScalePicker t={t} value={cfg.colorScale || 'sunset'} onChange={v => set({ colorScale: v })} />
              </Field>
              <Field t={t} label="Show Value Labels?" inline>
                <Toggle on={cfg.showValueLabels !== false} onChange={v => set({ showValueLabels: v })} t={t} />
              </Field>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// PIECES
// ============================================================================

function Field({ t, label, children, inline }: {
  t: Tokens; label: string; children: React.ReactNode; inline?: boolean;
}) {
  if (inline) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 4 }}>
        <div style={{ fontSize: 12, fontWeight: 500, color: t.textMuted }}>{label}</div>
        {children}
      </div>
    );
  }
  return (
    <div style={{ marginBottom: 15 }}>
      <div style={{ fontSize: 12, fontWeight: 500, color: t.textMuted, marginBottom: 6 }}>{label}</div>
      {children}
    </div>
  );
}

interface Option { value: string; label: string; icon?: string }

function Select({ t, value, options, onChange, variant = 'full', placeholder }: {
  t: Tokens; value: string; options: Option[]; onChange: (v: string) => void;
  variant?: 'full' | 'chip'; placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const openMenu = () => { const r = btnRef.current?.getBoundingClientRect(); if (r) { setRect(r); setOpen(true); } };
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: Event) => {
      const tg = e.target as Node;
      if (btnRef.current?.contains(tg) || popRef.current?.contains(tg)) return;
      setOpen(false);
    };
    const reposition = () => { const r = btnRef.current?.getBoundingClientRect(); if (r) setRect(r); };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [open]);

  const sel = options.find(o => o.value === value);
  const chip = variant === 'chip';
  const label = sel?.label ?? placeholder ?? value;

  return (
    <div style={{ position: 'relative', flex: chip ? '0 0 auto' : 1, minWidth: 0, display: chip ? 'inline-block' : 'block' }}>
      <button ref={btnRef} onClick={() => (open ? setOpen(false) : openMenu())} style={{
        display: 'flex', alignItems: 'center', gap: chip ? 6 : 8, width: chip ? 'auto' : '100%',
        height: chip ? 32 : 38, padding: chip ? '0 11px' : '0 11px',
        borderRadius: 4, border: `1px solid ${open ? t.accentSolid : t.border}`,
        background: chip ? t.surface : t.surfaceAlt, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
      }}>
        {sel?.icon && <span style={{ display: 'flex', flexShrink: 0 }}>{renderIconByName(sel.icon, 15, t.textMuted)}</span>}
        <span style={{
          flex: chip ? '0 0 auto' : 1, minWidth: 0, fontSize: 13, fontWeight: chip ? 600 : 500,
          color: chip && !sel ? t.accent : t.text,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>{label}</span>
        <ChevronDown size={14} style={{ color: chip ? t.accent : t.textFaint, flexShrink: 0 }} />
      </button>
      {open && rect && typeof document !== 'undefined' && createPortal(
        <div ref={popRef} style={{
          position: 'fixed', left: rect.left, top: rect.bottom + 4, width: Math.max(rect.width, chip ? 200 : 0),
          zIndex: 1200, maxHeight: 260, overflowY: 'auto', padding: 4, borderRadius: 4,
          background: t.surface, border: `1px solid ${t.border}`, boxShadow: '0 12px 34px rgba(17,20,24,0.22)',
        }}>
          {options.length === 0 && (
            <div style={{ padding: '10px 9px', fontSize: 12.5, color: t.textFaint }}>No properties.</div>
          )}
          {options.map(o => {
            const active = o.value === value;
            return (
              <button key={o.value} onClick={() => { onChange(o.value); setOpen(false); }} style={{
                display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '8px 9px',
                borderRadius: 4, border: 'none', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                background: active ? t.accentBg : 'transparent',
              }}
                onMouseEnter={e => { if (!active) e.currentTarget.style.background = t.hover; }}
                onMouseLeave={e => { if (!active) e.currentTarget.style.background = 'transparent'; }}>
                {o.icon && <span style={{ display: 'flex', flexShrink: 0 }}>{renderIconByName(o.icon, 15, active ? t.accentSolid : t.textMuted)}</span>}
                <span style={{
                  flex: 1, minWidth: 0, fontSize: 13, fontWeight: active ? 600 : 500,
                  color: active ? t.text : t.textMuted,
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>{o.label}</span>
                {active && <Check size={14} style={{ color: t.accentSolid, flexShrink: 0 }} />}
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </div>
  );
}

function DirToggle({ t, dir, onChange }: { t: Tokens; dir: 'ASC' | 'DESC'; onChange: (d: 'ASC' | 'DESC') => void }) {
  const btn = (active: boolean): React.CSSProperties => ({
    display: 'flex', alignItems: 'center', justifyContent: 'center', width: 46, height: 38,
    border: 'none', cursor: 'pointer', background: active ? t.hover : 'transparent',
    color: active ? t.text : t.textFaint,
  });
  return (
    <div style={{ display: 'flex', flexShrink: 0, borderRadius: 4, overflow: 'hidden', border: `1px solid ${t.border}`, background: t.surface }}>
      <button title="Descending" onClick={() => onChange('DESC')} style={btn(dir === 'DESC')}><ArrowDown size={15} /></button>
      <span style={{ width: 1, background: t.border }} />
      <button title="Ascending" onClick={() => onChange('ASC')} style={btn(dir === 'ASC')}><ArrowUp size={15} /></button>
    </div>
  );
}

function Segmented({ t, value, options, onChange }: {
  t: Tokens; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void;
}) {
  return (
    <div style={{ display: 'flex', borderRadius: 4, overflow: 'hidden', border: `1px solid ${t.border}`, background: t.surfaceAlt }}>
      {options.map((o, i) => {
        const active = o.value === value;
        return (
          <button key={o.value} onClick={() => onChange(o.value)} style={{
            flex: 1, height: 34, padding: '0 6px', cursor: 'pointer', fontFamily: 'inherit',
            border: 'none', borderLeft: i ? `1px solid ${t.border}` : 'none',
            background: active ? t.surface : 'transparent',
            color: active ? t.text : t.textMuted, fontSize: 12.5, fontWeight: active ? 600 : 500,
            boxShadow: active ? (t.surface === '#ffffff' ? 'inset 0 0 0 1px rgba(45,114,210,0.25)' : 'none') : 'none',
          }}>{o.label}</button>
        );
      })}
    </div>
  );
}

function NumberStepper({ t, value, onChange, min = 1 }: { t: Tokens; value: number; onChange: (v: number) => void; min?: number }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
      <input type="number" value={value} min={min}
        onChange={e => onChange(Math.max(min, parseInt(e.target.value, 10) || min))}
        style={{
          flex: 1, minWidth: 0, height: 38, padding: '0 11px', borderRadius: 4,
          border: `1px solid ${t.border}`, background: t.surfaceAlt, color: t.text,
          fontSize: 13, fontFamily: 'inherit', outline: 'none',
        }} />
      <div style={{ display: 'flex', flexDirection: 'column', flexShrink: 0, borderRadius: 4, overflow: 'hidden', border: `1px solid ${t.border}` }}>
        <button onClick={() => onChange(value + 1)} style={stepBtn(t)}>▲</button>
        <span style={{ height: 1, background: t.border }} />
        <button onClick={() => onChange(Math.max(min, value - 1))} style={stepBtn(t)}>▼</button>
      </div>
    </div>
  );
}

function stepBtn(t: Tokens): React.CSSProperties {
  return {
    display: 'flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 19,
    border: 'none', background: t.surface, cursor: 'pointer', color: t.textMuted, fontSize: 8, padding: 0,
  };
}

function ColorScalePicker({ t, value, onChange }: { t: Tokens; value: string; onChange: (v: string) => void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {Object.entries(COLOR_SCALES).map(([id, colors]) => {
        const active = id === value;
        return (
          <button key={id} onClick={() => onChange(id)} title={id} style={{
            height: 22, borderRadius: 3, cursor: 'pointer', padding: 0,
            border: `2px solid ${active ? t.accentSolid : 'transparent'}`,
            outline: active ? 'none' : `1px solid ${t.borderSoft}`,
            background: `linear-gradient(90deg, ${colors.join(', ')})`,
          }} />
        );
      })}
    </div>
  );
}

function Toggle({ t, on, onChange }: { t: Tokens; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button onClick={() => onChange(!on)} style={{
      position: 'relative', width: 46, height: 22, borderRadius: 11, border: 'none', cursor: 'pointer', flexShrink: 0,
      background: on ? t.accentSolid : t.track, transition: `background 0.15s ${EASE}`,
    }}>
      <span style={{
        position: 'absolute', top: 2, left: on ? 26 : 2, width: 18, height: 18, borderRadius: '50%',
        background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.3)', transition: `left 0.15s ${EASE}`,
      }} />
      <span style={{
        position: 'absolute', top: 0, bottom: 0, left: on ? 7 : 'auto', right: on ? 'auto' : 7,
        display: 'flex', alignItems: 'center', fontSize: 10, fontWeight: 600,
        color: on ? '#fff' : t.textMuted,
      }}>{on ? 'yes' : 'no'}</span>
    </button>
  );
}
