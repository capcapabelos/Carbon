// lib/map/pin.ts
// ═══════════════════════════════════════════════════════════════════
// Fixed teardrop map pin as inline SVG markup for react-map-gl <Marker>.
// Rendered in the DOM rather than via deck.gl's IconLayer: that path
// fetch()es every icon URL, and a strict CSP (connect-src) blocks `data:`
// URIs — DOM/SVG needs no network and stays crisp at any zoom. Constant
// pixel size, no clustering. Shared by the Map app (MapDataLayer) and the
// object-type map (ObjectTypeMapView).
// ═══════════════════════════════════════════════════════════════════

const DEFAULT_COLOR = '#1AB7B4';

/** Pin footprint (px) and the hover / selected scale factors. */
export const PIN_W = 26;
export const PIN_H = 36;
export const PIN_SCALE_HOVER = 1.18;
export const PIN_SCALE_SELECTED = 1.34;

// The pin SVG is injected via dangerouslySetInnerHTML and its colour is
// user-controlled (object-type definitions; resolveColor passes non-camo
// values through verbatim). Accept only well-formed CSS colour shapes so a
// crafted value can never break out of the fill="…" attribute.
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB = /^rgba?\(\s*[\d.%]+\s*,\s*[\d.%]+\s*,\s*[\d.%]+\s*(?:,\s*[\d.%]+\s*)?\)$/i;
const NAMED = /^[a-z]{3,20}$/i; // CSS named colours (red, steelblue, …)
// Keywords that pass NAMED but aren't a paintable colour — they'd render an
// invisible (none/transparent) or black pin, so fall back to the brand default.
const NON_PAINT = new Set(['none', 'transparent', 'inherit', 'initial', 'unset', 'revert', 'currentcolor']);

function safeColor(color: string | undefined): string {
  const c = (color || '').trim();
  if (HEX.test(c) || RGB.test(c)) return c;
  if (NAMED.test(c) && !NON_PAINT.has(c.toLowerCase())) return c;
  return DEFAULT_COLOR;
}

/** Inline SVG markup for a teardrop pin (tip at bottom-centre). */
export function pinSvgMarkup(color: string): string {
  const c = safeColor(color);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PIN_W}" height="${PIN_H}" viewBox="0 0 26 37" `
    + `style="display:block;filter:drop-shadow(0 1px 1.5px rgba(0,0,0,.35))">`
    + `<path d="M13 1C19.6 1 25 6.4 25 13C25 19 19 27 13 37C7 27 1 19 1 13C1 6.4 6.4 1 13 1Z" `
    + `fill="${c}" stroke="#ffffff" stroke-width="1.1"/>`
    + `<circle cx="13" cy="13" r="5" fill="#ffffff"/>`
    + `</svg>`
  );
}
