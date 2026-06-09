// components/workspace/tabs/map/histogram.ts
// ═══════════════════════════════════════════════════════════════════
// Pure aggregation for the Map histogram panel (Foundry-style). Reuses
// the Object Explorer's per-property engine (aggregate.ts) over the map's
// plotted object set. Sections, in order:
//   1. Object types  — distribution of objects across object types
//   2. Link count    — numeric measure: #links per object
//   3. one per property of each type present (in sort_order)
// ═══════════════════════════════════════════════════════════════════

import { buildPropertyChart, prettyDateLabel } from '@/components/workspace/tabs/objectexplorer/aggregate';
import { getCompatGroup } from '@/lib/types/base-types';
import type { MapPoint } from './useMapData';

export interface HistPropDef {
  id: string;
  column_name: string;
  display_name: string;
  data_type: string;
  role?: string | null;
  sort_order?: number;
  enabled?: boolean;
}

export interface HistRow { label: string; count: number }

export type HistSectionKind = 'object-type' | 'measure' | 'property';

export interface HistSection {
  key: string;
  title: string;
  kind: HistSectionKind;
  /** Non-empty value count. */
  n: number;
  /** Distinct value count. */
  uniq: number;
  numeric: boolean;
  isDate: boolean;
  /** Numeric-only aggregate stats (else null). */
  sum: number | null;
  avg: number | null;
  /** Numeric/date with a single distinct value → "NO BINNING". */
  noBinning: boolean;
  rows: HistRow[];
  /** Info glyph (the Link-count measure). */
  info?: boolean;
  defaultOpen: boolean;
}

const isNumericGroup = (g: string) => g === 'numeric' || g === 'decimal';
const isDateGroup = (g: string) => g === 'date' || g === 'timestamp' || g === 'datetime';

function numericStats(values: any[]): { sum: number; avg: number } {
  const nums = values.map(Number).filter((n) => Number.isFinite(n));
  if (!nums.length) return { sum: 0, avg: 0 };
  const sum = nums.reduce((a, b) => a + b, 0);
  return { sum, avg: sum / nums.length };
}

function section(
  key: string,
  title: string,
  kind: HistSectionKind,
  dataType: string,
  values: any[],
  opts: { info?: boolean; defaultOpen: boolean },
): HistSection {
  const g = getCompatGroup(dataType);
  const numeric = isNumericGroup(g);
  const isDate = isDateGroup(g);
  const chart = buildPropertyChart(dataType, values, {});
  const rows: HistRow[] = chart.bars.map((b) => ({
    label: isDate ? prettyDateLabel(b.label) : b.label,
    count: b.count,
  }));
  const stats = numeric ? numericStats(values) : null;
  return {
    key,
    title,
    kind,
    n: chart.total,
    uniq: chart.distinct,
    numeric,
    isDate,
    sum: stats ? stats.sum : null,
    avg: stats ? stats.avg : null,
    noBinning: (numeric || isDate) && chart.distinct <= 1,
    rows,
    info: opts.info,
    defaultOpen: opts.defaultOpen,
  };
}

export function buildHistogram(
  points: MapPoint[],
  defsByType: Record<string, HistPropDef[]>,
  linkCounts: Record<string, number>,
): HistSection[] {
  const sections: HistSection[] = [];

  // 1. Object types
  sections.push(section(
    'object-types', 'Object types', 'object-type', 'String',
    points.map((p) => p.typeName || 'Unknown'),
    { defaultOpen: true },
  ));

  // 2. Link count (numeric measure)
  sections.push(section(
    'link-count', 'Link count', 'measure', 'Integer',
    points.map((p) => linkCounts[p.id] ?? 0),
    { info: true, defaultOpen: true },
  ));

  // 3. One section per property of every type present, in sort_order.
  const typeIds = [...new Set(points.map((p) => p.objectTypeId))];
  const multiType = typeIds.length > 1;
  let titleOpened = false;
  for (const typeId of typeIds) {
    const defs = defsByType[typeId] || [];
    const typePoints = multiType ? points.filter((p) => p.objectTypeId === typeId) : points;
    for (const d of defs) {
      const values = typePoints.map((p) => p.properties?.[d.column_name]);
      const isTitle = d.role === 'title' || d.role === 'both';
      const open = isTitle && !titleOpened;
      if (open) titleOpened = true;
      sections.push(section(
        `${typeId}:${d.column_name}`,
        d.display_name || d.column_name,
        'property',
        d.data_type || 'String',
        values,
        { defaultOpen: open },
      ));
    }
  }

  return sections;
}
