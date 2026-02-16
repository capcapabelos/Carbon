// ============================================================================
// lib/interactions/scales/GraphScales.ts — System 4: Graph Scale System
// ============================================================================
//
// Port of Plottable's scale architecture adapted for knowledge graphs:
//
//   Scale (base)
//     ├─ TypeColorScale     — categorical: type_id → color
//     ├─ QuantitativeScale  — numerical: number → number
//     │   ├─ ConfidenceScale   — confidence [0,1] → opacity [0.3, 1.0]
//     │   ├─ ConnectionScale   — connectionCount → nodeRadius (log)
//     │   └─ StrengthScale     — link strength → edge width
//     └─ InterpolatedColorScale — numerical: number → color gradient
//         └─ ActivityHeatScale  — timestamp → heat color
//
// KEY PATTERNS FROM PLOTTABLE:
//   - domain/range separation with onUpdate callbacks
//   - IncludedValuesProviders for auto-domain expansion
//   - updateId for cache invalidation without deep equality
//   - padProportion for breathing room on edges
//   - snappingDomainEnabled for "nice" tick values
//   - Loop-lightening when colors exhaust (TypeColorScale)
//
// ============================================================================

import {
  interpolateGradient,
  lightenColor,
  hexToRgba,
  contrastTextColor,
  GRADIENT_HEAT,
  GRADIENT_ACTIVITY,
  GRADIENT_CONFIDENCE,
  type ColorStop,
} from './colorInterpolation';

// ============================================================================
// BASE SCALE
// ============================================================================

export type UpdateCallback = (scale: Scale<any, any>) => void;

/**
 * Base scale class. Maps a domain value to a range value.
 *
 * Plottable pattern:
 *   - Listeners registered via onUpdate(), fired when domain/range changes
 *   - updateId increments on every change for cache invalidation
 *   - Domain can be set manually or auto-computed from data
 */
export abstract class Scale<D, R> {

  protected _domain: D[] = [];
  protected _range: R[] = [];
  private _callbacks: Set<UpdateCallback> = new Set();
  private _updateId: number = 0;

  /** Unique ID that increments on every update. Use for useMemo deps. */
  get updateId(): number { return this._updateId; }

  /** Register a callback for domain/range changes */
  onUpdate(cb: UpdateCallback): this {
    this._callbacks.add(cb);
    return this;
  }

  /** Unregister a callback */
  offUpdate(cb: UpdateCallback): this {
    this._callbacks.delete(cb);
    return this;
  }

  /** Get current domain */
  domain(): D[];
  /** Set domain */
  domain(values: D[]): this;
  domain(values?: D[]): D[] | this {
    if (values === undefined) return [...this._domain];
    this._domain = [...values];
    this._fireUpdate();
    return this;
  }

  /** Get current range */
  range(): R[];
  /** Set range */
  range(values: R[]): this;
  range(values?: R[]): R[] | this {
    if (values === undefined) return [...this._range];
    this._range = [...values];
    this._fireUpdate();
    return this;
  }

  /** Map a domain value to a range value */
  abstract scale(value: D): R;

  /** Fire update callbacks */
  protected _fireUpdate(): void {
    this._updateId++;
    for (const cb of this._callbacks) {
      cb(this);
    }
  }
}

// ============================================================================
// QUANTITATIVE SCALE
// ============================================================================

export type ScaleTransform = 'linear' | 'log' | 'sqrt' | 'pow2';

export interface QuantitativeScaleConfig {
  /** Transform function applied to domain values */
  transform: ScaleTransform;
  /** Padding proportion on each side of the domain (0-0.5) */
  padProportion: number;
  /** Snap domain to "nice" round numbers */
  snappingEnabled: boolean;
  /** Expand single-value domains by this amount on each side */
  singleValueExpansion: number;
  /** Clamp output to range bounds */
  clamp: boolean;
}

const DEFAULT_QUANT_CONFIG: QuantitativeScaleConfig = {
  transform: 'linear',
  padProportion: 0.05,
  snappingEnabled: false,
  singleValueExpansion: 1,
  clamp: true,
};

/**
 * Numerical scale: maps a continuous numeric domain to a continuous range.
 *
 * Plottable patterns:
 *   - padProportion adds breathing room so data doesn't touch edges
 *   - snappingEnabled rounds domain bounds to "nice" values
 *   - _expandSingleValueDomain handles the case where min === max
 *   - Supports linear, log, sqrt, pow2 transforms
 */
