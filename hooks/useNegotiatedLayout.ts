// ============================================================================
// hooks/useNegotiatedLayout.ts — System 1: Negotiated Layout Engine
// ============================================================================
//
// Inspired by Plottable's Table._iterateLayout algorithm.
// Adapted for React 19 / Next.js 15 with hooks-only API.
//
// WHAT THIS SOLVES:
//   DataMap has hardcoded panel sizes (280px sidebar, flex:1 canvas, 260px tray).
//   Panels can't negotiate for space based on content. Canvas can't reclaim
//   space from collapsed panels smoothly. No proportional weight system.
//
// HOW IT WORKS:
//   1. Each panel registers with a LayoutSpec (min, ideal, max, weight, fixedSize)
//   2. On viewport change or panel toggle, the engine runs iterative negotiation:
//      a. Fixed-size panels get their guaranteed space first
//      b. Remaining space distributed by weights
//      c. Panels that need more space "bid" for it (up to 5 iterations)
//      d. Final sizes computed and exposed as CSS custom properties
//   3. Animated transitions between states via CSS transitions (not JS)
//
// ARCHITECTURE:
//   - useNegotiatedLayout (orchestrator) — used in DataMap
//   - LayoutPanel (config per panel) — declarative specs
//   - NegotiationEngine (pure function) — the iterative algorithm
//   - ResizeObserver integration — viewport-aware
//
// ============================================================================

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';

// ============================================================================
// TYPES
// ============================================================================

/** Direction a panel occupies space in */
export type LayoutAxis = 'horizontal' | 'vertical';

/** Panel visibility state */
export type PanelVisibility = 'visible' | 'collapsed' | 'hidden';

/** How a panel behaves during negotiation */
export interface LayoutSpec {
  /** Unique panel identifier */
  id: string;

  /** Which axis this panel consumes space on */
  axis: LayoutAxis;

  /**
   * Rendering order on its axis. Lower = earlier in flow.
   * e.g. horizontal: leftRail=0, leftPanel=1, canvas=2, rightPanel=3, rightRail=4
   * e.g. vertical: topBar=0, body=1, bottomTray=2, statusRow=3
   */
  order: number;

  /** Minimum size in px. Panel will never shrink below this. */
  min: number;

  /** Ideal/preferred size in px. What the panel "wants" if space allows. */
  ideal: number;

  /** Maximum size in px. Panel will never grow beyond this. */
  max: number;

  /**
   * Weight for proportional space distribution.
   * 0 = fixed-size (gets min/ideal only), >0 = flexible.
   * Higher weight = more proportional space.
   * Canvas typically has weight=1, panels have weight=0.
   */
  weight: number;

  /**
   * If true, this panel has a fixed size and doesn't grow with available space.
   * Equivalent to Plottable's fixedWidth() / fixedHeight().
   */
  fixed: boolean;

  /** Current visibility state */
  visibility: PanelVisibility;

  /**
   * Optional: dynamic space request callback.
   * Called during negotiation with available space.
   * Returns how much the panel actually needs (like Plottable's requestedSpace).
   * If not provided, uses `ideal` as the request.
   */
  requestedSpace?: (availableSize: number) => number;
}

/** Computed result for a single panel */
export interface PanelLayout {
  id: string;
  size: number;        // computed width (horizontal) or height (vertical)
  offset: number;      // computed left (horizontal) or top (vertical)
  visibility: PanelVisibility;
  axis: LayoutAxis;
}

/** Full layout result from the engine */
export interface NegotiatedLayoutResult {
  panels: Map<string, PanelLayout>;
  /** CSS custom properties to apply to root element */
  cssVars: Record<string, string>;
  /** Total consumed space per axis */
  consumed: { horizontal: number; vertical: number };
  /** Remaining free space per axis */
  free: { horizontal: number; vertical: number };
  /** Whether a negotiation is in progress */
  isNegotiating: boolean;
}

/** Viewport dimensions */
interface ViewportSize {
  width: number;
  height: number;
}

