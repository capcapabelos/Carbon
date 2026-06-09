// ═══════════════════════════════════════════════════════════════════
// lib/map/pin.test.ts
//
// pinSvgMarkup() is injected via dangerouslySetInnerHTML in BOTH plotters
// (MapDataLayer line 98, ObjectTypeMapView line 426). Its `color` argument
// comes from object-type definitions (resolveColor / layer.color), which is
// USER-CONTROLLED and NOT validated upstream (resolveColor returns non-camo
// values verbatim — IconColorPicker.tsx line 428-431). So pinSvgMarkup is
// the last line of defense against attribute-breakout markup injection.
//
// The "structure" suite locks the DOM-SVG contract (no data: URI / no URL —
// required because the strict CSP blocks data: in connect-src) and the
// default-color fallback. The "sanitization" suite is the HARDENING TARGET:
// it asserts a malformed color cannot break out of the SVG. If pinSvgMarkup
// is left un-sanitized these two cases FAIL — that is the signal to add a
// color allowlist/sanitizer (see finding tests-pin-injection).
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { pinSvgMarkup, PIN_W, PIN_H } from './pin';

describe('pinSvgMarkup — structure & CSP contract', () => {
  it('returns inline <svg> markup, never a network/data: reference', () => {
    const svg = pinSvgMarkup('#2d72d2');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).not.toMatch(/data:/i);     // CSP blocks data: URIs
    expect(svg).not.toMatch(/\bsrc\s*=/i); // no fetched resource
    expect(svg).not.toMatch(/url\(/i);     // no CSS url() fetch
    expect(svg).not.toMatch(/xlink:href|<image/i);
    // NB: xmlns="http://www.w3.org/2000/svg" is a namespace identifier, not a
    // fetched URL — it is the one allowed http literal.
  });

  it('embeds the constant pin footprint', () => {
    const svg = pinSvgMarkup('#2d72d2');
    expect(svg).toContain(`width="${PIN_W}"`);
    expect(svg).toContain(`height="${PIN_H}"`);
  });

  it('uses the requested color in the teardrop fill', () => {
    expect(pinSvgMarkup('#ff0000')).toContain('fill="#ff0000"');
  });

  it('falls back to the default teal for empty / nullish color', () => {
    expect(pinSvgMarkup('')).toContain('fill="#1AB7B4"');
    // @ts-expect-error — runtime guard for undefined color
    expect(pinSvgMarkup(undefined)).toContain('fill="#1AB7B4"');
  });
});

// ════════════════════════════════════════════════════════════════════
// HARDENING TARGET — color must not be able to break out of the SVG.
// These assert the SAFE post-fix behavior; they FAIL against the current
// un-sanitized pinSvgMarkup, which is the intended forcing function.
// ════════════════════════════════════════════════════════════════════

describe('pinSvgMarkup — color sanitization (markup-injection guard)', () => {
  it('an attribute-breakout color cannot inject a new element', () => {
    const evil = '#fff"/><script>alert(1)</script><path fill="#000';
    const svg = pinSvgMarkup(evil);
    // The injected user string must never appear as raw markup.
    expect(svg).not.toContain('<script>');
    expect(svg).not.toContain('</script>');
    expect(svg).not.toContain('alert(1)');
    // A rejected color falls back to the safe default, never embeds the input.
    expect(svg).not.toContain('#fff"');
    expect(svg).toContain('fill="#1AB7B4"');
  });

  it('a non-color string falls back to the safe default instead of being embedded', () => {
    const svg = pinSvgMarkup('javascript:alert(1)');
    expect(svg).not.toContain('javascript:');
    expect(svg).toContain('fill="#1AB7B4"');
  });

  it('rejects non-paintable CSS keywords → default, never an invisible/black pin', () => {
    // 'none'/'transparent' pass the bare letters-only regex but aren't a colour;
    // they'd render an invisible (still-clickable) or black pin.
    expect(pinSvgMarkup('none')).not.toContain('fill="none"');
    expect(pinSvgMarkup('none')).toContain('fill="#1AB7B4"');
    expect(pinSvgMarkup('transparent')).toContain('fill="#1AB7B4"');
    expect(pinSvgMarkup('currentcolor')).toContain('fill="#1AB7B4"');
  });

  it('accepts the legitimate color shapes the picker can emit', () => {
    // Hex (3/6/8), rgb(), and named CSS colors are all valid object-type
    // colors; the sanitizer must keep these working.
    expect(pinSvgMarkup('#abc')).toContain('fill="#abc"');
    expect(pinSvgMarkup('#1AB7B4')).toContain('fill="#1AB7B4"');
    expect(pinSvgMarkup('rgb(45, 114, 210)')).toContain('rgb(45, 114, 210)');
  });
});