export class QuantitativeScale extends Scale<number, number> {

  private config: QuantitativeScaleConfig;
  private _includedValues: Set<number> = new Set();

  constructor(config: Partial<QuantitativeScaleConfig> = {}) {
    super();
    this.config = { ...DEFAULT_QUANT_CONFIG, ...config };
    this._domain = [0, 1];
    this._range = [0, 1];
  }

  /** Include a value in domain calculations (like Plottable's IncludedValuesProvider) */
  addIncludedValue(value: number): this {
    this._includedValues.add(value);
    return this;
  }

  /** Auto-compute domain from an array of values */
  autoDomain(values: number[]): this {
    if (values.length === 0 && this._includedValues.size === 0) {
      this._domain = [0, 1];
      this._fireUpdate();
      return this;
    }

    const allValues = [...values, ...this._includedValues];
    let min = Infinity, max = -Infinity;
    for (const v of allValues) {
      if (v < min) min = v;
      if (v > max) max = v;
    }

    // Handle single value
    if (min === max) {
      const exp = this.config.singleValueExpansion;
      min = min - exp;
      max = max + exp;
    }

    // Padding
    const pad = this.config.padProportion;
    if (pad > 0) {
      const span = max - min;
      min -= span * pad;
      max += span * pad;
    }

    // Snapping to nice values
    if (this.config.snappingEnabled) {
      min = this._niceFloor(min);
      max = this._niceCeil(max);
    }

    this._domain = [min, max];
    this._fireUpdate();
    return this;
  }

  /** Map domain value → range value */
  scale(value: number): number {
    const [dMin, dMax] = this._domain;
    const [rMin, rMax] = this._range;
    const dSpan = dMax - dMin;
    if (dSpan === 0) return (rMin + rMax) / 2;

    // Apply transform
    const tValue = this._applyTransform(value);
    const tMin = this._applyTransform(dMin);
    const tMax = this._applyTransform(dMax);
    const tSpan = tMax - tMin;
    if (tSpan === 0) return (rMin + rMax) / 2;

    // Linear interpolation in transformed space
    let t = (tValue - tMin) / tSpan;

    // Clamp
    if (this.config.clamp) {
      t = Math.max(0, Math.min(1, t));
    }

    return rMin + t * (rMax - rMin);
  }

  /** Inverse: range value → domain value */
  invert(rangeValue: number): number {
    const [dMin, dMax] = this._domain;
    const [rMin, rMax] = this._range;
    const rSpan = rMax - rMin;
    if (rSpan === 0) return (dMin + dMax) / 2;

    const t = (rangeValue - rMin) / rSpan;

    const tMin = this._applyTransform(dMin);
    const tMax = this._applyTransform(dMax);
    const tValue = tMin + t * (tMax - tMin);

    return this._invertTransform(tValue);
  }

  /**
   * Zoom the domain around a center value.
   * Plottable's zoom(magnifyAmount, centerValue):
   *   magnifyAmount > 1 = zoom in, < 1 = zoom out
   */
  zoom(magnifyAmount: number, centerValue?: number): this {
    const [dMin, dMax] = this._domain;
    const center = centerValue ?? (dMin + dMax) / 2;
    const span = dMax - dMin;
    const newSpan = span / magnifyAmount;
    const ratio = (center - dMin) / span;

    this._domain = [
      center - newSpan * ratio,
      center + newSpan * (1 - ratio),
    ];
    this._fireUpdate();
    return this;
  }

  /**
   * Pan the domain by an amount.
   * Plottable's pan(translateAmount).
   */
  pan(translateAmount: number): this {
    this._domain = [
      this._domain[0] + translateAmount,
      this._domain[1] + translateAmount,
    ];
    this._fireUpdate();
    return this;
  }

  /** Generate nice tick values within the domain */
  ticks(count: number = 5): number[] {
    const [min, max] = this._domain;
    const step = this._niceStep((max - min) / count);
    const ticks: number[] = [];
    let v = Math.ceil(min / step) * step;
    while (v <= max) {
      ticks.push(Math.round(v * 1e10) / 1e10); // avoid float artifacts
      v += step;
    }
    return ticks;
  }

  // ── Private ──

  private _applyTransform(v: number): number {
    switch (this.config.transform) {
      case 'log': return v > 0 ? Math.log(v) : 0;
      case 'sqrt': return v >= 0 ? Math.sqrt(v) : 0;
      case 'pow2': return v * v;
      default: return v;
    }
  }

