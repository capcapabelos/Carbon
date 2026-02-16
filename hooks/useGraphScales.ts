// ============================================================================
// hooks/useGraphScales.ts — System 4: React Hook for Graph Scales
// ============================================================================
//
// Creates and manages the complete GraphScaleSet lifecycle:
//   - Instantiates scales once (survives re-renders)
//   - Auto-updates domains when data changes
//   - Feeds ontology colors as TypeColorScale overrides
//   - Exposes stable scale functions for projector builders
//   - updateId tracking for efficient re-render gating
//
// USAGE:
//   const scales = useGraphScales(objects, links, ontologyTypes);
//
//   // In projector builders:
//   scales.nodeRadius(connectionCount)   // ConnectionScale
//   scales.nodeOpacity(confidence)        // ConfidenceScale
//   scales.edgeWidth(strength)            // StrengthScale
//   scales.edgeOpacity(strength)          // StrengthScale
//   scales.typeColor(typeId)              // TypeColorScale
//   scales.heatColor(updatedAt)           // ActivityHeatScale
//
// ============================================================================

import { useMemo, useRef, useCallback } from 'react';
import {
  createGraphScales,
  type GraphScaleSet,
  type TypeColorScale,
  type ConfidenceScale,
  type ConnectionScale,
  type StrengthScale,
  type ActivityHeatScale,
} from '@/lib/interactions/scales/GraphScales';
import type { EntityStore } from '@/lib/operations/EntityStore';

// ============================================================================
// TYPES
// ============================================================================

interface GraphObject {
  id: string;
  type_id: string;
  name: string;
  description: string | null;
  confidence: number;
  source_count: number;
  created_at: string;
  updated_at: string;
  properties: Record<string, any>;
  tags: Array<{ tag: string; category: string }>;
}

interface GraphLink {
  id: string;
  source_object_id: string;
  target_object_id: string;
  relationship: string;
  strength: number;
}

interface OntologyType {
  id: string;
  display_name: string;
  icon: string | null;
  color: string | null;
  expected_properties: any[];
  instance_count: number;
  discovery_confidence: number;
  parent_type_id: string | null;
  implements_interfaces: string[];
  is_system: boolean;
}

export interface GraphScaleFunctions {
  /** Type ID → color (categorical, with ontology overrides + loop-lightening) */
  typeColor: (typeId: string) => string;
  /** Type ID → contrasting text color */
  typeTextColor: (typeId: string) => string;
  /** Confidence [0,1] → opacity [minOpacity, 1.0] */
  nodeOpacity: (confidence: number) => number;
  /** Connection count → node radius in px */
  nodeRadius: (connectionCount: number) => number;
  /** Link strength [0,1] → edge line width in px */
  edgeWidth: (strength: number) => number;
  /** Link strength [0,1] → edge opacity */
  edgeOpacity: (strength: number) => number;
  /** Timestamp (ISO or epoch ms) → heat color hex */
  heatColor: (updatedAt: string | number) => string;
  /** Confidence [0,1] → { opacity, label } */
  describeConfidence: (confidence: number) => { opacity: number; label: string };
  /** Raw scale set (for advanced usage) */
  raw: GraphScaleSet;
  /** Combined update ID (changes when any scale updates) */
  updateId: number;
}

// ============================================================================
// HOOK
// ============================================================================

export function useGraphScales(
  objects: GraphObject[],
  links: GraphLink[],
  ontologyTypes: OntologyType[],
  store?: EntityStore,
): GraphScaleFunctions {

  // ── Create scales once ──
  const scalesRef = useRef<GraphScaleSet | null>(null);
  if (!scalesRef.current) {
    scalesRef.current = createGraphScales();
  }
  const scales = scalesRef.current;

  // ── Extract ontology color overrides ──
  const ontologyColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of ontologyTypes) {
      if (t.color) map.set(t.id, t.color);
    }
    return map;
  }, [ontologyTypes]);

  // ── Update TypeColorScale overrides when ontology changes ──
  useMemo(() => {
    scales.typeColor.setOverrides(ontologyColorMap);
  }, [scales, ontologyColorMap]);

  // ── Auto-domain: TypeColorScale ──
  useMemo(() => {
    const typeIds = new Set<string>();
    for (const o of objects) {
      if (o.type_id) typeIds.add(o.type_id);
    }
    scales.typeColor.autoDomain(Array.from(typeIds));
  }, [scales, objects]);

  // ── Auto-domain: ConnectionScale ──
  useMemo(() => {
    if (store) {
      const counts: number[] = [];
      for (const o of objects) {
        counts.push(store.getConnectionCount(o.id));
      }
      scales.connection.autoDomainFromCounts(counts);
    } else {
      // Fallback: compute from links
      const countMap = new Map<string, number>();
      for (const l of links) {
        countMap.set(l.source_object_id, (countMap.get(l.source_object_id) || 0) + 1);
        countMap.set(l.target_object_id, (countMap.get(l.target_object_id) || 0) + 1);
      }
      scales.connection.autoDomainFromCounts(Array.from(countMap.values()));
    }
  }, [scales, objects, links, store]);

  // ── Auto-domain: ActivityHeatScale ──
  useMemo(() => {
    const timestamps: number[] = [];
    for (const o of objects) {
      if (o.updated_at) {
        const ts = new Date(o.updated_at).getTime();
        if (!isNaN(ts)) timestamps.push(ts);
      }
    }
    if (timestamps.length > 0) {
      scales.activityHeat.autoDomainFromTimestamps(timestamps);
    }
  }, [scales, objects]);

  // ── Stable function refs ──
  // These don't change identity between renders (the scales mutate internally)

  const typeColor = useCallback((typeId: string): string => {
    return scales.typeColor.scale(typeId);
  }, [scales]);

  const typeTextColor = useCallback((typeId: string): string => {
    return scales.typeColor.textColor(typeId);
  }, [scales]);

  const nodeOpacity = useCallback((confidence: number): number => {
    return scales.confidence.scale(confidence);
  }, [scales]);

  const nodeRadius = useCallback((connectionCount: number): number => {
    return scales.connection.scale(Math.max(1, connectionCount));
  }, [scales]);

  const edgeWidth = useCallback((strength: number): number => {
    return scales.strength.scaledWidth(strength);
  }, [scales]);

  const edgeOpacity = useCallback((strength: number): number => {
    return scales.strength.scaledOpacity(strength);
  }, [scales]);

  const heatColor = useCallback((updatedAt: string | number): string => {
    return scales.activityHeat.heatColor(updatedAt);
  }, [scales]);

  const describeConfidence = useCallback((confidence: number): { opacity: number; label: string } => {
    return scales.confidence.describe(confidence);
  }, [scales]);

  // ── Combined update ID ──
  const updateId = scales.typeColor.updateId
    + scales.confidence.updateId
    + scales.connection.updateId
    + scales.strength.updateId
    + scales.activityHeat.updateId;

  return {
    typeColor,
    typeTextColor,
    nodeOpacity,
    nodeRadius,
    edgeWidth,
    edgeOpacity,
    heatColor,
    describeConfidence,
    raw: scales,
    updateId,
  };
}