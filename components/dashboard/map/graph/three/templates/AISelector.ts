// components/dashboard/map/graph/three/templates/AISelector.ts
// AI Template Selector — auto-matches ontology → best 3D template
// Weighted scoring: interfaces, entity types, density, connections
// v1.0 — Step 6 Part 1

import {
  getAllTemplates,
  type TemplateDescriptor,
  type TemplateEntity,
  type TemplateConnection,
} from './TemplateRegistry';

// ============================================================================
// TYPES
// ============================================================================

export interface SelectorResult {
  templateId: string;
  template: TemplateDescriptor;
  score: number;             // 0-100
  confidence: number;        // 0-1, how confident we are this is right
  reason: string;            // human-readable explanation
  params: Record<string, any>;  // template-specific parameters
}

export interface OntologyProfile {
  // Entity analysis
  totalEntities: number;
  typeDistribution: Map<string, number>;    // typeId → count
  interfaceDistribution: Map<string, number>;  // interface → count

  // Relationship analysis
  totalConnections: number;
  avgConnectionsPerEntity: number;
  maxConnections: number;
  hierarchyDepth: number;         // if tree-like structure detected

  // Interface ratios
  locatableRatio: number;         // 0-1
  temporalRatio: number;
  priceableRatio: number;
  contactableRatio: number;

  // Density
  density: 'sparse' | 'medium' | 'dense';

  // Special features detected
  hasTrailData: boolean;
  hasHierarchy: boolean;
  hasCycles: boolean;
  dominantType: string | null;     // type with most instances
  dominantInterface: string | null;
}

// ============================================================================
// PROFILE BUILDER — analyzes entities to build ontology profile
// ============================================================================

export function buildOntologyProfile(
  entities: TemplateEntity[],
  connections: TemplateConnection[],
): OntologyProfile {
  const typeDistribution = new Map<string, number>();
  const interfaceDistribution = new Map<string, number>();
  let locatableCount = 0;
  let temporalCount = 0;
  let priceableCount = 0;
  let contactableCount = 0;
  let hasTrailData = false;

  // Count types and interfaces
  for (const entity of entities) {
    typeDistribution.set(entity.typeId, (typeDistribution.get(entity.typeId) || 0) + 1);

    for (const iface of entity.interfaces) {
      interfaceDistribution.set(iface, (interfaceDistribution.get(iface) || 0) + 1);
    }

    if (entity.interfaces.includes('locatable') || entity.location) locatableCount++;
    if (entity.interfaces.includes('temporal') || entity.temporal) temporalCount++;
    if (entity.interfaces.includes('priceable') || entity.price) priceableCount++;
    if (entity.interfaces.includes('contactable') || entity.contact) contactableCount++;
    if (entity.trail && entity.trail.length > 1) hasTrailData = true;
  }

  // Connection analysis
  const connCounts = new Map<string, number>();
  const parentMap = new Map<string, string>();

  for (const conn of connections) {
    connCounts.set(conn.sourceId, (connCounts.get(conn.sourceId) || 0) + 1);
    connCounts.set(conn.targetId, (connCounts.get(conn.targetId) || 0) + 1);

    // Detect hierarchy (reports_to, parent_of, belongs_to, etc.)
    const rel = conn.relationship.toLowerCase();
    if (rel.includes('report') || rel.includes('parent') || rel.includes('manages') ||
        rel.includes('belongs') || rel.includes('child') || rel.includes('subordinate')) {
      parentMap.set(conn.sourceId, conn.targetId);
    }
  }

  const connectionCounts = Array.from(connCounts.values());
  const maxConnections = connectionCounts.length > 0 ? Math.max(...connectionCounts) : 0;
  const avgConnections = connectionCounts.length > 0
    ? connectionCounts.reduce((a, b) => a + b, 0) / connectionCounts.length
    : 0;

  // Detect hierarchy depth
  let hierarchyDepth = 0;
  if (parentMap.size > 0) {
    const visited = new Set<string>();
    for (const startId of parentMap.keys()) {
      let depth = 0;
      let current = startId;
      while (parentMap.has(current) && !visited.has(current)) {
        visited.add(current);
        current = parentMap.get(current)!;
        depth++;
      }
      hierarchyDepth = Math.max(hierarchyDepth, depth);
    }
  }

  // Detect cycles (simplified: if any node appears as both source and target)
  const sources = new Set(connections.map(c => c.sourceId));
  const targets = new Set(connections.map(c => c.targetId));
  const hasCycles = [...sources].some(s => targets.has(s)) && connections.length > entities.length;

  // Density classification
  const total = entities.length;
  const density: OntologyProfile['density'] =
    total > 200 ? 'dense' : total > 30 ? 'medium' : 'sparse';

  // Dominant type/interface
  let dominantType: string | null = null;
  let maxTypeCount = 0;
  for (const [typeId, count] of typeDistribution) {
    if (count > maxTypeCount) {
      maxTypeCount = count;
      dominantType = typeId;
    }
  }

  let dominantInterface: string | null = null;
  let maxIfaceCount = 0;
  for (const [iface, count] of interfaceDistribution) {
    if (count > maxIfaceCount) {
      maxIfaceCount = count;
      dominantInterface = iface;
    }
  }

  return {
    totalEntities: total,
    typeDistribution,
    interfaceDistribution,
    totalConnections: connections.length,
    avgConnectionsPerEntity: avgConnections,
    maxConnections,
    hierarchyDepth,
    locatableRatio: total > 0 ? locatableCount / total : 0,
    temporalRatio: total > 0 ? temporalCount / total : 0,
    priceableRatio: total > 0 ? priceableCount / total : 0,
    contactableRatio: total > 0 ? contactableCount / total : 0,
    density,
    hasTrailData,
    hasHierarchy: hierarchyDepth >= 2,
    hasCycles,
    dominantType,
    dominantInterface,
  };
}

