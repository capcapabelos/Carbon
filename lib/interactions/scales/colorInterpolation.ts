// ============================================================================
// lib/interaction/scales/colorInterpolation.ts — Color Math Utilities
// ============================================================================
//
// Port of Plottable's InterpolatedColor internals:
//   - sRGB ↔ CIE XYZ ↔ CIE L*a*b* conversions
//   - Perceptually uniform interpolation in L*a*b* space
//   - Multi-stop gradient generation
//   - Loop-lightening for palette extension (from Color scale)
//   - Hex/RGB utilities
//
// WHY L*a*b*:
//   RGB interpolation produces muddy browns midway between complementary
//   colors. L*a*b* is perceptually uniform — equal numerical distances
//   correspond to equal perceived differences. This matters for heatmaps,
//   confidence gradients, and activity visualizations where the human eye
//   needs to accurately read magnitude from color.
//
// ============================================================================

// ============================================================================
// TYPES
// ============================================================================

export interface RGB {
  r: number; // 0-255
  g: number; // 0-255
  b: number; // 0-255
}

export interface Lab {
  L: number; // 0-100 (lightness)
  a: number; // ~-128 to 128 (green-red)
  b: number; // ~-128 to 128 (blue-yellow)
}

export interface ColorStop {
  position: number; // 0-1
  color: string;    // hex
}

// ============================================================================
// HEX ↔ RGB
// ============================================================================

/** Parse hex (#RRGGBB or #RGB) to RGB */
export function hexToRgb(hex: string): RGB {
  let h = hex.replace('#', '');
  if (h.length === 3) {
    h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  }
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

/** RGB to hex string */
export function rgbToHex(rgb: RGB): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(rgb.r).toString(16).padStart(2, '0');
  const g = clamp(rgb.g).toString(16).padStart(2, '0');
  const b = clamp(rgb.b).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}

/** Hex to rgba() CSS string */
export function hexToRgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ============================================================================
// sRGB ↔ CIE XYZ ↔ CIE L*a*b*
// ============================================================================

// D65 illuminant reference white
const Xn = 0.95047;
const Yn = 1.00000;
const Zn = 1.08883;

/** sRGB component (0-255) → linear RGB (0-1) */
function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** Linear RGB (0-1) → sRGB component (0-255) */
function linearToSrgb(c: number): number {
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(Math.max(0, Math.min(1, s)) * 255);
}

/** CIE L*a*b* f(t) helper */
function labF(t: number): number {
  const delta = 6 / 29;
  return t > delta * delta * delta
    ? Math.cbrt(t)
    : t / (3 * delta * delta) + 4 / 29;
}

/** CIE L*a*b* f⁻¹(t) helper */
function labFInv(t: number): number {
  const delta = 6 / 29;
  return t > delta
    ? t * t * t
    : 3 * delta * delta * (t - 4 / 29);
}

