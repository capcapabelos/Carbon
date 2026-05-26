// lib/ml/ui/plotly-stub.d.ts
//
// Type stub for `react-plotly.js` so the project type-checks before
// `npm install` runs (the package + plotly.js are heavy, ~3MB
// combined, and don't have first-class @types). Phase 4.5 added the
// runtime dep to package.json; this stub keeps `tsc --noEmit` happy
// on dev boxes and CI that haven't installed it yet.
//
// Once we standardise on Plotly + @types/plotly.js (or the
// react-plotly.js v3 line with bundled types), this file is the
// first thing to delete.

declare module 'react-plotly.js' {
  import type * as React from 'react';

  // We type the surface conservatively — only the fields PlotShell
  // actually passes. Tightening this later is a no-op for callers.
  export interface PlotProps {
    data: unknown[];
    layout?: Record<string, unknown>;
    config?: Record<string, unknown>;
    style?: React.CSSProperties;
    className?: string;
    useResizeHandler?: boolean;
    onInitialized?: (figure: unknown, graphDiv: HTMLDivElement) => void;
    onUpdate?: (figure: unknown, graphDiv: HTMLDivElement) => void;
    onError?: (err: Error) => void;
  }

  const Plot: React.ComponentType<PlotProps>;
  export default Plot;
}

declare module 'plotly.js' {
  // We never import plotly.js values directly — react-plotly.js wraps it.
  // The empty module declaration is enough to satisfy the transitive
  // import in react-plotly.js without forcing us to vendor a full
  // type definition.
  const _: unknown;
  export default _;
}
