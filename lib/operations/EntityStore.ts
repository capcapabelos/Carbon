// ============================================================================
// lib/operations/EntityStore.ts — System 2: Entity Store with Spatial Index
// ============================================================================
//
// WHAT THIS SOLVES:
//   Every lookup in GraphCanvas/useGraphInteractions is objects.find(o => o.id)
//   which is O(n). With 2000 nodes, that's 2000 comparisons per click, per
//   hover, per edge render, per context menu. This adds up fast.
//
// WHAT THIS PROVIDES:
//   - O(1) entity lookup by ID
//   - O(1) type lookup by ID
//   - O(1) adjacency queries (neighbors, connections count)
//   - O(1) type index (all entities of a type)
//   - O(√n) spatial nearest-neighbor queries
//   - O(k) spatial range queries (k = result count)
//
// DATA STRUCTURES:
//   - entityMap: Map<id, GraphObject>           — O(1) by-ID lookup
//   - typeMap: Map<typeId, OntologyType>         — O(1) type lookup
//   - adjacency: Map<id, AdjEntry[]>             — O(1) neighbor lookup
//   - connectionCount: Map<id, number>           — O(1) degree lookup
//   - typeIndex: Map<typeId, Set<id>>            — O(1) entities-by-type
//   - spatialGrid: uniform grid for spatial queries
//
// DESIGN DECISIONS:
//   - Immutable: build once from data, query many times
//   - No React: pure TypeScript class, works in workers too
//   - Spatial grid over R-tree: simpler, better cache locality for <5k nodes
//   - Lazy position index: positions come from ELK after entities, so
//     spatial grid is built/rebuilt separately via updatePositions()
//
// ============================================================================

// ============================================================================
// TYPES
// ============================================================================

export interface GraphObject {
  id: string;
  type_id: string;
  name: string;
  description: string | null;
  category: string | null;
  confidence: number;
  source_count: number;
  created_at: string;
  updated_at: string;
  properties: Record<string, any>;
  tags: Array<{ tag: string; category: string }>;
}

export interface GraphLink {
  id: string;
  source_object_id: string;
  target_object_id: string;
  relationship: string;
  strength: number;
  source_name: string | null;
  target_name: string | null;
}

export interface OntologyType {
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

/** Adjacency entry for a single link from/to a node */
export interface AdjEntry {
  /** The neighbor's entity ID */
  neighborId: string;
  /** The link ID */
  linkId: string;
  /** Direction relative to the entity we're querying from */
  direction: 'outgoing' | 'incoming';
  /** The link relationship label */
  relationship: string;
  /** Link strength */
  strength: number;
}

/** Position in graph space */
export interface Point {
  x: number;
  y: number;
}

/** Bounding rectangle */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Lightweight entity for spatial queries — minimal memory */
export interface SpatialEntity {
  id: string;
  position: Point;
  typeId: string;
}

/** Full entity result enriched with computed data */
export interface EntityResult {
  entity: GraphObject;
  position: Point | null;
  connectionCount: number;
  typeName: string;
  typeColor: string;
  typeIcon: string;
  typeInterfaces: string[];
}

// ============================================================================
// SPATIAL GRID
// ============================================================================
// Uniform grid for 2D spatial queries. Each cell is a bucket of entity IDs.
// Cell size chosen to balance bucket size vs. search radius:
//   - Too small: many empty cells, overhead per query
//   - Too large: too many entities per cell, linear scan within cell
//   - Sweet spot: ~100px for typical graph layouts
// ============================================================================

class SpatialGrid {
  private cells = new Map<string, string[]>();
  private positions = new Map<string, Point>();
  private cellSize: number;

  constructor(cellSize: number = 100) {
    this.cellSize = cellSize;
  }

  /** Reset and rebuild from positions */
  rebuild(positions: Map<string, Point>): void {
    this.cells.clear();
    this.positions = new Map(positions);

    for (const [id, pos] of positions) {
      const key = this.cellKey(pos.x, pos.y);
      let bucket = this.cells.get(key);
      if (!bucket) {
        bucket = [];
        this.cells.set(key, bucket);
      }
      bucket.push(id);
    }
  }