/** RGB → CIE L*a*b* */
export function rgbToLab(rgb: RGB): Lab {
  // sRGB → linear RGB
  const lr = srgbToLinear(rgb.r);
  const lg = srgbToLinear(rgb.g);
  const lb = srgbToLinear(rgb.b);

  // Linear RGB → CIE XYZ (D65)
  const x = 0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.0721750 * lb;
  const z = 0.0193339 * lr + 0.1191920 * lg + 0.9503041 * lb;

  // XYZ → L*a*b*
  const fx = labF(x / Xn);
  const fy = labF(y / Yn);
  const fz = labF(z / Zn);

  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

/** CIE L*a*b* → RGB */
export function labToRgb(lab: Lab): RGB {
  // L*a*b* → XYZ
  const fy = (lab.L + 16) / 116;
  const fx = lab.a / 500 + fy;
  const fz = fy - lab.b / 200;

  const x = Xn * labFInv(fx);
  const y = Yn * labFInv(fy);
  const z = Zn * labFInv(fz);

  // XYZ → linear RGB
  const lr =  3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const lg = -0.9692660 * x + 1.8760108 * y + 0.0415560 * z;
  const lb =  0.0556434 * x - 0.2040259 * y + 1.0572252 * z;

  return {
    r: linearToSrgb(lr),
    g: linearToSrgb(lg),
    b: linearToSrgb(lb),
  };
}

// ============================================================================
// L*a*b* INTERPOLATION
// ============================================================================

/**
 * Interpolate between two colors in L*a*b* space.
 *
 * @param colorA - Start color (hex)
 * @param colorB - End color (hex)
 * @param t - Interpolation factor 0-1
 * @returns Interpolated color (hex)
 */
export function interpolateLab(colorA: string, colorB: string, t: number): string {
  const a = rgbToLab(hexToRgb(colorA));
  const b = rgbToLab(hexToRgb(colorB));

  const lab: Lab = {
    L: a.L + (b.L - a.L) * t,
    a: a.a + (b.a - a.a) * t,
    b: a.b + (b.b - a.b) * t,
  };

  return rgbToHex(labToRgb(lab));
}

/**
 * Interpolate along a multi-stop gradient in L*a*b* space.
 *
 * @param stops - Array of color stops with position (0-1) and hex color
 * @param t - Position along gradient (0-1)
 * @returns Interpolated color (hex)
 */
export function interpolateGradient(stops: ColorStop[], t: number): string {
  if (stops.length === 0) return '#607D8B';
  if (stops.length === 1) return stops[0].color;

  // Clamp
  const ct = Math.max(0, Math.min(1, t));

  // Find surrounding stops
  for (let i = 0; i < stops.length - 1; i++) {
    const s0 = stops[i];
    const s1 = stops[i + 1];

    if (ct >= s0.position && ct <= s1.position) {
      const range = s1.position - s0.position;
      if (range < 0.0001) return s0.color;
      const local = (ct - s0.position) / range;
      return interpolateLab(s0.color, s1.color, local);
    }
  }

  // Beyond last stop
  return stops[stops.length - 1].color;
}

/**
 * Generate N evenly-spaced colors from a gradient.
 *
 * @param stops - Gradient color stops
 * @param n - Number of colors to generate
 * @returns Array of hex colors
 */
export function generatePalette(stops: ColorStop[], n: number): string[] {
  if (n <= 0) return [];
  if (n === 1) return [interpolateGradient(stops, 0.5)];

  const colors: string[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    colors.push(interpolateGradient(stops, t));
  }
  return colors;
}

// ============================================================================
// LOOP-LIGHTENING (from Plottable's Color scale)
// ============================================================================

/**
 * Lighten a hex color by a factor.
 * Used when the palette runs out of colors — generates lighter variants.
 *
 * Plottable's approach: when there are more categories than colors in the
 * range, it loops back and lightens. Each loop is progressively lighter.
 *
 * @param hex - Source color
 * @param factor - Lightening factor 0-1 (0 = no change, 1 = white)
 * @returns Lightened hex color
 */
export function lightenColor(hex: string, factor: number): string {
  const lab = rgbToLab(hexToRgb(hex));
  // Increase L* toward 100 (white)
  lab.L = lab.L + (100 - lab.L) * factor;
  // Reduce chroma slightly for more natural pastels
  lab.a *= (1 - factor * 0.3);
  lab.b *= (1 - factor * 0.3);
  return rgbToHex(labToRgb(lab));
}

/**
 * Darken a hex color by a factor.
 *
 * @param hex - Source color
 * @param factor - Darkening factor 0-1 (0 = no change, 1 = black)
 * @returns Darkened hex color
 */
export function darkenColor(hex: string, factor: number): string {
  const lab = rgbToLab(hexToRgb(hex));
  lab.L *= (1 - factor);
  lab.a *= (1 - factor * 0.2);
  lab.b *= (1 - factor * 0.2);
  return rgbToHex(labToRgb(lab));
}

// ============================================================================
// PERCEIVED BRIGHTNESS
// ============================================================================

/**
 * Calculate perceived brightness of a color (0-1).
 * Uses the sRGB luminance formula.
 * Useful for deciding text color (white vs black) on a colored background.
 */
export function perceivedBrightness(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  // ITU-R BT.709
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * Get the best text color (white or black) for a given background.
 */
export function contrastTextColor(bgHex: string): string {
  return perceivedBrightness(bgHex) > 0.5 ? '#1a1d26' : '#ffffff';
}

// ============================================================================
// PREDEFINED GRADIENTS
// ============================================================================

/** Cool-to-warm: blue → cyan → yellow → orange → red */
export const GRADIENT_HEAT: ColorStop[] = [
  { position: 0.0, color: '#1565C0' },  // deep blue
  { position: 0.25, color: '#4FC3F7' }, // cyan
  { position: 0.5, color: '#FDD835' },  // yellow
  { position: 0.75, color: '#FF9800' }, // orange
  { position: 1.0, color: '#E53935' },  // red
];

/** Activity: dark → cyan → white */
export const GRADIENT_ACTIVITY: ColorStop[] = [
  { position: 0.0, color: '#1a1d26' },  // near black
  { position: 0.3, color: '#0D47A1' },  // deep blue
  { position: 0.6, color: '#4FC3F7' },  // cyan
  { position: 0.85, color: '#B3E5FC' }, // light cyan
  { position: 1.0, color: '#ffffff' },  // white
];

/** Confidence: muted → vivid */
export const GRADIENT_CONFIDENCE: ColorStop[] = [
  { position: 0.0, color: '#455A64' },  // muted grey-blue
  { position: 0.5, color: '#66BB6A' },  // green
  { position: 1.0, color: '#4FC3F7' },  // cyan
];

/** Diverging: red → neutral → blue (for positive/negative) */
export const GRADIENT_DIVERGING: ColorStop[] = [
  { position: 0.0, color: '#E53935' },  // red
  { position: 0.5, color: '#CFD8DC' },  // neutral grey
  { position: 1.0, color: '#1565C0' },  // blue
];