/** Options for the hook */
export interface UseNegotiatedLayoutOptions {
  /** Ref to the root container element for ResizeObserver */
  containerRef: React.RefObject<HTMLElement | null>;
  /** Gap between panels on horizontal axis (px) */
  horizontalGap?: number;
  /** Gap between panels on vertical axis (px) */
  verticalGap?: number;
  /** Max negotiation iterations (default: 5, same as Plottable) */
  maxIterations?: number;
  /** Debounce ms for resize events (default: 16 ≈ 1 frame) */
  resizeDebounceMs?: number;
  /** Enable debug logging */
  debug?: boolean;
}

// ============================================================================
// DEFAULT PANEL SPECS — matches current DataMap layout
// ============================================================================

/**
 * Pre-configured panel specs matching DataMap v3.5 structure.
 * These serve as starting defaults that the hook consumer can override.
 */
export const DATAMAP_PANEL_DEFAULTS: Record<string, Omit<LayoutSpec, 'id' | 'visibility'>> = {
  // ── Horizontal panels (body row) ──
  leftRail:    { axis: 'horizontal', order: 0, min: 40,  ideal: 40,  max: 40,   weight: 0, fixed: true },
  leftPanel:   { axis: 'horizontal', order: 1, min: 0,   ideal: 280, max: 360,  weight: 0, fixed: false },
  canvas:      { axis: 'horizontal', order: 2, min: 300, ideal: 800, max: 99999, weight: 1, fixed: false },
  rightPanel:  { axis: 'horizontal', order: 3, min: 0,   ideal: 280, max: 360,  weight: 0, fixed: false },
  rightRail:   { axis: 'horizontal', order: 4, min: 40,  ideal: 40,  max: 40,   weight: 0, fixed: true },

  // ── Vertical panels (full height) ──
  topBar:      { axis: 'vertical',   order: 0, min: 44,  ideal: 44,  max: 44,   weight: 0, fixed: true },
  body:        { axis: 'vertical',   order: 1, min: 200, ideal: 600, max: 99999, weight: 1, fixed: false },
  bottomTray:  { axis: 'vertical',   order: 2, min: 0,   ideal: 0,   max: 480,  weight: 0, fixed: false },
  statusRow:   { axis: 'vertical',   order: 3, min: 24,  ideal: 24,  max: 24,   weight: 0, fixed: true },
};

/** Bottom tray presets by mode */
export const TRAY_PRESETS = {
  none:     { min: 0,   ideal: 0,   max: 0 },
  timeline: { min: 180, ideal: 260, max: 320 },
  activity: { min: 180, ideal: 260, max: 320 },
  surfaces: { min: 320, ideal: 480, max: 600 },
} as const;

/** Left panel presets by mode */
export const LEFT_PANEL_PRESETS = {
  none:     { min: 0, ideal: 0,   max: 0 },
  explorer: { min: 220, ideal: 280, max: 360 },
  ontology: { min: 220, ideal: 280, max: 340 },
} as const;

/** Right panel presets by mode */
export const RIGHT_PANEL_PRESETS = {
  none:      { min: 0, ideal: 0,   max: 0 },
  proposals: { min: 240, ideal: 280, max: 360 },
} as const;

// ============================================================================
// NEGOTIATION ENGINE — Pure function, no React
// ============================================================================
// Direct port of Plottable's Table._iterateLayout algorithm adapted for
// a 1D panel array instead of a 2D grid.
// ============================================================================

interface NegotiationInput {
  specs: LayoutSpec[];
  availableSpace: number;
  gap: number;
  maxIterations: number;
}

interface NegotiationOutput {
  sizes: Map<string, number>;
  offsets: Map<string, number>;
  consumed: number;
  free: number;
}

/**
 * Iterative layout negotiation algorithm.
 *
 * Port of Plottable's Table._iterateLayout:
 * 1. Visible panels get initial proportional allocation based on weights
 * 2. Each panel "requests" space via requestedSpace or ideal
 * 3. Fixed panels get guaranteed space first
 * 4. Remaining space distributed proportionally by weight
 * 5. If any panel wants more and free space exists, iterate
 * 6. Converges when no panel changes or max iterations reached
 * 7. Final "isFinalOffer" pass clamps all requests to offered space
 *    (mirrors Plottable's _determineGuarantees with isFinalOffer=true)
 */