  /** Get the position of an entity */
  getPosition(id: string): Point | null {
    return this.positions.get(id) ?? null;
  }

  /** Get all entity IDs at a point within a radius */
  entitiesAtPoint(point: Point, radius: number = 30): string[] {
    const results: string[] = [];
    const minCX = Math.floor((point.x - radius) / this.cellSize);
    const maxCX = Math.floor((point.x + radius) / this.cellSize);
    const minCY = Math.floor((point.y - radius) / this.cellSize);
    const maxCY = Math.floor((point.y + radius) / this.cellSize);
    const r2 = radius * radius;

    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cy = minCY; cy <= maxCY; cy++) {
        const bucket = this.cells.get(`${cx},${cy}`);
        if (!bucket) continue;
        for (const id of bucket) {
          const pos = this.positions.get(id)!;
          const dx = pos.x - point.x;
          const dy = pos.y - point.y;
          if (dx * dx + dy * dy <= r2) {
            results.push(id);
          }
        }
      }
    }
    return results;
  }

  /** Find the nearest entity to a point */
  nearest(point: Point, maxRadius: number = 500): { id: string; distance: number } | null {
    // Expand search radius in concentric rings
    let bestId: string | null = null;
    let bestDist = Infinity;

    // Start with immediate cell neighborhood, expand if needed
    for (let ring = 0; ring * this.cellSize <= maxRadius; ring++) {
      const searchRadius = (ring + 1) * this.cellSize;
      const minCX = Math.floor((point.x - searchRadius) / this.cellSize);
      const maxCX = Math.floor((point.x + searchRadius) / this.cellSize);
      const minCY = Math.floor((point.y - searchRadius) / this.cellSize);
      const maxCY = Math.floor((point.y + searchRadius) / this.cellSize);

      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cy = minCY; cy <= maxCY; cy++) {
          const bucket = this.cells.get(`${cx},${cy}`);
          if (!bucket) continue;
          for (const id of bucket) {
            const pos = this.positions.get(id)!;
            const dx = pos.x - point.x;
            const dy = pos.y - point.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < bestDist) {
              bestDist = dist;
              bestId = id;
            }
          }
        }
      }

      // If we found something within this ring's radius, it's the nearest
      if (bestId !== null && bestDist <= searchRadius) break;
    }

    return bestId ? { id: bestId, distance: bestDist } : null;
  }

  /** Get all entity IDs within a bounding rectangle */
  entitiesInBounds(bounds: Bounds): string[] {
    const results: string[] = [];
    const minCX = Math.floor(bounds.x / this.cellSize);
    const maxCX = Math.floor((bounds.x + bounds.width) / this.cellSize);
    const minCY = Math.floor(bounds.y / this.cellSize);
    const maxCY = Math.floor((bounds.y + bounds.height) / this.cellSize);

    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cy = minCY; cy <= maxCY; cy++) {
        const bucket = this.cells.get(`${cx},${cy}`);
        if (!bucket) continue;
        for (const id of bucket) {
          const pos = this.positions.get(id)!;
          if (
            pos.x >= bounds.x && pos.x <= bounds.x + bounds.width &&
            pos.y >= bounds.y && pos.y <= bounds.y + bounds.height
          ) {
            results.push(id);
          }
        }
      }
    }
    return results;
  }

  /** Get all positions (for iteration) */
  allPositions(): Map<string, Point> {
    return this.positions;
  }

  get size(): number {
    return this.positions.size;
  }

  private cellKey(x: number, y: number): string {
    return `${Math.floor(x / this.cellSize)},${Math.floor(y / this.cellSize)}`;
  }
}

// ============================================================================
// DEFAULT TYPE LOOKUPS (fallbacks when ontology doesn't have the type)
// ============================================================================

const TYPE_COLORS: Record<string, string> = {
  person: '#4FC3F7', company: '#66BB6A', product: '#FFA726',
  transaction: '#AB47BC', document: '#78909C', event: '#EC407A',
  location: '#26A69A', supplier: '#8D6E63', employee: '#5C6BC0',
};