  private _invertTransform(v: number): number {
    switch (this.config.transform) {
      case 'log': return Math.exp(v);
      case 'sqrt': return v * v;
      case 'pow2': return v >= 0 ? Math.sqrt(v) : 0;
      default: return v;
    }
  }

  private _niceStep(rawStep: number): number {
    const exp = Math.floor(Math.log10(Math.abs(rawStep) || 1));
    const frac = rawStep / Math.pow(10, exp);
    let nice: number;
    if (frac <= 1.5) nice = 1;
    else if (frac <= 3) nice = 2;
    else if (frac <= 7) nice = 5;
    else nice = 10;
    return nice * Math.pow(10, exp);
  }

  private _niceFloor(v: number): number {
    const step = this._niceStep(Math.abs(v) || 1);
    return Math.floor(v / step) * step;
  }

  private _niceCeil(v: number): number {
    const step = this._niceStep(Math.abs(v) || 1);
    return Math.ceil(v / step) * step;
  }
}

// ============================================================================
// TYPE COLOR SCALE
// ============================================================================

/** Default palette — high-contrast, accessible colors */
const DEFAULT_PALETTE: string[] = [
  '#4FC3F7', // cyan
  '#66BB6A', // green
  '#FFA726', // orange
  '#AB47BC', // purple
  '#EC407A', // pink
  '#26A69A', // teal
  '#5C6BC0', // indigo
  '#8D6E63', // brown
  '#78909C', // blue-grey
  '#FF7043', // deep orange
  '#9CCC65', // light green
  '#7E57C2', // deep purple
  '#29B6F6', // light blue
  '#FDD835', // yellow
  '#EF5350', // red
  '#42A5F5', // blue
];

/**
 * Categorical color scale: maps string keys → hex colors.
 *
 * Plottable patterns:
 *   - Auto-domain: new keys get the next color in the palette
 *   - Loop-lightening: when palette exhausted, generates lighter variants
 *   - Override: manually assign colors to specific keys
 *   - updateId for cache invalidation
 */
export class TypeColorScale extends Scale<string, string> {

  private _palette: string[];
  private _assignments: Map<string, string> = new Map();
  private _overrides: Map<string, string> = new Map();
  private _nextIndex: number = 0;
  private _lightenLoop: number = 0;

  constructor(palette: string[] = DEFAULT_PALETTE) {
    super();
    this._palette = [...palette];
  }

  /** Get the assigned color for a type ID */
  scale(typeId: string): string {
    // Check override first
    const override = this._overrides.get(typeId);
    if (override) return override;

    // Check existing assignment
    const existing = this._assignments.get(typeId);
    if (existing) return existing;

    // Assign next color
    const color = this._nextColor();
    this._assignments.set(typeId, color);
    this._fireUpdate();
    return color;
  }

  /** Manually override a type's color */
  setOverride(typeId: string, color: string): this {
    this._overrides.set(typeId, color);
    this._fireUpdate();
    return this;
  }

  /** Remove a manual override */
  removeOverride(typeId: string): this {
    this._overrides.delete(typeId);
    this._fireUpdate();
    return this;
  }

  /** Set all overrides at once (e.g. from ontology type colors) */
  setOverrides(overrides: Map<string, string> | Record<string, string>): this {
    this._overrides.clear();
    if (overrides instanceof Map) {
      for (const [k, v] of overrides) this._overrides.set(k, v);
    } else {
      for (const [k, v] of Object.entries(overrides)) this._overrides.set(k, v);
    }
    this._fireUpdate();
    return this;
  }

  /**
   * Auto-assign colors from data.
   * Processes all type IDs and assigns colors in palette order.
   * Existing assignments are preserved.
   */
  autoDomain(typeIds: string[]): this {
    for (const typeId of typeIds) {
      if (!this._assignments.has(typeId) && !this._overrides.has(typeId)) {
        this._assignments.set(typeId, this._nextColor());
      }
    }
    this._fireUpdate();
    return this;
  }

  /** Get all current assignments (overrides + auto) */
  getAllAssignments(): Map<string, string> {
    const result = new Map<string, string>();
    for (const [k, v] of this._assignments) result.set(k, v);
    for (const [k, v] of this._overrides) result.set(k, v);
    return result;
  }

