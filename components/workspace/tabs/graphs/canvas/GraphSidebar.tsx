// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/canvas/GraphSidebar.tsx
// ═══════════════════════════════════════════════════════════════════
// Right-hand configuration panel for the canvas. Holds every knob the
// user can tweak (layout, simulation, onion decomposition, …) so
// the canvas surface stays uncluttered. Slides in / out from the
// right edge.
//
// State lives in the parent (GraphExplorer / GraphCanvas) — this
// component is purely presentational so the parent stays the source
// of truth.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import type { Layout } from '@neo4j-nvl/base';
import styles from './graphSidebar.module.css';

// Layout options exposed to the user with human-readable labels
const LAYOUT_OPTIONS: { value: Layout; label: string }[] = [
  { value: 'forceDirected', label: 'Force' },
  { value: 'hierarchical', label: 'Tree' },
  { value: 'grid',          label: 'Grid' },
  { value: 'circular',      label: 'Circle' },
  { value: 'd3Force',       label: 'D3' },
];

const HIERARCHICAL_DIRS: { value: 'up' | 'down' | 'left' | 'right'; label: string }[] = [
  { value: 'down',  label: '↓ Down' },
  { value: 'up',    label: '↑ Up' },
  { value: 'left',  label: '← Left' },
  { value: 'right', label: '→ Right' },
];

export interface ForceSettings {
  charge: number;
  elasticity: number;
  gravity: number;
}

export interface GraphSidebarProps {
  open: boolean;
  onClose: () => void;

  // Layout
  activeLayout: Layout;
  onLayoutChange: (layout: Layout) => void;
  frozenLayout: boolean;
  onToggleFrozen: () => void;
  hierarchicalDir: 'up' | 'down' | 'left' | 'right';
  onHierarchicalDirChange: (dir: 'up' | 'down' | 'left' | 'right') => void;

  // Click-to-add interaction mode
  clickToAdd: boolean;
  onToggleClickToAdd: () => void;

  // Onion decomposition
  onionEnabled: boolean;
  onToggleOnion: () => void;
  minLayer: number;
  maxLayer: number;
  onMinLayerChange: (v: number) => void;

  // Groups
  onExpandAll: () => void;

  // Read-only stats
  nodeCount: number;
  edgeCount: number;

  // Force simulation
  forceSettings?: ForceSettings;
  onForceSettingsChange?: (settings: ForceSettings) => void;

  // Visual metrics
  nodeSizeMode?: 'constant' | 'degree' | 'property';
  onNodeSizeModeChange?: (mode: 'constant' | 'degree' | 'property') => void;
  nodeSizeRange?: [number, number];
  onNodeSizeRangeChange?: (range: [number, number]) => void;
  nodeSizeProperty?: string;
  onNodeSizePropertyChange?: (prop: string) => void;
  availableProperties?: string[];
  scaleEdgesByDegree?: boolean;
  onToggleScaleEdges?: () => void;
}