function negotiate(input: NegotiationInput): NegotiationOutput {
  const { specs: allSpecs, availableSpace, gap, maxIterations } = input;

  // Filter to visible panels only, sorted by order
  const specs = allSpecs
    .filter(s => s.visibility === 'visible')
    .sort((a, b) => a.order - b.order);

  if (specs.length === 0) {
    return { sizes: new Map(), offsets: new Map(), consumed: 0, free: availableSpace };
  }

  const n = specs.length;
  const totalGap = gap * Math.max(0, n - 1);
  const spaceAfterGaps = Math.max(0, availableSpace - totalGap);

  // ── Step 1: Compute effective weights ──
  // Like Plottable's _calcComponentWeights: if weight is 0 (fixed), give it
  // a heuristic weight of 0.5 so it gets some initial space to work with.
  const weights = specs.map(s => s.weight);
  const heuristicWeights = weights.map(w => w === 0 ? 0.5 : w);

  // ── Step 2: Initial proportional allocation ──
  let guaranteedSizes = new Array(n).fill(0);
  let proportionalSpace = calcProportionalSpace(heuristicWeights, spaceAfterGaps);

  let freeSpace = -1;
  let prevFreeSpace = -2;
  let iterations = 0;

  // ── Step 3: Iterative negotiation loop ──
  while (iterations < maxIterations) {
    const offered = guaranteedSizes.map((g, i) => g + proportionalSpace[i]);

    // Each panel requests space (NOT final offer yet — can exceed offered)
    const requests = specs.map((spec, i) => {
      if (spec.visibility !== 'visible') return 0;

      const offeredSize = offered[i];
      const requested = spec.requestedSpace
        ? spec.requestedSpace(offeredSize)
        : spec.ideal;

      // Clamp to [min, max] but NOT to offered (that's the final pass)
      return clamp(requested, spec.min, spec.max);
    });

    // Track which panels want more than what they're offered
    const wantsMore = specs.map((spec, i) => {
      if (spec.fixed) return false;
      return requests[i] > offered[i];
    });

    // Update guaranteed sizes (monotonically increasing, like Plottable)
    guaranteedSizes = requests.map((req, i) => Math.max(guaranteedSizes[i], req));

    prevFreeSpace = freeSpace;
    freeSpace = spaceAfterGaps - sum(guaranteedSizes);

    // Determine proportional space allocation
    const someWantMore = wantsMore.some(Boolean);
    let effectiveWeights: number[];

    if (someWantMore && freeSpace > 0) {
      // Give extra weight to panels that want more (like Plottable's wantsWidth logic)
      effectiveWeights = wantsMore.map((wants, i) => (wants ? 0.1 : 0) + weights[i]);
    } else {
      effectiveWeights = weights;
    }

    proportionalSpace = calcProportionalSpace(effectiveWeights, Math.max(0, freeSpace));

    iterations++;

    // Convergence check: no progress possible
    const canImprove = freeSpace > 0 && freeSpace !== prevFreeSpace;
    if (!canImprove) break;
  }

  // ── Step 4: Check if we overflowed ──
  // Like Plottable's Table.computeLayout check:
  //   if (lastLayoutWidth > this.width()) { layout = this._iterateLayout(..., true); }
  // If total guaranteed exceeds space, do a "final offer" pass where
  // each panel's request is clamped to what it's actually offered.
  const totalGuaranteed = sum(guaranteedSizes);

  if (totalGuaranteed > spaceAfterGaps) {
    // ── FINAL OFFER PASS (isFinalOffer = true) ──
    // Priority-based compression:
    // 1. Fixed panels keep their size (rails, bars)
    // 2. Weighted panels (canvas) get at least their min
    // 3. Non-fixed, non-weighted panels (side panels) compress proportionally

    // First: sum of all minimums
    const totalMins = sum(specs.map(s => s.min));

    if (totalMins <= spaceAfterGaps) {
      // We can fit all minimums — distribute surplus proportionally
      const surplus = spaceAfterGaps - totalMins;

      // How much each panel wants above its min
      const wants = specs.map((s, i) => guaranteedSizes[i] - s.min);
      const totalWants = sum(wants.map(w => Math.max(0, w)));

      if (totalWants > 0) {
        guaranteedSizes = specs.map((s, i) => {
          const want = Math.max(0, wants[i]);
          const share = totalWants > 0 ? (want / totalWants) * surplus : 0;
          return Math.round(s.min + share);
        });
      } else {
        guaranteedSizes = specs.map(s => s.min);
      }
    } else {
      // Extreme case: even minimums don't fit.
      // Give fixed panels their min, then proportionally distribute rest.
      const fixedTotal = sum(specs.filter(s => s.fixed).map(s => s.min));
      const flexSpace = Math.max(0, spaceAfterGaps - fixedTotal);
      const flexMins = specs.filter(s => !s.fixed).map(s => s.min);
      const flexTotal = sum(flexMins);

      guaranteedSizes = specs.map(s => {
        if (s.fixed) return s.min;
        if (flexTotal === 0) return 0;
        return Math.round((s.min / flexTotal) * flexSpace);
      });
    }

    // After final offer, no proportional space — everything is guaranteed
    proportionalSpace = new Array(n).fill(0);
  } else {
    // ── Step 5: Normal case — distribute remaining space by real weights ──
    freeSpace = spaceAfterGaps - sum(guaranteedSizes);
    proportionalSpace = calcProportionalSpace(weights, Math.max(0, freeSpace));
  }

  // ── Step 6: Compute final sizes and offsets ──
  const sizes = new Map<string, number>();
  const offsets = new Map<string, number>();
  let offset = 0;

  for (let i = 0; i < n; i++) {
    const finalSize = Math.max(0, Math.round(guaranteedSizes[i] + proportionalSpace[i]));
    sizes.set(specs[i].id, finalSize);
    offsets.set(specs[i].id, Math.round(offset));
    offset += finalSize + gap;
  }

  // Also set collapsed/hidden panels to size 0
  for (const spec of allSpecs) {
    if (spec.visibility !== 'visible') {
      sizes.set(spec.id, 0);
      offsets.set(spec.id, 0);
    }
  }

  const consumed = sum(Array.from(sizes.values())) + totalGap;

  return {
    sizes,
    offsets,
    consumed,
    free: Math.max(0, availableSpace - consumed),
  };
}

