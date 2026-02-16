// ============================================================================
// components/dashboard/map/surfaces/SurfaceContainer.tsx — Layout Manager
// ============================================================================
// Composes multiple surfaces into configurable layouts.
//
// Presets:
//   'table'       → Object Table full width
//   'chart'       → Chart full width
//   'table-chart' → Table left + Chart right (50/50)
//   'dashboard'   → Table top + 2 Charts bottom
//   'analytics'   → Chart top + Table bottom
//   'custom'      → User-defined grid (future)
//
// Each surface gets a unique surfaceId for EventBus scoping.
// SurfaceEventBus connects them all: click table row → chart highlights.
// ============================================================================

'use client';

import React, { useState, useCallback, useRef, useMemo, useEffect } from 'react';
import { ObjectTable } from './ObjectTable';
import { SurfaceChart } from './SurfaceChart';
import { useSurfaceEvents } from '@/hooks/useSurfaceEvents';
import type { ChartConfig, ChartType, AggregateBy } from '@/hooks/useChartData';
import styles from './SurfaceContainer.module.css';

// ── Types ──

export type SurfaceLayout =
  | 'table'
  | 'chart'
  | 'table-chart'
  | 'dashboard'
  | 'analytics';

interface SurfaceSlot {
  id: string;
  type: 'table' | 'chart';
  /** Chart-specific config */
  chartConfig?: Partial<ChartConfig>;
}

interface OntologyType {
  id: string;
  display_name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  expected_properties: any[];
  instance_count: number;
  discovery_confidence: number;
  parent_type_id: string | null;
  implements_interfaces: string[];
  is_system: boolean;
}

// ── Layout presets ──

const LAYOUT_PRESETS: Record<SurfaceLayout, {
  label: string;
  icon: string;
  slots: SurfaceSlot[];
  gridTemplate: string;
  gridAreas: string;
}> = {
  'table': {
    label: 'Table',
    icon: '☰',
    slots: [{ id: 'table-main', type: 'table' }],
    gridTemplate: '1fr / 1fr',
    gridAreas: '"table-main"',
  },
  'chart': {
    label: 'Chart',
    icon: '◎',
    slots: [{ id: 'chart-main', type: 'chart' }],
    gridTemplate: '1fr / 1fr',
    gridAreas: '"chart-main"',
  },
  'table-chart': {
    label: 'Table + Chart',
    icon: '⬓',
    slots: [
      { id: 'table-left', type: 'table' },
      { id: 'chart-right', type: 'chart' },
    ],
    gridTemplate: '1fr / 1fr 1fr',
    gridAreas: '"table-left chart-right"',
  },
  'dashboard': {
    label: 'Dashboard',
    icon: '▦',
    slots: [
      { id: 'table-top', type: 'table' },
      { id: 'chart-bl', type: 'chart', chartConfig: { chartType: 'bar', aggregateBy: 'type' } },
      { id: 'chart-br', type: 'chart', chartConfig: { chartType: 'line', aggregateBy: 'time' } },
    ],
    gridTemplate: '1.2fr 1fr / 1fr 1fr',
    gridAreas: '"table-top table-top" "chart-bl chart-br"',
  },
  'analytics': {
    label: 'Analytics',
    icon: '⟋',
    slots: [
      { id: 'chart-top', type: 'chart', chartConfig: { chartType: 'line', aggregateBy: 'time' } },
      { id: 'table-bottom', type: 'table' },
    ],
    gridTemplate: '1fr 1.4fr / 1fr',
    gridAreas: '"chart-top" "table-bottom"',
  },
};

// ── Props ──

interface SurfaceContainerProps {
  objects: Array<{
    id: string; name: string; type_id: string; confidence: number;
    created_at: string; updated_at: string; properties: Record<string, any>;
    tags: Array<{ tag: string; category: string }>;
    description: string | null; category: string | null;
    source_count: number;
  }>;
  links: Array<{
    id: string; source_object_id: string; target_object_id: string;
    relationship: string; strength: number;
    source_name: string | null; target_name: string | null;
  }>;
  ontologyTypes: OntologyType[];
  userId: string;
  selectedObjectId: string | null;
  onSelectObject: (objectId: string) => void;
  onSearchAround: (objectId: string) => void;
  initialLayout?: SurfaceLayout;
}

// ============================================================================
// COMPONENT
// ============================================================================

export function SurfaceContainer({
  objects, links, ontologyTypes, userId,
  selectedObjectId, onSelectObject, onSearchAround,
  initialLayout = 'dashboard',
}: SurfaceContainerProps) {
  const [layout, setLayout] = useState<SurfaceLayout>(initialLayout);
  const events = useSurfaceEvents('surface-container', { announceLifecycle: false });

  const preset = LAYOUT_PRESETS[layout];

  // Transform objects for chart (flatten tags)
  const chartObjects = useMemo(() =>
    objects.map(o => ({
      ...o,
      tags: (o.tags || []).map(t => typeof t === 'string' ? t : t.tag),
    })),
    [objects]
  );

  // Transform links for chart
  const chartLinks = useMemo(() =>
    links.map(l => ({
      source_object_id: l.source_object_id,
      target_object_id: l.target_object_id,
      relationship: l.relationship,
      strength: l.strength,
    })),
    [links]
  );

  // Ontology for chart (simplified)
  const chartOntology = useMemo(() =>
    ontologyTypes.map(t => ({
      id: t.id,
      display_name: t.display_name,
      color: t.color,
    })),
    [ontologyTypes]
  );

  const handleSelectFromSurface = useCallback((objectId: string) => {
    onSelectObject(objectId);
    events.selectObject(objectId);
  }, [onSelectObject, events]);

  return (
    <div className={styles.container}>
      {/* ── Layout selector toolbar ── */}
      <div className={styles.layoutBar}>
        <div className={styles.layoutBarLeft}>
          <span className={styles.layoutBarTitle}>Surfaces</span>
          <span className={styles.layoutBarCount}>{objects.length} entities</span>
        </div>
        <div className={styles.layoutSelector}>
          {(Object.entries(LAYOUT_PRESETS) as [SurfaceLayout, typeof LAYOUT_PRESETS[SurfaceLayout]][]).map(
            ([key, preset]) => (
              <button
                key={key}
                className={`${styles.layoutBtn} ${layout === key ? styles.layoutBtnActive : ''}`}
                onClick={() => setLayout(key)}
                title={preset.label}
              >
                <span className={styles.layoutBtnIcon}>{preset.icon}</span>
                <span className={styles.layoutBtnLabel}>{preset.label}</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* ── Surface grid ── */}
      <div
        className={styles.surfaceGrid}
        style={{
          gridTemplate: preset.gridTemplate,
          gridTemplateAreas: preset.gridAreas,
        }}
      >
        {preset.slots.map(slot => (
          <div
            key={slot.id}
            className={styles.surfaceSlot}
            style={{ gridArea: slot.id }}
          >
            {slot.type === 'table' && (
              <ObjectTable
                userId={userId}
                ontologyTypes={ontologyTypes}
                selectedObjectId={selectedObjectId}
                onSelectObject={handleSelectFromSurface}
                onSearchAround={onSearchAround}
              />
            )}
            {slot.type === 'chart' && (
              <SurfaceChart
                objects={chartObjects}
                links={chartLinks}
                ontologyTypes={chartOntology}
                initialConfig={slot.chartConfig}
                surfaceId={slot.id}
                height={layout === 'table-chart' ? undefined : 260}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}