export default function GraphSidebar({
  open,
  onClose,
  activeLayout,
  onLayoutChange,
  frozenLayout,
  onToggleFrozen,
  hierarchicalDir,
  onHierarchicalDirChange,
  clickToAdd,
  onToggleClickToAdd,
  onionEnabled,
  onToggleOnion,
  minLayer,
  maxLayer,
  onMinLayerChange,
  onExpandAll,
  nodeCount,
  edgeCount,
  forceSettings,
  onForceSettingsChange,
  nodeSizeMode,
  onNodeSizeModeChange,
  nodeSizeRange,
  onNodeSizeRangeChange,
  nodeSizeProperty,
  onNodeSizePropertyChange,
  availableProperties,
  scaleEdgesByDegree,
  onToggleScaleEdges,
}: GraphSidebarProps) {

  return (
    <aside
      className={`${styles.root} ${open ? styles.open : styles.closed}`}
      aria-hidden={!open}
    >
      {/* ── Header ─────────────────────────────────────────────── */}
      <header className={styles.header}>
        <div>
          <div className={styles.eyebrow}>Canvas</div>
          <h2 className={styles.title}>Configuration</h2>
        </div>
      </header>

      {/* ── Stats strip ────────────────────────────────────────── */}
      <div className={styles.statsRow}>
        <div className={styles.statBlock}>
          <div className={styles.statValue}>{nodeCount}</div>
          <div className={styles.statLabel}>Nodes</div>
        </div>
        <div className={styles.statBlock}>
          <div className={styles.statValue}>{edgeCount}</div>
          <div className={styles.statLabel}>Edges</div>
        </div>
        <div className={styles.statBlock}>
          <div className={styles.statValue}>{maxLayer}</div>
          <div className={styles.statLabel}>Max layer</div>
        </div>
      </div>

      {/* ── Scrollable body ────────────────────────────────────── */}
      <div className={styles.body}>

        {/* ── Layout selector ─────────────────────────────────── */}
        <section className={styles.section}>
          <div className={styles.sectionHead}>
            <h3 className={styles.sectionTitle}>Layout</h3>
          </div>
          <p className={styles.sectionHint}>
            Choose how nodes are arranged on the canvas.
          </p>
          <div className={styles.layoutPills}>
            {LAYOUT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`${styles.layoutPill} ${activeLayout === opt.value && !frozenLayout ? styles.layoutPillActive : ''}`}
                onClick={() => onLayoutChange(opt.value)}
                disabled={frozenLayout}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Hierarchical direction dropdown */}
          {activeLayout === 'hierarchical' && !frozenLayout && (
            <div className={styles.subBlock}>
              <div className={styles.sliderRow}>
                <span className={styles.sliderLabel}>Direction</span>
              </div>
              <div className={styles.layoutPills}>
                {HIERARCHICAL_DIRS.map((d) => (
                  <button
                    key={d.value}
                    type="button"
                    className={`${styles.layoutPill} ${hierarchicalDir === d.value ? styles.layoutPillActive : ''}`}
                    onClick={() => onHierarchicalDirChange(d.value)}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Freeze layout toggle */}
          <div className={styles.subBlock}>
            <div className={styles.sectionHead}>
              <span className={styles.sliderLabel}>Freeze layout</span>
              <Toggle checked={frozenLayout} onChange={onToggleFrozen} />
            </div>
            <div className={styles.sliderMeta}>
              Pin all nodes in place and disable physics.
              Drag nodes freely without them snapping back.
            </div>
          </div>

          {/* Force Settings */}
          {activeLayout === 'forceDirected' && !frozenLayout && forceSettings && onForceSettingsChange && (
            <div className={styles.subBlock}>
              <h4 className={styles.sliderLabel} style={{ marginBottom: 8, marginTop: 16 }}>Physics parameters</h4>
              <Slider
                label="Charge (repulsion)"
                value={forceSettings.charge}
                min={-1000}
                max={0}
                step={10}
                onChange={(v) => onForceSettingsChange({ ...forceSettings, charge: v })}
              />
              <Slider
                label="Elasticity (link distance)"
                value={forceSettings.elasticity}
                min={10}
                max={200}
                step={10}
                onChange={(v) => onForceSettingsChange({ ...forceSettings, elasticity: v })}
              />
              <Slider
                label="Gravity (center force)"
                value={forceSettings.gravity}
                min={0}
                max={0.2}
                step={0.01}
                onChange={(v) => onForceSettingsChange({ ...forceSettings, gravity: v })}
              />
            </div>
          )}
        </section>

        {/* ── Visual Metrics ────────────────────────────────────── */}
        {nodeSizeMode && onNodeSizeModeChange && (
          <section className={styles.section}>
            <div className={styles.sectionHead}>
              <h3 className={styles.sectionTitle}>Visual Metrics</h3>
            </div>
            <p className={styles.sectionHint}>
              Scale nodes and edges based on network topology or data properties.
            </p>

            <div className={styles.subBlock}>
              <div className={styles.sliderRow}>
                <span className={styles.sliderLabel}>Node size</span>
              </div>
              <div className={styles.layoutPills}>
                <button
                  type="button"
                  className={`${styles.layoutPill} ${nodeSizeMode === 'constant' ? styles.layoutPillActive : ''}`}
                  onClick={() => onNodeSizeModeChange('constant')}
                >
                  Constant
                </button>
                <button
                  type="button"
                  className={`${styles.layoutPill} ${nodeSizeMode === 'degree' ? styles.layoutPillActive : ''}`}
                  onClick={() => onNodeSizeModeChange('degree')}
                >
                  Degree
                </button>
                <button
                  type="button"
                  className={`${styles.layoutPill} ${nodeSizeMode === 'property' ? styles.layoutPillActive : ''}`}
                  onClick={() => onNodeSizeModeChange('property')}
                >
                  Property
                </button>
              </div>
            </div>

            {nodeSizeMode === 'property' && availableProperties && onNodeSizePropertyChange && (
              <div className={styles.subBlock}>
                <div className={styles.sliderRow}>
                  <span className={styles.sliderLabel}>Size property</span>
                </div>
                <select 
                  className={styles.selectField}
                  value={nodeSizeProperty ?? ''} 
                  onChange={(e) => onNodeSizePropertyChange(e.target.value)}
                >
                  <option value="" disabled>Select property...</option>
                  {availableProperties.map(p => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>
            )}

            {nodeSizeMode !== 'constant' && nodeSizeRange && onNodeSizeRangeChange && (
              <div className={styles.subBlock}>
                <div className={styles.sliderRow}>
                  <span className={styles.sliderLabel}>Size range</span>
                  <span className={styles.sliderValue}>{nodeSizeRange[0]} - {nodeSizeRange[1]}</span>
                </div>
                {/* Note: In a real app we'd use a dual thumb slider. For now we use two sliders. */}
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={1}
                  value={nodeSizeRange[0]}
                  onChange={(e) => onNodeSizeRangeChange([parseInt(e.target.value, 10), nodeSizeRange[1]])}
                  className={styles.slider}
                />
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={1}
                  value={nodeSizeRange[1]}
                  onChange={(e) => onNodeSizeRangeChange([nodeSizeRange[0], parseInt(e.target.value, 10)])}
                  className={styles.slider}
                />
              </div>
            )}

            {onToggleScaleEdges && (
              <div className={styles.subBlock} style={{ marginTop: 16 }}>
                <div className={styles.sectionHead}>
                  <span className={styles.sliderLabel}>Scale edges by connectivity</span>
                  <Toggle checked={scaleEdgesByDegree ?? false} onChange={onToggleScaleEdges} />
                </div>
              </div>
            )}
          </section>
        )}

        {/* ── Interaction ──────────────────────────────────────── */}
        <section className={styles.section}>
          <div className={styles.sectionHead}>
            <h3 className={styles.sectionTitle}>Interaction</h3>
            <Toggle checked={clickToAdd} onChange={onToggleClickToAdd} />
          </div>
          <p className={styles.sectionHint}>
            Click to add — when enabled, clicking the empty canvas drops a
            new node and links it to its two closest neighbours.
          </p>
        </section>

        {/* ── Onion decomposition ──────────────────────────────── */}
        <section className={styles.section}>
          <div className={styles.sectionHead}>
            <h3 className={styles.sectionTitle}>Onion decomposition</h3>
            <Toggle checked={onionEnabled} onChange={onToggleOnion} />
          </div>
          <p className={styles.sectionHint}>
            Peel the graph in successive shells (Hébert-Dufresne 2016). Nodes
            are coloured along an outer → core gradient and the floor follows
            the wheel zoom.
          </p>

          {onionEnabled && maxLayer > 1 && (
            <div className={styles.subBlock}>
              <div className={styles.sliderRow}>
                <span className={styles.sliderLabel}>Layer floor</span>
                <span className={styles.sliderValue}>≥ {minLayer}</span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0, maxLayer - 1)}
                value={minLayer}
                onChange={(e) =>
                  onMinLayerChange(parseInt(e.target.value, 10))
                }
                className={styles.slider}
              />
              <div className={styles.sliderMeta}>
                Hides every node whose onion layer is below the floor.
              </div>
            </div>
          )}
        </section>

        {/* ── Grouping ─────────────────────────────────────────── */}
        <section className={styles.section}>
          <div className={styles.sectionHead}>
            <h3 className={styles.sectionTitle}>Groups</h3>
          </div>
          <p className={styles.sectionHint}>
            Double-click any node to collapse its type into a virtual super-node.
            Double-click the super-node to expand again.
          </p>
          <button
            type="button"
            className={styles.actionBtn}
            onClick={onExpandAll}
          >
            Expand all groups
          </button>
        </section>

      </div>
    </aside>
  );
}

// ─── Toggle switch (matches Ogma playground style) ───────────────
function Toggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className={styles.switch}>
      <input type="checkbox" checked={checked} onChange={onChange} />
      <span className={`${styles.slider2} ${styles.round}`} />
    </label>
  );
}

// ─── Labeled range slider with live value readout ────────────────
function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  // Decimals shown in the readout match the step magnitude so the
  // numbers stay readable across charge (0.5) and gravity (0.005).
  const decimals = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  return (
    <div className={styles.sliderField}>
      <div className={styles.sliderRow}>
        <span className={styles.sliderLabel}>{label}</span>
        <span className={styles.sliderValue}>{value.toFixed(decimals)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className={styles.slider}
      />
    </div>
  );
}
