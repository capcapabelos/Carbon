// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/canvas/GraphSidebar.tsx
// ═══════════════════════════════════════════════════════════════════
// Right-hand configuration panel for the canvas. Holds every knob the
// user can tweak (onion decomposition, grouping, force layout, …) so
// the canvas surface stays uncluttered. Slides in / out from the
// right edge.
//
// State lives in the parent (GraphCanvas) — this component is purely
// presentational so the canvas refs/reducers stay the source of truth.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import styles from './graphSidebar.module.css';

export interface ForceSettings {
  charge: number;
  elasticity: number;
  gravity: number;
}

export interface GraphSidebarProps {
  open: boolean;
  onClose: () => void;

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

  // Force layout
  force: ForceSettings;
  onForceChange: (next: ForceSettings) => void;
  onForceRandomize: () => void;
  onForceRun: () => void;
  forceLastRunMs: number | null;

  // Read-only stats
  nodeCount: number;
}

export default function GraphSidebar({
  open,
  onClose,
  clickToAdd,
  onToggleClickToAdd,
  onionEnabled,
  onToggleOnion,
  minLayer,
  maxLayer,
  onMinLayerChange,
  onExpandAll,
  force,
  onForceChange,
  onForceRandomize,
  onForceRun,
  forceLastRunMs,
  nodeCount,
}: GraphSidebarProps) {
  const setForce = (patch: Partial<ForceSettings>) =>
    onForceChange({ ...force, ...patch });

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
        <button
          type="button"
          className={styles.closeBtn}
          onClick={onClose}
          title="Close panel"
          aria-label="Close panel"
        >
          ›
        </button>
      </header>

      {/* ── Stats strip ────────────────────────────────────────── */}
      <div className={styles.statsRow}>
        <div className={styles.statBlock}>
          <div className={styles.statValue}>{nodeCount}</div>
          <div className={styles.statLabel}>Nodes</div>
        </div>
        <div className={styles.statBlock}>
          <div className={styles.statValue}>{maxLayer}</div>
          <div className={styles.statLabel}>Max layer</div>
        </div>
      </div>

      {/* ── Scrollable body ────────────────────────────────────── */}
      <div className={styles.body}>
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

        {/* ── Force layout ─────────────────────────────────────── */}
        <section className={styles.section}>
          <div className={styles.sectionHead}>
            <h3 className={styles.sectionTitle}>Force layout</h3>
          </div>
          <p className={styles.sectionHint}>
            Spring-electrical layout. Tweaks re-run automatically (debounced
            100 ms) so you can dial it in live.
          </p>

          <Slider
            label="Charge"
            value={force.charge}
            min={0.5}
            max={50}
            step={0.5}
            onChange={(v) => setForce({ charge: v })}
          />
          <Slider
            label="Elasticity"
            value={force.elasticity}
            min={0}
            max={1}
            step={0.01}
            onChange={(v) => setForce({ elasticity: v })}
          />
          <Slider
            label="Gravity"
            value={force.gravity}
            min={0.005}
            max={0.15}
            step={0.005}
            onChange={(v) => setForce({ gravity: v })}
          />

          <div className={styles.buttonRow}>
            <button
              type="button"
              className={styles.actionBtn}
              onClick={onForceRandomize}
            >
              Randomize
            </button>
            <button
              type="button"
              className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
              onClick={onForceRun}
            >
              Run
            </button>
          </div>

          {forceLastRunMs != null && (
            <div className={styles.runMeta}>
              done in {(forceLastRunMs / 1000).toFixed(2)}s
            </div>
          )}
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
