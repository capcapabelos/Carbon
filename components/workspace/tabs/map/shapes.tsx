// components/workspace/tabs/map/shapes.tsx
// ═══════════════════════════════════════════════════════════════════
// Draw-tool catalogue (SSOT). The shape dropdown and the draw-toolbar chip
// both render from SHAPES + shapeGlyph, so adding a marker type is one entry
// here (+ its engine in MapDrawLayer). Glyphs come from the shared Blueprint
// set via renderIconByName (`bpIcon`); Blueprint has no lasso/dotted-line, so
// those map to the nearest tool icon (`draw` / `path`).
//
// `implemented` gates the live drawing engine: today only polygon draws; the
// rest appear in the menu (per the design) and arm the chip, with their
// engines landing next.
// ═══════════════════════════════════════════════════════════════════
import type { ReactNode } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import type { ShapeKind } from './shapeGeo';

export type { ShapeKind } from './shapeGeo';

export interface ShapeDef {
  kind: ShapeKind;
  label: string;
  description: string;
  hint: string; // draw-bar instruction
  bpIcon: string; // IconColorPicker (Blueprint) icon name
  implemented: boolean;
}

export const SHAPES: ShapeDef[] = [
  {
    kind: 'polygon',
    label: 'Polygon',
    description: 'Draw a polygon by specifying each vertex',
    hint: 'Add points by clicking on the map. Click on the first point to close the polygon.',
    bpIcon: 'polygon-filter',
    implemented: true,
  },
  {
    kind: 'lasso',
    label: 'Lasso',
    description: 'Draw a polygon by clicking and dragging',
    hint: 'Press and drag to draw a freehand region. Release to close it.',
    bpIcon: 'draw',
    implemented: true,
  },
  {
    kind: 'rectangle',
    label: 'Rectangle',
    description: 'Draw a rectangle by setting two corners',
    hint: 'Click one corner, move, then click the opposite corner.',
    bpIcon: 'square',
    implemented: true,
  },
  {
    kind: 'circle',
    label: 'Circle',
    description: 'Draw a circle by setting the center and radius',
    hint: 'Click the center, move to size the radius, then click to finish.',
    bpIcon: 'circle',
    implemented: true,
  },
  {
    kind: 'line',
    label: 'Line',
    description: 'Draw a line by specifying each vertex',
    hint: 'Click to add points. Press Enter or double-click to finish the line.',
    bpIcon: 'path',
    implemented: true,
  },
  {
    kind: 'point',
    label: 'Point',
    description: 'Draw a point by clicking',
    hint: 'Click on the map to drop a point.',
    bpIcon: 'map-marker',
    implemented: true,
  },
];

const SHAPE_BY_KIND: Record<ShapeKind, ShapeDef> = SHAPES.reduce((acc, s) => {
  acc[s.kind] = s;
  return acc;
}, {} as Record<ShapeKind, ShapeDef>);

export function shapeDef(kind: ShapeKind): ShapeDef {
  return SHAPE_BY_KIND[kind] ?? SHAPES[0];
}

/** Blueprint tool glyph for a shape kind. Pass `color` to override (else inherits currentColor). */
export function shapeGlyph(kind: ShapeKind, size = 16, color?: string): ReactNode {
  return renderIconByName(shapeDef(kind).bpIcon, size, color ?? 'currentColor');
}
