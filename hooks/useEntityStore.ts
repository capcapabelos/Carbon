// ============================================================================
// hooks/useEntityStore.ts — System 2: React Hook for EntityStore
// ============================================================================
//
// Wraps the pure EntityStore class in a React hook with:
//   - Automatic rebuild when objects/links/ontologyTypes change
//   - Deferred spatial index update when positions change
//   - Stable reference (same store instance between position updates)
//   - Version tracking for dependent useMemo/useEffect
//
// USAGE:
//   const store = useEntityStore(objects, links, ontologyTypes);
//
//   // In handlers (O(1) instead of O(n)):
//   const entity = store.getEntity(id);
//   const neighbors = store.getNeighborIds(id);
//   const color = store.typeColor(entity.type_id);
//
//   // When ELK provides positions:
//   store.updatePositions(elkPositions);
//
//   // Spatial queries:
//   const nearby = store.entitiesAtPoint({ x, y }, 50);
//   const nearest = store.nearestEntity({ x, y });
//
// ============================================================================

import { useRef, useMemo, useCallback } from 'react';
import {
  EntityStore,
  type GraphObject,
  type GraphLink,
  type OntologyType,
  type Point,
  type Bounds,
  type AdjEntry,
  type EntityResult,
} from '@/lib/operations/EntityStore';

// Re-export types for consumers
export type { GraphObject, GraphLink, OntologyType, Point, Bounds, AdjEntry, EntityResult };
export { EntityStore };

// ============================================================================
// HOOK
// ============================================================================

/**
 * React hook that creates and manages an EntityStore instance.
 *
 * The store is rebuilt when:
 *   - objects array identity changes (new data from API)
 *   - links array identity changes
 *   - ontologyTypes array identity changes
 *
 * Positions are updated separately via store.updatePositions() because
 * ELK layout runs asynchronously after the data is set.
 *
 * @param objects - Graph entity objects
 * @param links - Graph link/edge objects
 * @param ontologyTypes - Ontology type definitions
 * @param cellSize - Spatial grid cell size in px (default: 100)
 * @returns EntityStore instance with all query methods
 */
export function useEntityStore(
  objects: GraphObject[],
  links: GraphLink[],
  ontologyTypes: OntologyType[],
  cellSize: number = 100,
): EntityStore {

  // ── Rebuild store when data changes ──
  // We use useMemo keyed on array identities. When DataMap fetches new data,
  // it creates new arrays → useMemo rebuilds the store.
  // When only selection/filter changes, arrays stay the same → no rebuild.

  const store = useMemo(() => {
    return new EntityStore(objects, links, ontologyTypes, cellSize);
  }, [objects, links, ontologyTypes, cellSize]);

  return store;
}

// ============================================================================
// CONVENIENCE HOOKS
// ============================================================================

/**
 * Hook that returns a stable lookup function for entities.
 * Useful when you need a callback ref that doesn't change identity.
 *
 * Usage:
 *   const lookup = useEntityLookup(store);
 *   // In handler: const entity = lookup(id);
 */
export function useEntityLookup(store: EntityStore) {
  const storeRef = useRef(store);
  storeRef.current = store;

  return useCallback((id: string): GraphObject | undefined => {
    return storeRef.current.getEntity(id);
  }, []);
}

/**
 * Hook that returns stable type lookup functions.
 * These replace the getTypeColor/getTypeName/getTypeIcon pattern
 * that was calling .find() on every render.
 *
 * Usage:
 *   const { typeColor, typeName, typeIcon } = useTypeLookup(store);
 *   const color = typeColor('person'); // O(1)
 */
export function useTypeLookup(store: EntityStore) {
  const storeRef = useRef(store);
  storeRef.current = store;

  const typeColor = useCallback((typeId: string): string => {
    return storeRef.current.typeColor(typeId);
  }, []);

  const typeName = useCallback((typeId: string): string => {
    return storeRef.current.typeName(typeId);
  }, []);

  const typeIcon = useCallback((typeId: string): string => {
    return storeRef.current.typeIcon(typeId);
  }, []);

  const typeInterfaces = useCallback((typeId: string): string[] => {
    return storeRef.current.typeInterfaces(typeId);
  }, []);

  return { typeColor, typeName, typeIcon, typeInterfaces };
}