// ============================================================================
// SCORING ENGINE — scores each template against the ontology profile
// ============================================================================

function scoreTemplate(
  template: TemplateDescriptor,
  profile: OntologyProfile,
): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];

  // ── 1. Required interfaces (hard filter) ──
  for (const reqIface of template.requiredInterfaces) {
    const count = profile.interfaceDistribution.get(reqIface) || 0;
    if (count === 0) {
      return { score: -1, reasons: [`Missing required interface: ${reqIface}`] };
    }
  }

  // ── 2. Interface match score (0-30 points) ──
  const ifaceScore = (() => {
    if (template.requiredInterfaces.length === 0) return 10; // generic template

    let matched = 0;
    for (const reqIface of template.requiredInterfaces) {
      const ratio = (profile.interfaceDistribution.get(reqIface) || 0) / Math.max(1, profile.totalEntities);
      matched += ratio;
    }
    const avgMatch = matched / template.requiredInterfaces.length;
    return avgMatch * 30;
  })();
  score += ifaceScore * template.interfaceWeight;
  if (ifaceScore > 15) {
    reasons.push(`Strong interface match (${Math.round(ifaceScore)}/30)`);
  }

  // ── 3. Optional interfaces bonus (0-10 points) ──
  for (const optIface of template.optionalInterfaces) {
    const count = profile.interfaceDistribution.get(optIface) || 0;
    if (count > 0) {
      score += 2.5;
      reasons.push(`Bonus: ${optIface} interface available`);
    }
  }

  // ── 4. Entity type match (0-30 points) ──
  const typeScore = (() => {
    if (template.preferredEntityTypes.length === 0) return 5; // generic

    let matchedEntities = 0;
    for (const prefType of template.preferredEntityTypes) {
      matchedEntities += profile.typeDistribution.get(prefType) || 0;
    }
    return Math.min(30, (matchedEntities / Math.max(1, profile.totalEntities)) * 30);
  })();
  score += typeScore * template.typeWeight;
  if (typeScore > 10) {
    reasons.push(`Entity types align (${Math.round(typeScore)}/30)`);
  }

  // ── 5. Entity count fitness (0-10 points) ──
  if (profile.totalEntities >= template.minEntities && profile.totalEntities <= template.maxEntities) {
    const fitRange = template.maxEntities - template.minEntities;
    const optimal = template.minEntities + fitRange * 0.3; // sweet spot at 30% of range
    const distance = Math.abs(profile.totalEntities - optimal) / fitRange;
    score += (1 - distance * 0.5) * 10;
  } else if (profile.totalEntities < template.minEntities) {
    score -= 5;
    reasons.push(`Below minimum entities (${profile.totalEntities} < ${template.minEntities})`);
  } else {
    score -= 10;
    reasons.push(`Exceeds maximum entities (${profile.totalEntities} > ${template.maxEntities})`);
  }

  // ── 6. Density preference (0-10 points) ──
  if (template.densityPreference === 'any' || template.densityPreference === profile.density) {
    score += 8;
  } else if (
    (template.densityPreference === 'medium' && profile.density !== 'medium') ||
    (template.densityPreference === 'sparse' && profile.density === 'dense') ||
    (template.densityPreference === 'dense' && profile.density === 'sparse')
  ) {
    score += 2;
  }

  // ── 7. Special bonuses ──

  // Hierarchy bonus for orgchart
  if (template.id === 'orgchart' && profile.hasHierarchy) {
    score += 15;
    reasons.push('Hierarchical structure detected');
  }

  // Trail data bonus for globe
  if (template.id === 'globe' && profile.hasTrailData) {
    score += 10;
    reasons.push('Migration/movement trail data available');
  }

  // High connectivity bonus for network
  if (template.id === 'network' && profile.avgConnectionsPerEntity > 3) {
    score += 10;
    reasons.push(`Dense connections (avg ${profile.avgConnectionsPerEntity.toFixed(1)}/entity)`);
  }

  // Cycles bonus for dataflow
  if (template.id === 'dataflow' && profile.hasCycles) {
    score += 8;
    reasons.push('Cyclic data flow patterns detected');
  }

  return { score: Math.max(0, score), reasons };
}

