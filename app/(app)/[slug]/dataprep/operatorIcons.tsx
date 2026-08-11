// app/(app)/[slug]/dataprep/operatorIcons.tsx
// A couple of operators (SQL, Python) are represented by their real brand
// glyphs (public/icons/sql.svg, python.svg — the same files EtlPipelineEditor's
// FileGlyph already uses) instead of a Carbon icon. Operator.icon expects a
// ComponentType with the same (size/className/style) shape as a Carbon icon
// component, so these wrap the SVG in that shape rather than special-casing
// image operators everywhere `op.icon` is rendered.

import type { CSSProperties } from 'react';

interface LogoIconProps {
  size?: number;
  className?: string;
  style?: CSSProperties;
}

export function SqlIcon({ size = 16, className, style }: LogoIconProps) {
  return <img src="/icons/sql.svg" alt="" width={size} height={size} className={className} style={style} />;
}

export function PythonIcon({ size = 16, className, style }: LogoIconProps) {
  return <img src="/icons/python.svg" alt="" width={size} height={size} className={className} style={style} />;
}
