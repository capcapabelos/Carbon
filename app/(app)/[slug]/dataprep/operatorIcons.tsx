// app/(app)/[slug]/dataprep/operatorIcons.tsx
// SQL, Python, and R (the Code category's non-Carbon operators) are
// represented by their real brand glyphs instead of a Carbon icon.
// Operator.icon expects a ComponentType with the same
// (size/className/style) shape as a Carbon icon component, so these wrap
// each glyph in that shape rather than special-casing image operators
// everywhere `op.icon` is rendered. (PySpark reuses SparkIcon for the same
// reason.)
//
// Every Code badge is a solid color-plate circle (categoryShape.ts: code →
// circle), same treatment as Preparation — per the reference screenshot
// (Downloads/python example.PNG: a white glyph on a solid circle), not the
// old plainIcon "bare full-color logo, no plate" look. Carbon icons get
// this for free via `fill: currentColor` + the plate's own `color: white`;
// SparkIcon (a react-icons component) works the same way. SqlIcon/PythonIcon/
// RIcon wrap plain <img> tags loading public/icons/sql.svg, python.svg, and
// R.svg (the sql.svg/python.svg pair are the same files
// EtlPipelineEditor's FileGlyph already uses) — <img> content ignores CSS
// `color` entirely, so these force themselves to white with a filter
// instead of relying on the cascade.

import type { CSSProperties } from 'react';
import { SiApachespark } from 'react-icons/si';

interface LogoIconProps {
  size?: number;
  className?: string;
  style?: CSSProperties;
}

const FORCE_WHITE: CSSProperties = { filter: 'brightness(0) invert(1)' };

// draggable={false} on all three: a bare <img> is natively draggable in
// every browser, and that native drag starts on the same pointerdown this
// app's own pointer-based palette drag (PaletteSidebar's
// onOperatorPointerDown — see its own file header for why HTML5 DnD was
// skipped) listens for. Left draggable, the browser wins that race — you
// pick up a native ghost of the icon image instead of the app's own drag
// ghost, and the operator never actually gets added to the canvas.

export function SqlIcon({ size = 16, className, style }: LogoIconProps) {
  return <img src="/icons/sql.svg" alt="" draggable={false} width={size} height={size} className={className} style={{ ...FORCE_WHITE, ...style }} />;
}

export function PythonIcon({ size = 16, className, style }: LogoIconProps) {
  return <img src="/icons/python.svg" alt="" draggable={false} width={size} height={size} className={className} style={{ ...FORCE_WHITE, ...style }} />;
}

export function RIcon({ size = 16, className, style }: LogoIconProps) {
  return <img src="/icons/R.svg" alt="" draggable={false} width={size} height={size} className={className} style={{ ...FORCE_WHITE, ...style }} />;
}

export function SparkIcon({ size = 16, className, style }: LogoIconProps) {
  return <SiApachespark size={size} className={className} style={style} />;
}