// ── Helpers (mirrors Plottable's Table._calcProportionalSpace) ──

function calcProportionalSpace(weights: number[], freeSpace: number): number[] {
  const total = sum(weights);
  if (total === 0) return weights.map(() => 0);
  return weights.map(w => (freeSpace * w) / total);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function sum(arr: number[]): number {
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s;
}

// ============================================================================
// CSS VARIABLE GENERATOR
// ============================================================================

/**
 * Converts panel layouts into CSS custom properties that DataMap can consume.
 * This is the bridge between the negotiation engine and the visual layout.
 *
 * Generated vars:
 *   --layout-{id}-size:       computed size in px
 *   --layout-{id}-offset:     computed offset in px
 *   --layout-{id}-visibility: 'visible' | 'collapsed' | 'hidden'
 *   --layout-{id}-display:    CSS display value
 *   --layout-canvas-flex:     flex-grow for the canvas (catches rounding errors)
 */
function generateCSSVars(
  hResult: NegotiationOutput,
  vResult: NegotiationOutput,
  allSpecs: LayoutSpec[],
): Record<string, string> {
  const vars: Record<string, string> = {};

  for (const spec of allSpecs) {
    const result = spec.axis === 'horizontal' ? hResult : vResult;
    const size = result.sizes.get(spec.id) ?? 0;
    const offset = result.offsets.get(spec.id) ?? 0;
    const sizeUnit = spec.axis === 'horizontal' ? 'width' : 'height';

    vars[`--layout-${spec.id}-${sizeUnit}`] = `${size}px`;
    vars[`--layout-${spec.id}-offset`] = `${offset}px`;
    vars[`--layout-${spec.id}-visibility`] = spec.visibility;

    // Display logic: collapsed panels have 0 size but stay in DOM (for animations)
    // Hidden panels are fully removed from flow
    if (spec.visibility === 'hidden') {
      vars[`--layout-${spec.id}-display`] = 'none';
    } else if (spec.visibility === 'collapsed') {
      vars[`--layout-${spec.id}-display`] = 'block';
      vars[`--layout-${spec.id}-overflow`] = 'hidden';
    } else {
      vars[`--layout-${spec.id}-display`] = spec.axis === 'horizontal' ? 'flex' : 'block';
      vars[`--layout-${spec.id}-overflow`] = 'auto';
    }
  }

  // Canvas gets special flex treatment to absorb rounding errors
  const canvasSize = hResult.sizes.get('canvas') ?? 0;
  vars['--layout-canvas-flex'] = '1';
  vars['--layout-canvas-min-width'] = `${canvasSize}px`;

  return vars;
}

// ============================================================================
// MAIN HOOK
// ============================================================================

export function useNegotiatedLayout(
  options: UseNegotiatedLayoutOptions,
): NegotiatedLayoutResult & {
  /** Register or update a panel's layout spec */
  setPanel: (id: string, updates: Partial<Omit<LayoutSpec, 'id'>>) => void;
  /** Set panel visibility (convenience wrapper) */
  setPanelVisibility: (id: string, visibility: PanelVisibility) => void;
  /** Batch update multiple panels at once */
  batchUpdate: (updates: Array<{ id: string; changes: Partial<Omit<LayoutSpec, 'id'>> }>) => void;
  /** Force re-negotiation (e.g. after content change) */
  renegotiate: () => void;
  /** Get current spec for a panel */
  getSpec: (id: string) => LayoutSpec | undefined;
  /** Apply CSS vars to an element */
  applyToElement: (element: HTMLElement) => void;
} {
  const {
    containerRef,
    horizontalGap = 0,
    verticalGap = 0,
    maxIterations = 5,
    resizeDebounceMs = 16,
    debug = false,
  } = options;

  // ── State ──
  const [specs, setSpecs] = useState<Map<string, LayoutSpec>>(() => {
    const map = new Map<string, LayoutSpec>();
    // Initialize with DataMap defaults
    for (const [id, defaults] of Object.entries(DATAMAP_PANEL_DEFAULTS)) {
      map.set(id, {
        id,
        visibility: defaults.ideal > 0 ? 'visible' : 'collapsed',
        ...defaults,
      });
    }
    return map;
  });

  const [viewport, setViewport] = useState<ViewportSize>({ width: 0, height: 0 });
  const [isNegotiating, setIsNegotiating] = useState(false);

  // ── Refs ──
  const negotiationIdRef = useRef(0);
  const resizeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevCssVarsRef = useRef<Record<string, string>>({});

  // ── ResizeObserver ──
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      setViewport(prev => {
        // Only update if actually changed (avoids infinite loops)
        if (Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1) {
          return prev;
        }
        return { width: Math.round(width), height: Math.round(height) };
      });
    };

    // Initial measurement
    measure();

    const observer = new ResizeObserver(() => {
      // Debounce resize events
      if (resizeTimerRef.current) clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = setTimeout(measure, resizeDebounceMs);
    });

    observer.observe(el);

    return () => {
      observer.disconnect();
      if (resizeTimerRef.current) clearTimeout(resizeTimerRef.current);
    };
  }, [containerRef, resizeDebounceMs]);

  // ── Run Negotiation ──
  const negotiationResult = useMemo(() => {
    if (viewport.width === 0 || viewport.height === 0) {
      return {
        panels: new Map<string, PanelLayout>(),
        cssVars: {},
        consumed: { horizontal: 0, vertical: 0 },
        free: { horizontal: 0, vertical: 0 },
      };
    }

    const allSpecs = Array.from(specs.values());

    const hSpecs = allSpecs.filter(s => s.axis === 'horizontal');
    const vSpecs = allSpecs.filter(s => s.axis === 'vertical');

    if (debug) {
      console.group('[NegotiatedLayout] Negotiating');
      console.log('Viewport:', viewport);
      console.log('H-specs:', hSpecs.map(s => `${s.id}:${s.visibility}(${s.min}-${s.ideal}-${s.max} w${s.weight})`));
      console.log('V-specs:', vSpecs.map(s => `${s.id}:${s.visibility}(${s.min}-${s.ideal}-${s.max} w${s.weight})`));
    }

    const hResult = negotiate({
      specs: hSpecs,
      availableSpace: viewport.width,
      gap: horizontalGap,
      maxIterations,
    });

    const vResult = negotiate({
      specs: vSpecs,
      availableSpace: viewport.height,
      gap: verticalGap,
      maxIterations,
    });

    // Build PanelLayout map
    const panels = new Map<string, PanelLayout>();
    for (const spec of allSpecs) {
      const result = spec.axis === 'horizontal' ? hResult : vResult;
      panels.set(spec.id, {
        id: spec.id,
        size: result.sizes.get(spec.id) ?? 0,
        offset: result.offsets.get(spec.id) ?? 0,
        visibility: spec.visibility,
        axis: spec.axis,
      });
    }

    const cssVars = generateCSSVars(hResult, vResult, allSpecs);

    if (debug) {
      console.log('H-result:', Object.fromEntries(hResult.sizes));
      console.log('V-result:', Object.fromEntries(vResult.sizes));
      console.log('CSS vars:', cssVars);
      console.groupEnd();
    }

    return {
      panels,
      cssVars,
      consumed: { horizontal: hResult.consumed, vertical: vResult.consumed },
      free: { horizontal: hResult.free, vertical: vResult.free },
    };
  }, [specs, viewport, horizontalGap, verticalGap, maxIterations, debug]);

  // ── Panel Mutation API ──
  const setPanel = useCallback((id: string, updates: Partial<Omit<LayoutSpec, 'id'>>) => {
    setSpecs(prev => {
      const existing = prev.get(id);
      if (!existing) {
        if (debug) console.warn(`[NegotiatedLayout] Unknown panel: ${id}`);
        return prev;
      }

      const updated = { ...existing, ...updates };

      // Check if anything actually changed
      const changed = Object.keys(updates).some(
        key => (existing as any)[key] !== (updated as any)[key]
      );
      if (!changed) return prev;

      const next = new Map(prev);
      next.set(id, updated);
      return next;
    });
  }, [debug]);

  const setPanelVisibility = useCallback((id: string, visibility: PanelVisibility) => {
    setPanel(id, { visibility });
  }, [setPanel]);

  const batchUpdate = useCallback((updates: Array<{ id: string; changes: Partial<Omit<LayoutSpec, 'id'>> }>) => {
    setSpecs(prev => {
      const next = new Map(prev);
      let anyChanged = false;

      for (const { id, changes } of updates) {
        const existing = next.get(id);
        if (!existing) continue;

        const updated = { ...existing, ...changes };
        const changed = Object.keys(changes).some(
          key => (existing as any)[key] !== (updated as any)[key]
        );

        if (changed) {
          next.set(id, updated);
          anyChanged = true;
        }
      }

      return anyChanged ? next : prev;
    });
  }, []);

  const renegotiate = useCallback(() => {
    // Force re-measurement + re-negotiation by bumping viewport by epsilon
    const el = containerRef.current;
    if (el) {
      const { width, height } = el.getBoundingClientRect();
      setViewport({ width: Math.round(width), height: Math.round(height) });
    }
  }, [containerRef]);

  const getSpec = useCallback((id: string): LayoutSpec | undefined => {
    return specs.get(id);
  }, [specs]);

  // ── Apply CSS vars to element ──
  const applyToElement = useCallback((element: HTMLElement) => {
    const vars = negotiationResult.cssVars;

    // Remove old vars that no longer exist
    const prev = prevCssVarsRef.current;
    for (const key of Object.keys(prev)) {
      if (!(key in vars)) {
        element.style.removeProperty(key);
      }
    }

    // Set new vars
    for (const [key, value] of Object.entries(vars)) {
      element.style.setProperty(key, value);
    }

    prevCssVarsRef.current = vars;
  }, [negotiationResult.cssVars]);

  // ── Auto-apply CSS vars to container ──
  useEffect(() => {
    const el = containerRef.current;
    if (el && Object.keys(negotiationResult.cssVars).length > 0) {
      applyToElement(el);
    }
  }, [containerRef, negotiationResult.cssVars, applyToElement]);

  return {
    ...negotiationResult,
    isNegotiating,
    setPanel,
    setPanelVisibility,
    batchUpdate,
    renegotiate,
    getSpec,
    applyToElement,
  };
}