  /** Get the text color that contrasts with a type's background */
  textColor(typeId: string): string {
    return contrastTextColor(this.scale(typeId));
  }

  /** Reset all auto-assignments (keep overrides) */
  reset(): this {
    this._assignments.clear();
    this._nextIndex = 0;
    this._lightenLoop = 0;
    this._fireUpdate();
    return this;
  }

  // ── Private ──

  /**
   * Get the next color from the palette.
   * When palette is exhausted, loop back with lightening.
   * Plottable's Color scale loop-lightening pattern.
   */
  private _nextColor(): string {
    const idx = this._nextIndex % this._palette.length;

    if (this._nextIndex >= this._palette.length) {
      // Loop with lightening
      this._lightenLoop = Math.floor(this._nextIndex / this._palette.length);
    }

    this._nextIndex++;

    const baseColor = this._palette[idx];
    if (this._lightenLoop === 0) return baseColor;

    // Progressive lightening: 25% per loop
    const factor = Math.min(0.75, this._lightenLoop * 0.25);
    return lightenColor(baseColor, factor);
  }
}

// ============================================================================
// INTERPOLATED COLOR SCALE
// ============================================================================

/**
 * Maps a continuous numeric domain to colors via L*a*b* interpolation.
 *
 * Plottable's InterpolatedColor:
 *   - Uses perceptually uniform L*a*b* space
 *   - Supports any number of color stops
 *   - Transform (linear/log/sqrt/pow2) applied before interpolation
 */
export class InterpolatedColorScale extends Scale<number, string> {

  private _stops: ColorStop[];
  private _transform: ScaleTransform;

  constructor(
    stops: ColorStop[] = GRADIENT_HEAT,
    transform: ScaleTransform = 'linear',
  ) {
    super();
    this._stops = [...stops];
    this._transform = transform;
    this._domain = [0, 1];
  }

  /** Set gradient stops */
  setStops(stops: ColorStop[]): this {
    this._stops = [...stops];
    this._fireUpdate();
    return this;
  }

  /** Set transform function */
  setTransform(transform: ScaleTransform): this {
    this._transform = transform;
    this._fireUpdate();
    return this;
  }

  /** Auto-compute domain from values */
  autoDomain(values: number[]): this {
    if (values.length === 0) {
      this._domain = [0, 1];
      this._fireUpdate();
      return this;
    }

    let min = Infinity, max = -Infinity;
    for (const v of values) {
      if (v < min) min = v;
      if (v > max) max = v;
    }

    if (min === max) {
      min -= 1;
      max += 1;
    }

    this._domain = [min, max];
    this._fireUpdate();
    return this;
  }

  /** Map a domain value to a color */
  scale(value: number): string {
    const [dMin, dMax] = this._domain;
    const dSpan = dMax - dMin;
    if (dSpan === 0) return interpolateGradient(this._stops, 0.5);

    // Apply transform
    const tValue = this._applyTransform(value);
    const tMin = this._applyTransform(dMin);
    const tMax = this._applyTransform(dMax);
    const tSpan = tMax - tMin;
    if (tSpan === 0) return interpolateGradient(this._stops, 0.5);

    const t = Math.max(0, Math.min(1, (tValue - tMin) / tSpan));
    return interpolateGradient(this._stops, t);
  }

  /** Get the rgba version with alpha */
  scaleWithAlpha(value: number, alpha: number): string {
    const hex = this.scale(value);
    return hexToRgba(hex, alpha);
  }

  private _applyTransform(v: number): number {
    switch (this._transform) {
      case 'log': return v > 0 ? Math.log(v) : 0;
      case 'sqrt': return v >= 0 ? Math.sqrt(v) : 0;
      case 'pow2': return v * v;
      default: return v;
    }
  }
}

// ============================================================================
// SPECIALIZED GRAPH SCALES
// ============================================================================

/**
 * Maps confidence [0, 1] → visual opacity [minOpacity, 1.0].
 *
 * Low confidence entities appear more transparent.
 * Uses padProportion to prevent completely invisible entities.
 */
export class ConfidenceScale extends QuantitativeScale {
  constructor(minOpacity: number = 0.3) {
    super({ transform: 'linear', padProportion: 0, clamp: true });
    this.domain([0, 1]);
    this.range([minOpacity, 1.0]);
  }