const TYPE_ICONS: Record<string, string> = {
  person: '⬡', company: '⬢', product: '◈', transaction: '◇',
  document: '▣', event: '◉', location: '◎', supplier: '⬟', employee: '⬡',
};

// ============================================================================
// ENTITY STORE
// ============================================================================

export class EntityStore {

  // ── Core indices — built once per data change ──
  private entityMap: Map<string, GraphObject>;
  private linkMap: Map<string, GraphLink>;
  private typeMap: Map<string, OntologyType>;
  private adjacency: Map<string, AdjEntry[]>;
  private connectionCounts: Map<string, number>;
  private typeIndex: Map<string, Set<string>>;  // typeId → Set<entityId>
  private entityIds: Set<string>;

  // ── Spatial index — built/rebuilt when positions change ──
  private spatialGrid: SpatialGrid;

  // ── Cache for derived lookups ──
  private neighborCache: Map<string, string[]>;

  // ── Version counter for cache invalidation ──
  private _version: number = 0;

  constructor(
    objects: GraphObject[],
    links: GraphLink[],
    ontologyTypes: OntologyType[],
    cellSize: number = 100,
  ) {
    // ── Build entityMap O(n) ──
    this.entityMap = new Map();
    this.entityIds = new Set();
    for (const obj of objects) {
      this.entityMap.set(obj.id, obj);
      this.entityIds.add(obj.id);
    }

    // ── Build linkMap O(m) ──
    this.linkMap = new Map();
    for (const link of links) {
      this.linkMap.set(link.id, link);
    }

    // ── Build typeMap O(t) ──
    this.typeMap = new Map();
    for (const t of ontologyTypes) {
      this.typeMap.set(t.id, t);
    }

    // ── Build adjacency + connection counts O(m) ──
    this.adjacency = new Map();
    this.connectionCounts = new Map();
    for (const id of this.entityIds) {
      this.adjacency.set(id, []);
      this.connectionCounts.set(id, 0);
    }

    for (const link of links) {
      const { source_object_id: src, target_object_id: tgt } = link;
      if (!this.entityIds.has(src) || !this.entityIds.has(tgt)) continue;

      this.adjacency.get(src)!.push({
        neighborId: tgt,
        linkId: link.id,
        direction: 'outgoing',
        relationship: link.relationship,
        strength: link.strength,
      });

      this.adjacency.get(tgt)!.push({
        neighborId: src,
        linkId: link.id,
        direction: 'incoming',
        relationship: link.relationship,
        strength: link.strength,
      });

      this.connectionCounts.set(src, (this.connectionCounts.get(src) || 0) + 1);
      this.connectionCounts.set(tgt, (this.connectionCounts.get(tgt) || 0) + 1);
    }

    // ── Build type index O(n) ──
    this.typeIndex = new Map();
    for (const obj of objects) {
      const typeId = obj.type_id || '__untyped__';
      let set = this.typeIndex.get(typeId);
      if (!set) {
        set = new Set();
        this.typeIndex.set(typeId, set);
      }
      set.add(obj.id);
    }

    // ── Spatial grid (empty until positions provided) ──
    this.spatialGrid = new SpatialGrid(cellSize);

    // ── Neighbor cache (lazy) ──
    this.neighborCache = new Map();
  }

  // ══════════════════════════════════════════════════════════════════════════
  // VERSION
  // ══════════════════════════════════════════════════════════════════════════

  get version(): number { return this._version; }

  // ══════════════════════════════════════════════════════════════════════════
  // ENTITY LOOKUPS — O(1)
  // ══════════════════════════════════════════════════════════════════════════

  /** O(1) entity by ID. Returns undefined if not found. */
  getEntity(id: string): GraphObject | undefined {
    return this.entityMap.get(id);
  }

  /** O(1) check if entity exists */
  hasEntity(id: string): boolean {
    return this.entityIds.has(id);
  }