// ============================================================================
// CONVENIENCE: Panel preset applier
// ============================================================================

/**
 * Helper to apply presets when panels open/close.
 * Usage in DataMap:
 *
 *   const layout = useNegotiatedLayout({ containerRef });
 *
 *   // When left panel changes:
 *   applyPanelPreset(layout, 'leftPanel', left, LEFT_PANEL_PRESETS);
 *
 *   // When bottom tray changes:
 *   applyPanelPreset(layout, 'bottomTray', bottom, TRAY_PRESETS);
 */
export function applyPanelPreset<T extends string>(
  layout: Pick<ReturnType<typeof useNegotiatedLayout>, 'setPanel'>,
  panelId: string,
  mode: T,
  presets: Record<T, { min: number; ideal: number; max: number }>,
) {
  const preset = presets[mode];
  if (!preset) return;

  layout.setPanel(panelId, {
    min: preset.min,
    ideal: preset.ideal,
    max: preset.max,
    visibility: preset.ideal > 0 ? 'visible' : 'collapsed',
  });
}

// ============================================================================
// RESPONSIVE BREAKPOINTS
// ============================================================================

/**
 * Adjusts panel specs based on viewport width.
 * Call this inside a useEffect watching viewport changes.
 *
 * Mirrors DataMap's existing @media queries but makes them dynamic.
 */