  /** Convenience: also returns the visual effect description */
  describe(confidence: number): { opacity: number; label: string } {
    const opacity = this.scale(confidence);
    let label: string;
    if (confidence >= 0.8) label = 'high';
    else if (confidence >= 0.5) label = 'medium';
    else if (confidence >= 0.2) label = 'low';
    else label = 'very low';
    return { opacity, label };
  }
}

/**
 * Maps connectionCount → nodeRadius.
 *
 * Uses log transform so hubs don't become gigantic.
 * A node with 100 connections is larger than one with 10,
 * but not 10x larger.
 */
export class ConnectionScale extends QuantitativeScale {
  constructor(
    minRadius: number = 20,
    maxRadius: number = 44,
  ) {
    super({ transform: 'log', padProportion: 0.1, clamp: true });
    this.range([minRadius, maxRadius]);
    // Domain auto-set from data
    this.addIncludedValue(0); // ensure 0 connections maps to minRadius
  }

  /**
   * Auto-set domain from connection counts.
   * Includes 0 as minimum (isolated nodes) and the max observed count.
   */
  autoDomainFromCounts(counts: number[]): this {
    // For log scale, shift domain to start at 1 (log(0) is undefined)
    const allCounts = [1, ...counts.map(c => Math.max(1, c))];
    return this.autoDomain(allCounts);
  }
}

/**
 * Maps link strength [0, 1] → edge visual properties.
 *
 * Provides both width and opacity scaling.
 */
export class StrengthScale extends QuantitativeScale {
  private _opacityRange: [number, number];

  constructor(
    minWidth: number = 0.5,
    maxWidth: number = 3,
    minOpacity: number = 0.1,
    maxOpacity: number = 0.7,
  ) {
    super({ transform: 'linear', padProportion: 0, clamp: true });
    this.domain([0, 1]);
    this.range([minWidth, maxWidth]);
    this._opacityRange = [minOpacity, maxOpacity];
  }

  /** Get scaled width for a strength value */
  scaledWidth(strength: number): number {
    return this.scale(strength);
  }

  /** Get scaled opacity for a strength value */
  scaledOpacity(strength: number): number {
    const t = Math.max(0, Math.min(1, strength));
    return this._opacityRange[0] + t * (this._opacityRange[1] - this._opacityRange[0]);
  }
}

/**
 * Maps timestamps → heat colors for activity visualization.
 *
 * Recent activity = warm/bright, old activity = cool/dark.
 * Uses sqrt transform to give more visual range to recent activity.
 */
export class ActivityHeatScale extends InterpolatedColorScale {

  constructor(gradient: ColorStop[] = GRADIENT_ACTIVITY) {
    super(gradient, 'sqrt');
  }

  /**
   * Auto-set domain from timestamps.
   * Newest timestamp maps to 1.0 (hot), oldest to 0.0 (cold).
   */
  autoDomainFromTimestamps(timestamps: number[]): this {
    return this.autoDomain(timestamps);
  }

  /**
   * Convenience: compute the heat color for an entity's updated_at.
   * @param updatedAt - ISO timestamp or epoch ms
   * @param now - Current time in epoch ms (defaults to Date.now())
   */
  heatColor(updatedAt: string | number, now?: number): string {
    const ts = typeof updatedAt === 'string' ? new Date(updatedAt).getTime() : updatedAt;
    return this.scale(ts);
  }
}

// ============================================================================
// FACTORY — convenient creation of all graph scales
// ============================================================================

export interface GraphScaleSet {
  /** Type ID → color (categorical) */
  typeColor: TypeColorScale;
  /** Confidence [0,1] → opacity */
  confidence: ConfidenceScale;
  /** Connection count → node radius */
  connection: ConnectionScale;
  /** Link strength → edge width */
  strength: StrengthScale;
  /** Timestamp → heat color */
  activityHeat: ActivityHeatScale;
}

/**
 * Create a complete set of graph scales with sensible defaults.
 *
 * @param ontologyColors - Map of type_id → color from ontology (optional)
 * @returns All scales pre-configured
 */
export function createGraphScales(
  ontologyColors?: Map<string, string> | Record<string, string>,
): GraphScaleSet {
  const typeColor = new TypeColorScale();
  if (ontologyColors) {
    typeColor.setOverrides(ontologyColors);
  }

  return {
    typeColor,
    confidence: new ConfidenceScale(0.3),
    connection: new ConnectionScale(20, 44),
    strength: new StrengthScale(0.5, 3, 0.1, 0.7),
    activityHeat: new ActivityHeatScale(),
  };
}