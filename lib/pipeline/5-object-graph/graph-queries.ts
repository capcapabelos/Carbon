/**
 * L5: Graph Queries
 * 
 * Advanced traversal and query operations on the object graph.
 * Neighbors, connected components, centrality, subgraph export.
 * 
 * @module lib/pipeline/5-object-graph/graph-queries
 */

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// NEIGHBOR QUERIES
// ============================================================================

/**
 * Get direct neighbors of an object (1-hop) with full object data.
 */
export async function getDirectNeighbors(
  userId: string,
  objectId: string,
): Promise<Array<{ id: string; name: string; type_id: string; relationship: string; strength: number }>> {
  const { data: links } = await supabaseAdmin
    .from('object_links')
    .select('source_object_id, target_object_id, relationship, strength')
    .eq('user_id', userId)
    .or(`source_object_id.eq.${objectId},target_object_id.eq.${objectId}`);

  if (!links || links.length === 0) return [];

  const neighborIds = links.map(l =>
    l.source_object_id === objectId ? l.target_object_id : l.source_object_id
  );

  const { data: objects } = await supabaseAdmin
    .from('objects')
    .select('id, name, type_id')
    .in('id', [...new Set(neighborIds)]);

  if (!objects) return [];

  const objectMap = new Map(objects.map(o => [o.id, o]));

  return links.map(link => {
    const neighborId = link.source_object_id === objectId ? link.target_object_id : link.source_object_id;
    const obj = objectMap.get(neighborId);
    return {
      id: neighborId,
      name: obj?.name || 'Unknown',
      type_id: obj?.type_id || 'unknown',
      relationship: link.relationship,
      strength: link.strength,
    };
  }).filter(n => n.name !== 'Unknown');
}

// ============================================================================
// CONNECTED COMPONENTS (clusters of related objects)
// ============================================================================

/**
 * Find connected components in the user's object graph.
 * Returns groups of object IDs that are all connected.
 */
export async function findConnectedComponents(
  userId: string,
): Promise<Array<{ objects: string[]; size: number; strongest_link: number }>> {
  // Load all links
  const { data: links } = await supabaseAdmin
    .from('object_links')
    .select('source_object_id, target_object_id, strength')
    .eq('user_id', userId);

  if (!links || links.length === 0) return [];

  // Build adjacency list
  const adj = new Map<string, Set<string>>();
  const strengths = new Map<string, number>();

  for (const link of links) {
    if (!adj.has(link.source_object_id)) adj.set(link.source_object_id, new Set());
    if (!adj.has(link.target_object_id)) adj.set(link.target_object_id, new Set());
    adj.get(link.source_object_id)!.add(link.target_object_id);
    adj.get(link.target_object_id)!.add(link.source_object_id);

    const edgeKey = [link.source_object_id, link.target_object_id].sort().join(':');
    strengths.set(edgeKey, Math.max(strengths.get(edgeKey) || 0, link.strength));
  }

  // BFS to find components
  const visited = new Set<string>();
  const components: Array<{ objects: string[]; size: number; strongest_link: number }> = [];

  for (const node of adj.keys()) {
    if (visited.has(node)) continue;

    const component: string[] = [];
    let maxStrength = 0;
    const queue = [node];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);
      component.push(current);

      for (const neighbor of adj.get(current) || []) {
        if (!visited.has(neighbor)) {
          queue.push(neighbor);
          const edgeKey = [current, neighbor].sort().join(':');
          maxStrength = Math.max(maxStrength, strengths.get(edgeKey) || 0);
        }
      }
    }

    components.push({
      objects: component,
      size: component.length,
      strongest_link: maxStrength,
    });
  }

  return components.sort((a, b) => b.size - a.size);
}

// ============================================================================
// CENTRALITY (most connected objects)
// ============================================================================

/**
 * Get the most connected objects in the graph (degree centrality).
 */
export async function getMostConnected(
  userId: string,
  limit: number = 20,
): Promise<Array<{ object_id: string; name: string; type_id: string; connections: number; total_strength: number }>> {
  const { data: links } = await supabaseAdmin
    .from('object_links')
    .select('source_object_id, target_object_id, strength')
    .eq('user_id', userId);

  if (!links || links.length === 0) return [];

  // Count connections per object
  const counts = new Map<string, { connections: number; strength: number }>();
  for (const link of links) {
    for (const id of [link.source_object_id, link.target_object_id]) {
      const existing = counts.get(id) || { connections: 0, strength: 0 };
      existing.connections++;
      existing.strength += link.strength;
      counts.set(id, existing);
    }
  }

  // Sort by connections
  const sorted = [...counts.entries()]
    .sort((a, b) => b[1].connections - a[1].connections)
    .slice(0, limit);

  // Fetch object details
  const { data: objects } = await supabaseAdmin
    .from('objects')
    .select('id, name, type_id')
    .in('id', sorted.map(([id]) => id));

  const objectMap = new Map((objects || []).map(o => [o.id, o]));

  return sorted.map(([id, stats]) => ({
    object_id: id,
    name: objectMap.get(id)?.name || 'Unknown',
    type_id: objectMap.get(id)?.type_id || 'unknown',
    connections: stats.connections,
    total_strength: stats.strength,
  }));
}

// ============================================================================
// FULL GRAPH EXPORT (for visualization)
// ============================================================================

/**
 * Export the entire object graph for visualization in the Data Map.
 * Returns nodes and edges in a format ready for ReactFlow.
 */
export async function exportGraph(
  userId: string,
  options: { maxNodes?: number; minStrength?: number } = {},
): Promise<{
  nodes: Array<{ id: string; name: string; type_id: string; properties: Record<string, string> }>;
  edges: Array<{ source: string; target: string; relationship: string; strength: number }>;
  stats: { total_nodes: number; total_edges: number; components: number };
}> {
  const maxNodes = options.maxNodes || 200;
  const minStrength = options.minStrength || 0;

  // Fetch objects
  const { data: objects } = await supabaseAdmin
    .from('objects')
    .select('id, name, type_id, object_properties(property_name, property_value)')
    .eq('user_id', userId)
    .order('last_seen_at', { ascending: false })
    .limit(maxNodes);

  // Fetch links
  let linkQuery = supabaseAdmin
    .from('object_links')
    .select('source_object_id, target_object_id, relationship, strength')
    .eq('user_id', userId);

  if (minStrength > 0) linkQuery = linkQuery.gte('strength', minStrength);

  const { data: links } = await linkQuery.order('strength', { ascending: false }).limit(500);

  const objectIds = new Set((objects || []).map(o => o.id));

  const nodes = (objects || []).map((obj: any) => ({
    id: obj.id,
    name: obj.name,
    type_id: obj.type_id,
    properties: Object.fromEntries(
      (obj.object_properties || []).map((p: any) => [p.property_name, p.property_value])
    ),
  }));

  // Only include edges where both nodes are in the result set
  const edges = (links || [])
    .filter(l => objectIds.has(l.source_object_id) && objectIds.has(l.target_object_id))
    .map(l => ({
      source: l.source_object_id,
      target: l.target_object_id,
      relationship: l.relationship,
      strength: l.strength,
    }));

  const components = await findConnectedComponents(userId);

  return {
    nodes,
    edges,
    stats: {
      total_nodes: nodes.length,
      total_edges: edges.length,
      components: components.length,
    },
  };
}