export function applyResponsiveBreakpoints(
  layout: Pick<ReturnType<typeof useNegotiatedLayout>, 'batchUpdate'>,
  viewportWidth: number,
) {
  if (viewportWidth <= 640) {
    // Mobile: panels overlay, full width
    layout.batchUpdate([
      { id: 'leftPanel', changes: { max: 99999 } },  // full width overlay
      { id: 'rightPanel', changes: { max: 99999 } },
      { id: 'leftRail', changes: { visibility: 'hidden' as PanelVisibility } },
      { id: 'rightRail', changes: { visibility: 'hidden' as PanelVisibility } },
    ]);
  } else if (viewportWidth <= 900) {
    // Tablet: narrower panels, hide vitals (handled in CSS)
    layout.batchUpdate([
      { id: 'leftPanel', changes: { ideal: 240, max: 240 } },
      { id: 'rightPanel', changes: { ideal: 240, max: 240 } },
      { id: 'leftRail', changes: { visibility: 'visible' as PanelVisibility } },
      { id: 'rightRail', changes: { visibility: 'visible' as PanelVisibility } },
    ]);
  } else {
    // Desktop: standard sizes
    layout.batchUpdate([
      { id: 'leftPanel', changes: { ideal: 280, max: 360 } },
      { id: 'rightPanel', changes: { ideal: 280, max: 360 } },
      { id: 'leftRail', changes: { visibility: 'visible' as PanelVisibility } },
      { id: 'rightRail', changes: { visibility: 'visible' as PanelVisibility } },
    ]);
  }
}