// ============================================================================
// PARAMETER GENERATOR — creates template-specific config from profile
// ============================================================================

function generateParams(
  template: TemplateDescriptor,
  profile: OntologyProfile,
  entities: TemplateEntity[],
): Record<string, any> {
  const params: Record<string, any> = {};

  switch (template.id) {
    case 'globe':
      params.globeRadius = 5;
      params.autoRotate = profile.totalEntities < 100;
      params.showArcs = profile.totalConnections > 0;
      params.showTrails = profile.hasTrailData;
      params.markerScale = profile.totalEntities > 200 ? 0.5 : 1;
      params.arcElevation = profile.totalEntities > 100 ? 0.15 : 0.3;
      break;

    case 'heatmap3d':
      params.resolution = profile.totalEntities > 1000 ? 128 : 64;
      params.heightScale = 2;
      params.colorScheme = profile.priceableRatio > 0.5 ? 'revenue' : 'density';
      break;

    case 'network':
      params.forceStrength = profile.avgConnectionsPerEntity > 5 ? 0.3 : 0.6;
      params.linkDistance = profile.totalEntities > 100 ? 3 : 5;
      params.dimensions = 3;
      params.showLabels = profile.totalEntities < 50;
      params.particleFlow = profile.totalConnections > 20;
      break;

    case 'orgchart':
      params.levelSpacing = 4;
      params.siblingSpacing = 2.5;
      params.orientation = 'top-down';
      params.showAvatars = profile.contactableRatio > 0.3;
      break;

    case 'timeline3d':
      params.timeAxis = 'z';
      params.spread = profile.totalEntities > 50 ? 'wide' : 'compact';
      params.showConnections = profile.totalConnections > 0;
      break;

    case 'supplychain':
      params.flowDirection = 'left-to-right';
      params.tierDetection = 'auto';
      params.showFlowParticles = true;
      params.showBottlenecks = profile.priceableRatio > 0;
      break;

    case 'dataflow':
      params.layout = 'layered';
      params.particleSpeed = 0.5;
      params.showThroughput = true;
      params.animate = true;
      break;

    case 'floorplan':
      params.viewAngle = 'isometric';
      params.gridSize = 1;
      params.wallHeight = 2;
      params.showLabels = true;
      break;

    case 'constellation':
      params.forceStrength = 0.5;
      params.dimensions = 3;
      params.colorBy = 'type';
      params.sizeBy = 'connections';
      params.showLabels = profile.totalEntities < 80;
      params.ambientParticles = true;
      break;
  }

  return params;
}

// ============================================================================
// MAIN SELECTOR API
// ============================================================================

/**
 * Select the best template for the given entities and connections.
 * Returns ranked list of compatible templates with scores and parameters.
 */
export function selectTemplate(
  entities: TemplateEntity[],
  connections: TemplateConnection[],
): SelectorResult[] {
  if (entities.length === 0) {
    const constellation = getAllTemplates().find(t => t.id === 'constellation')!;
    return [{
      templateId: 'constellation',
      template: constellation,
      score: 50,
      confidence: 0.5,
      reason: 'No entities — using default constellation view',
      params: { forceStrength: 0.5, dimensions: 3 },
    }];
  }

  const profile = buildOntologyProfile(entities, connections);
  const results: SelectorResult[] = [];

  for (const template of getAllTemplates()) {
    const { score, reasons } = scoreTemplate(template, profile);

    if (score < 0) continue; // Failed hard requirement

    const confidence = Math.min(1, score / 70); // 70+ = high confidence
    const reason = reasons.length > 0
      ? reasons.join('. ')
      : `General compatibility (score: ${Math.round(score)})`;

    results.push({
      templateId: template.id,
      template,
      score,
      confidence,
      reason,
      params: generateParams(template, profile, entities),
    });
  }

  // Sort by score descending
  results.sort((a, b) => b.score - a.score);

  return results;
}

/**
 * Quick select — returns the single best template.
 */
export function selectBestTemplate(
  entities: TemplateEntity[],
  connections: TemplateConnection[],
): SelectorResult {
  const results = selectTemplate(entities, connections);
  return results[0]; // Always returns at least constellation as fallback
}