  /** O(1) link by ID */
  getLink(id: string): GraphLink | undefined {
    return this.linkMap.get(id);
  }

  /** Get all entities (for iteration when needed) */
  get entities(): GraphObject[] {
    return Array.from(this.entityMap.values());
  }

  /** Get all links */
  get links(): GraphLink[] {
    return Array.from(this.linkMap.values());
  }

  /** Entity count */
  get entityCount(): number {
    return this.entityMap.size;
  }

  /** Link count */
  get linkCount(): number {
    return this.linkMap.size;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // TYPE LOOKUPS — O(1)
  // ══════════════════════════════════════════════════════════════════════════

  /** O(1) ontology type by ID */
  getType(typeId: string): OntologyType | undefined {
    return this.typeMap.get(typeId);
  }

  /** O(1) type color with fallback */
  typeColor(typeId: string): string {
    return this.typeMap.get(typeId)?.color || TYPE_COLORS[typeId] || '#607D8B';
  }

  /** O(1) type icon with fallback */
  typeIcon(typeId: string): string {
    return this.typeMap.get(typeId)?.icon || TYPE_ICONS[typeId] || '◇';
  }

  /** O(1) type display name with fallback */
  typeName(typeId: string): string {
    return this.typeMap.get(typeId)?.display_name || typeId || 'untyped';
  }

  /** O(1) type interfaces */
  typeInterfaces(typeId: string): string[] {
    return this.typeMap.get(typeId)?.implements_interfaces || [];
  }

  /** O(1) all entities of a type */
  entitiesByType(typeId: string): Set<string> {
    return this.typeIndex.get(typeId) || new Set();
  }

  /** Get all ontology types */
  get types(): OntologyType[] {
    return Array.from(this.typeMap.values());
  }

  // ══════════════════════════════════════════════════════════════════════════
  // ADJACENCY / CONNECTION LOOKUPS — O(1) amortized
  // ══════════════════════════════════════════════════════════════════════════

  /** O(1) connection count for an entity */
  getConnectionCount(id: string): number {
    return this.connectionCounts.get(id) || 0;
  }

  /** O(1) adjacency list for an entity */
  getAdjacency(id: string): AdjEntry[] {
    return this.adjacency.get(id) || [];
  }

  /** O(degree) neighbor IDs for an entity (cached after first call) */
  getNeighborIds(id: string): string[] {
    let cached = this.neighborCache.get(id);
    if (cached) return cached;

    const adj = this.adjacency.get(id);
    if (!adj) return [];

    // Deduplicate (same neighbor can appear via multiple links)
    const set = new Set<string>();
    for (const entry of adj) set.add(entry.neighborId);
    cached = Array.from(set);
    this.neighborCache.set(id, cached);
    return cached;
  }

  /** O(degree) neighbor ID set including the node itself */
  getNeighborhood(id: string): Set<string> {
    const neighbors = this.getNeighborIds(id);
    const set = new Set(neighbors);
    set.add(id);
    return set;
  }

  /** O(degree) external connections for a set of entity IDs */
  getExternalConnectionCount(entityIds: Set<string>): number {
    let count = 0;
    for (const id of entityIds) {
      const adj = this.adjacency.get(id);
      if (!adj) continue;
      for (const entry of adj) {
        if (!entityIds.has(entry.neighborId)) count++;
      }
    }
    // Each external link counted once from each side, but since we're
    // only iterating entities in the set, each external link counted once.
    return count;
  }

  /** O(degree) check if two entities are directly connected */
  areConnected(idA: string, idB: string): boolean {
    const adj = this.adjacency.get(idA);
    if (!adj) return false;
    return adj.some(e => e.neighborId === idB);
  }

  /** O(degree) get links between two specific entities */
  getLinksBetween(idA: string, idB: string): GraphLink[] {
    const adj = this.adjacency.get(idA);
    if (!adj) return [];
    return adj
      .filter(e => e.neighborId === idB)
      .map(e => this.linkMap.get(e.linkId)!)
      .filter(Boolean);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // SPATIAL QUERIES
  // ══════════════════════════════════════════════════════════════════════════

  /** Update spatial index with new positions. Call after ELK layout. */
  updatePositions(positions: Map<string, Point>): void {
    this.spatialGrid.rebuild(positions);
    this._version++;
  }

  /** O(1) position lookup */
  getPosition(id: string): Point | null {
    return this.spatialGrid.getPosition(id);
  }

  /** All positions map */
  get positions(): Map<string, Point> {
    return this.spatialGrid.allPositions();
  }

  /** Has positions been set? */
  get hasPositions(): boolean {
    return this.spatialGrid.size > 0;
  }

  /** O(k) entities within radius of a point */
  entitiesAtPoint(point: Point, radius?: number): string[] {
    return this.spatialGrid.entitiesAtPoint(point, radius);
  }

  /** O(√n) nearest entity to a point */
  nearestEntity(point: Point, maxRadius?: number): { id: string; distance: number } | null {
    return this.spatialGrid.nearest(point, maxRadius);
  }

  /** O(k) entities within a bounding box */
  entitiesInBounds(bounds: Bounds): string[] {
    return this.spatialGrid.entitiesInBounds(bounds);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // ENRICHED RESULTS
  // ══════════════════════════════════════════════════════════════════════════

  /** Get full enriched result for an entity ID */
  getEntityResult(id: string): EntityResult | null {
    const entity = this.entityMap.get(id);
    if (!entity) return null;

    return {
      entity,
      position: this.getPosition(id),
      connectionCount: this.getConnectionCount(id),
      typeName: this.typeName(entity.type_id),
      typeColor: this.typeColor(entity.type_id),
      typeIcon: this.typeIcon(entity.type_id),
      typeInterfaces: this.typeInterfaces(entity.type_id),
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // GRAPH ALGORITHMS (moved from useGraphInteractions for O(1) adjacency)
  // ══════════════════════════════════════════════════════════════════════════

  /** BFS shortest path using pre-built adjacency — O(n + m) worst case */
  bfsShortestPath(fromId: string, toId: string): { nodeIds: string[]; edgeIds: string[] } | null {
    if (!this.hasEntity(fromId) || !this.hasEntity(toId)) return null;
    if (fromId === toId) return { nodeIds: [fromId], edgeIds: [] };

    const visited = new Set<string>([fromId]);
    const parent = new Map<string, { node: string; edge: string }>();
    const queue = [fromId];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current === toId) break;

      const adj = this.adjacency.get(current);
      if (!adj) continue;

      for (const { neighborId, linkId } of adj) {
        if (!visited.has(neighborId)) {
          visited.add(neighborId);
          parent.set(neighborId, { node: current, edge: linkId });
          queue.push(neighborId);
        }
      }
    }

    if (!parent.has(toId)) return null;

    const nodeIds: string[] = [toId];
    const edgeIds: string[] = [];
    let cur = toId;
    while (parent.has(cur)) {
      const p = parent.get(cur)!;
      edgeIds.push(p.edge);
      nodeIds.push(p.node);
      cur = p.node;
    }

    return { nodeIds: nodeIds.reverse(), edgeIds: edgeIds.reverse() };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // FILTERING HELPERS
  // ══════════════════════════════════════════════════════════════════════════

  /** Filter entities excluding collapsed types — O(n) but uses type index */
  getVisibleEntities(collapsedTypes: Set<string>): GraphObject[] {
    if (collapsedTypes.size === 0) return this.entities;

    const results: GraphObject[] = [];
    for (const [id, entity] of this.entityMap) {
      if (!collapsedTypes.has(entity.type_id)) {
        results.push(entity);
      }
    }
    return results;
  }

  /** Filter links to only those between visible entities — O(m) */
  getVisibleLinks(visibleEntityIds: Set<string>): GraphLink[] {
    const results: GraphLink[] = [];
    for (const [, link] of this.linkMap) {
      if (visibleEntityIds.has(link.source_object_id) && visibleEntityIds.has(link.target_object_id)) {
        results.push(link);
      }
    }
    return results;
  }
}