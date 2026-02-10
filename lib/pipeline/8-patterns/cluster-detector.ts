// lib/pipeline/8-patterns/cluster-detector.ts
/**
 * L8: Cluster Detector
 * 
 * Groups related objects into meaningful clusters.
 * Uses the object graph structure (not raw signals) to find
 * natural groupings that represent business concepts:
 * 
 * - "The Acme Account" = Company + 3 contacts + 5 products + invoices
 * - "Q4 Launch" = Project + team members + related docs + timeline
 * - "Supply Chain Issue" = Vendor + delayed products + related comms
 * 
 * Clusters are the highest abstraction before actionable insights.
 */

import supabaseAdmin from '@/lib/db/client';
import { findConnectedComponents } from '../5-object-graph/graph-queries';

// ============================================================================
// TYPES
// ============================================================================

export interface ObjectCluster {
  id: string;
  label: string;
  description: string;
  anchor_object_id: string;
  anchor_name: string;
  anchor_type: string;
  member_count: number;
  members: Array<{ id: string; name: string; type_id: string; role_in_cluster: string }>;
  total_strength: number;
  types_distribution: Record<string, number>;
}

export interface ClusterResult {
  clusters: ObjectCluster[];
  unclustered_objects: number;
}

// ============================================================================
// MAIN
// ============================================================================

/**
 * Detect clusters in the object graph.
 * Strategy: find connected components, then label them by their anchor object.
 */
export async function detectClusters(
  userId: string,
  options: { minSize?: number; maxClusters?: number } = {},
): Promise<ClusterResult> {
  const minSize = options.minSize || 2;
  const maxClusters = options.maxClusters || 20;

  // Get connected components from graph
  const components = await findConnectedComponents(userId);

  const clusters: ObjectCluster[] = [];
  let unclustered = 0;

  for (const component of components) {
    if (component.size < minSize) {
      unclustered += component.size;
      continue;
    }

    // Fetch objects in this component
    const { data: objects } = await supabaseAdmin
      .from('objects')
      .select('id, name, type_id')
      .in('id', component.objects);

    if (!objects || objects.length === 0) continue;

    // Determine anchor: the most connected or most important object
    const anchor = selectAnchor(objects);

    // Get links within this cluster for strength
    const { data: links } = await supabaseAdmin
      .from('object_links')
      .select('source_object_id, target_object_id, relationship, strength')
      .eq('user_id', userId)
      .in('source_object_id', component.objects)
      .in('target_object_id', component.objects);

    const totalStrength = (links || []).reduce((s, l) => s + l.strength, 0);

    // Type distribution
    const typeDist: Record<string, number> = {};
    for (const obj of objects) {
      typeDist[obj.type_id] = (typeDist[obj.type_id] || 0) + 1;
    }

    // Assign roles based on type relative to anchor
    const members = objects.map(obj => ({
      id: obj.id,
      name: obj.name,
      type_id: obj.type_id,
      role_in_cluster: inferRole(obj, anchor, links || []),
    }));

    const label = generateClusterLabel(anchor, typeDist, members.length);
    const description = generateClusterDescription(anchor, typeDist, totalStrength);

    clusters.push({
      id: `cluster-${anchor.id.substring(0, 8)}`,
      label,
      description,
      anchor_object_id: anchor.id,
      anchor_name: anchor.name,
      anchor_type: anchor.type_id,
      member_count: members.length,
      members,
      total_strength: totalStrength,
      types_distribution: typeDist,
    });
  }

  // Sort by member_count × total_strength
  clusters.sort((a, b) => (b.member_count * b.total_strength) - (a.member_count * a.total_strength));

  return {
    clusters: clusters.slice(0, maxClusters),
    unclustered_objects: unclustered,
  };
}

// ============================================================================
// HELPERS
// ============================================================================

function selectAnchor(objects: Array<{ id: string; name: string; type_id: string }>): { id: string; name: string; type_id: string } {
  // Priority: company > project > person > product > others
  const PRIORITY: Record<string, number> = {
    company: 10, project: 8, person: 6, product: 5,
    transaction: 3, document: 2, event: 2, location: 1,
  };

  return objects.reduce((best, obj) => {
    const bestPrio = PRIORITY[best.type_id] || 0;
    const objPrio = PRIORITY[obj.type_id] || 0;
    return objPrio > bestPrio ? obj : best;
  }, objects[0]);
}

function inferRole(
  obj: { id: string; type_id: string },
  anchor: { id: string; type_id: string },
  links: Array<{ source_object_id: string; target_object_id: string; relationship: string }>,
): string {
  if (obj.id === anchor.id) return 'anchor';

  // Check direct relationship to anchor
  const directLink = links.find(l =>
    (l.source_object_id === anchor.id && l.target_object_id === obj.id) ||
    (l.target_object_id === anchor.id && l.source_object_id === obj.id)
  );

  if (directLink) return directLink.relationship;

  // Infer by type
  const TYPE_ROLES: Record<string, string> = {
    person: 'contact', product: 'associated_product', transaction: 'transaction',
    document: 'documentation', event: 'event', location: 'location', metric: 'metric',
  };

  return TYPE_ROLES[obj.type_id] || 'related';
}

function generateClusterLabel(
  anchor: { name: string; type_id: string },
  typeDist: Record<string, number>,
  memberCount: number,
): string {
  if (anchor.type_id === 'company') return `Cuenta: ${anchor.name}`;
  if (anchor.type_id === 'project') return `Proyecto: ${anchor.name}`;
  if (anchor.type_id === 'person') {
    if (typeDist.company) return `Red de ${anchor.name}`;
    return `Contacto: ${anchor.name}`;
  }
  return `Grupo: ${anchor.name} (+${memberCount - 1})`;
}

function generateClusterDescription(
  anchor: { name: string; type_id: string },
  typeDist: Record<string, number>,
  totalStrength: number,
): string {
  const parts = Object.entries(typeDist)
    .filter(([_, count]) => count > 0)
    .map(([type, count]) => `${count} ${type}${count > 1 ? 's' : ''}`)
    .join(', ');

  return `Cluster centrado en "${anchor.name}" con ${parts}. Fuerza total de conexiones: ${totalStrength}.`;
}