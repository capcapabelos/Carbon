// ═══════════════════════════════════════════════════════════════════
// lib/ai/twin-scaffolder.ts — Twin Knowledge Scaffold Engine v3.1
// ═══════════════════════════════════════════════════════════════════
//
// v3.1: DeepWiki-level Overview — the Twin Overview snippet now
//       generates architectural narrative instead of a flat entity
//       list. Structure: Identity paragraph → Core Architecture →
//       Data Stack table → Major Subsystems with cross-references →
//       Relationship Topology → Community Structure → Diagram →
//       Charts → Maps. Inspired by Devin AI's DeepWiki.
//
// v3.0: Geo Map visualizations — point_map, choropleth, geo_heatmap.
//       Reads :Object nodes with location spatial index from Neo4j.
//       New MapSpecData interface, map builders, enrichWithContent
//       injections for entity profiles, overview, community, population.
//
// v2.0: Advanced chart types — dual_axis, waterfall, heatmap,
//       histogram, bubble. New builders for connection strength,
//       anomaly cascade, property completeness, health distribution,
//       and community quality matrices.
//
// v1.1: Added 'chart' ContentSection type. enrichWithContent() now
//       generates ChartSpec data for health comparisons, segment
//       breakdowns, quality radar profiles, and composed analytics.
//       The frontend's SectionRenderer dispatches 'chart' sections
//       to <ChartRenderer> — same component used by CiroChat.
//
// v1.0: Translates the ENTIRE digital twin graph into a navigable
//       folder/snippet knowledge structure. Zero LLM — pure
//       deterministic engineering from computed graph metrics.
//
// KEY DIFFERENCES FROM ciro-scaffolder.ts:
//
//   1. SCOPE: Operates on the full user graph, not a canvas/lens scope
//   2. SOURCE: Reads from Neo4j directly (ObjectTypes, metrics, vitals)
//      plus the twin synthesis narrative — no CanvasScopeSnapshot
//   3. PERSISTENCE: Writes to `project_files` under the twin project,
//      with `graph_node_id` anchors for delta reconciliation
//   4. DELTA-AWARE: Compares plan vs existing items, never destroys
//      user-edited content (auto_managed flag)
//   5. RICHER: Generates Community folders, Data Flow, Schema snippets,
//      Population snippets — things the canvas scaffolder couldn't do
//      because it only saw the lens projection
//
// TRIGGERED BY: digital-twin.ts after Step 5 (synthesis)
//
// COST: Zero tokens. Zero AI calls. Pure Cypher reads + Supabase writes.
//
// ═══════════════════════════════════════════════════════════════════

import { logger } from '@/lib/logger';
import { neo4jQuery } from '@/lib/db/neo4j';

// ════════════════════════════════════════════════════════════════
// TYPES
// ════════════════════════════════════════════════════════════════

interface PlannedFolder {
  name: string;
  icon: string | null;
  color: string | null;
  purpose: string;
  graphNodeId: string | null;
  graphLabel: string | null;
  children: PlannedSnippet[];
}

interface PlannedSnippet {
  name: string;
  icon: string | null;
  color: string | null;
  metadata: TwinSnippetMeta;
  graphNodeId: string | null;
  graphLabel: string | null;
}

export interface TwinSnippetMeta {
  description: string;
  category: 'overview' | 'entity_profile' | 'schema' | 'population' | 'relationship' | 'community' | 'flow' | 'investigation' | 'monitoring' | 'action';
  focusEntities: string[];
  relatedEntities: string[];
  reason: string;
  suggestedPrompt: string;
  sourcePatterns: string[];
  autoPopulate: boolean;
  tags: string[];
  origin: 'twin_scaffold';
  siblings?: string[];
  content?: ContentSection[];
  healthScore?: number;
  hubScore?: number;
  riskCategory?: string;
  [key: string]: any;
}

/** A renderable content section within a snippet.
 *  v1.1: Added 'chart' type with chartSpec field for interactive Recharts visualizations.
 *  v3.0: Added 'map' type with mapSpec field for geographic visualizations. */
export interface ContentSection {
  id: string;
  title: string;
  type: 'prose' | 'keyvalue' | 'list' | 'table' | 'diagram' | 'chart' | 'map';
  body: string;
  items?: string[];
  rows?: Array<{ key: string; value: string }>;
  headers?: string[];
  tableRows?: string[][];
  diagramType?: 'graph' | 'flowchart' | 'mindmap' | 'pie';
  /** For type='chart': the full ChartSpec that ChartRenderer expects.
   *  Stored as JSON in Supabase, parsed by SectionRenderer in TwinKnowledgeView. */
  chartSpec?: ChartSpecData;
  /** v3.0: For type='map': the full MapSpec that MapRenderer expects. */
  mapSpec?: MapSpecData;
}

/** Mirrors the ChartSpec interface from ChartRenderer.tsx.
 *  Defined here to avoid importing frontend code into a backend module. */
interface ChartSpecData {
  type: string;
  title?: string;
  subtitle?: string;
  xAxis?: { key: string; label?: string };
  yAxis?: { key?: string; label?: string };
  series: Array<{ key: string; label?: string; color?: string; type?: string; yAxisId?: string }>;
  data: Array<Record<string, unknown>>;
  config?: {
    height?: number;
    stacked?: boolean;
    showGrid?: boolean;
    showLegend?: boolean;
    showTooltip?: boolean;
    colorScheme?: string;
  };
  /** v2.0: Bubble chart — Z-axis controls size */
  zAxis?: { key: string; label?: string; range?: [number, number] };
  /** v2.0: Bubble/scatter — color gradient per data point */
  colorAxis?: { key: string; label?: string; gradient?: [string, string] };
  /** v2.0: Heatmap grid config */
  heatmap?: {
    xCategories?: string[];
    yCategories?: string[];
    valueKey?: string;
    colorRange?: [string, string];
  };
  /** v2.0: Histogram binning */
  histogram?: { binCount?: number; binWidth?: number };
  /** v2.0: Dual-axis right Y label */
  yAxisRight?: { label?: string };
  /** v2.0: Waterfall appearance */
  waterfall?: {
    positiveColor?: string;
    negativeColor?: string;
    totalColor?: string;
    showTotal?: boolean;
  };
  /** v2.0: Box plot statistical keys */
  boxPlot?: {
    minKey?: string;
    q1Key?: string;
    medianKey?: string;
    q3Key?: string;
    maxKey?: string;
  };
}

interface MapSpecData {
  type: 'point_map' | 'choropleth' | 'geo_heatmap';
  title?: string;
  subtitle?: string;
  points?: Array<{
    id: string;
    name: string;
    lat: number;
    lng: number;
    value?: number;
    category?: string;
    color?: string;
    size?: number;
    properties?: Record<string, unknown>;
  }>;
  choropleth?: {
    level?: 'country' | 'state';
    regionKey?: string;
    valueLabel?: string;
    regions: Array<{ name: string; value: number; code?: string }>;
    colorRange?: [string, string];
  };
  config?: {
    height?: number;
    colorField?: string;
    sizeField?: string;
    colorRange?: [string, string];
    sizeRange?: [number, number];
    showLegend?: boolean;
    clustering?: boolean;
    globe?: boolean;
    zoom?: number;
    heatmapRadius?: number;
    heatmapIntensity?: number;
  };
  legend?: {
    title: string;
    items?: Array<{ label: string; color: string; count?: number }>;
    gradient?: { label: string; min: number; max: number; colorRange: [string, string] };
  };
}

interface SchemaDigest {
  columnCount: number;
  primaryKey: string | null;
  foreignKeys: string[];
  identifiers: string[];
  completeness: number;
}

interface PopulationDigest {
  totalActive: number;
  totalInactive: number;
  growthRate: number;
  topSegments: Array<{ name: string; count: number; percentage: number }>;
}

export interface TwinScaffoldResult {
  foldersCreated: number;
  foldersUpdated: number;
  snippetsCreated: number;
  snippetsUpdated: number;
  itemsMarkedStale: number;
  totalItems: number;
  structure: Array<{ folder: string; snippets: string[] }>;
  durationMs: number;
}

// ════════════════════════════════════════════════════════════════
// TWIN INTELLIGENCE — Full graph snapshot for scaffolding
// ════════════════════════════════════════════════════════════════

interface TwinType {
  id: string;
  name: string;
  description: string;
  pluralName: string;
  synthesis: string;
  sourceService: string;
  totalObjects: number;
  healthScore: number;
  riskScore: number;
  riskCategory: string;
  hubScore: number;
  pageRank: number;
  bridgeScore: number;
  influenceScore: number;
  flowRole: string;
  flowDepth: number;
  communityId: number;
  communityLabel: number;
  cascadeImpact: number;
  contagionRisk: number;
  degree: number;
  schemaAnalysis: string | null;
  populationAnalysis: string | null;
  crossTypeContext: string | null;
  dataLineage: string | null;
  relationshipTopology: string | null;
}

interface TwinSegment {
  id: string;
  name: string;
  parentTypeId: string;
  parentTypeName: string;
  estimatedCount: number;
  percentage: number;
  description: string;
}

interface TwinAnomaly {
  id: string;
  anomalyType: string;
  severity: string;
  description: string;
  parentTypeId: string;
  parentTypeName: string;
  weight: number;
}

interface TwinConnection {
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  relType: string;
  weight: number;
  confidence: number;
  meaning: string;
  fkProperty: string;
}

interface TwinCommunity {
  label: number;
  memberCount: number;
  memberNames: string[];
  memberIds: string[];
  avgHealth: number;
  totalObjects: number;
}

interface TwinVitals {
  typeCount: number;
  totalObjects: number;
  totalLinks: number;
  segmentCount: number;
  anomalyCount: number;
  communityCount: number;
  avgHealth: number;
  avgRisk: number;
  graphDensity: number;
  criticalTypes: number;
  warningTypes: number;
  synthesis: string | null;
}

/** v3.0: A locatable object with coordinates from Neo4j spatial index */
interface TwinLocatableObject {
  id: string;
  name: string;
  objectTypeId: string;
  objectTypeName: string;
  lat: number;
  lng: number;
  propertiesJson: string | null;
}

/** v4.0: Real property definitions from object_type_properties */
interface TwinProperty {
  id: string;
  objectTypeId: string;
  objectTypeName: string;
  column: string;
  displayName: string;
  dataType: string;
  role: string;
}

/** v4.0: Real user-defined link types from link_types table */
interface TwinLinkType {
  id: string;
  name: string;
  displayName: string;
  description: string;
  sourceTypeId: string;
  sourceTypeName: string;
  targetTypeId: string;
  targetTypeName: string;
  cardinality: string;
  foreignKeyColumn: string;
}

/** v4.0: Instance link stats — aggregated LINKED_TO between Object nodes */
interface TwinInstanceLinkStat {
  linkTypeName: string;
  sourceTypeName: string;
  targetTypeName: string;
  linkCount: number;
}

interface TwinIntelligence {
  vitals: TwinVitals;
  types: TwinType[];
  segments: TwinSegment[];
  anomalies: TwinAnomaly[];
  connections: TwinConnection[];
  communities: TwinCommunity[];
  criticalPath: Array<{ from: string; to: string }>;
  /** v3.0: All objects with geo coordinates */
  locatableObjects: TwinLocatableObject[];
  /** v4.0: Real property definitions per ObjectType */
  properties: TwinProperty[];
  /** v4.0: Real user-defined link types */
  linkTypes: TwinLinkType[];
  /** v4.0: Instance link stats — how many real links exist */
  instanceLinkStats: TwinInstanceLinkStat[];
}

// ════════════════════════════════════════════════════════════════
// ICON + COLOR CONSTANTS
// ════════════════════════════════════════════════════════════════

const ICON = {
  overview: 'radar',
  entity: 'cube',
  schema: 'settings',
  population: 'chart',
  relationship: 'link',
  community: 'globe',
  flow: 'workflow',
  investigation: 'flask',
  monitoring: 'pulse',
  action: 'bolt',
  health: 'shield',
  report: 'report',
  alert: 'alert',
  grid: 'grid',
} as const;

const FOLDER_COLOR = null;

const SC = {
  focus: '#3b82f6',
  context: '#8b5cf6',
  health: '#22c55e',
  risk: '#ef4444',
  warning: '#f97316',
  neutral: '#94a3b8',
  relationship: '#14b8a6',
  community: '#8b5cf6',
  flow: '#06b6d4',
  action: '#eab308',
} as const;

/** v3.0: Color palette for entity types on multi-type maps */
const GEO_TYPE_COLORS = [
  '#4B83F0', '#34D399', '#F59E0B', '#EF4444', '#8B5CF6',
  '#EC4899', '#06B6D4', '#F97316', '#14B8A6', '#A78BFA',
];

/** v3.0: Max objects per map spec (avoid huge JSON in Supabase) */
const MAX_MAP_POINTS = 500;

function healthColor(score: number): string {
  if (score < 0.4) return SC.risk;
  if (score < 0.7) return SC.warning;
  return SC.health;
}

// ════════════════════════════════════════════════════════════════
// CHART BUILDERS — Neo4j data → ChartSpec for Knowledge View
//
// v1.1: Pure deterministic. Zero AI. Reads TwinIntelligence and
// produces ChartSpecData objects stored as JSON in project_files.
// The frontend's SectionRenderer renders them via <ChartRenderer>.
// ════════════════════════════════════════════════════════════════

function buildRecordCountChart(types: TwinType[]): ChartSpecData | null {
  if (types.length < 2) return null;
  return {
    type: types.some(t => t.name.length > 12) ? 'horizontal_bar' : 'bar',
    title: 'Records by Entity Type',
    subtitle: `Total: ${types.reduce((s, t) => s + t.totalObjects, 0).toLocaleString()} records`,
    xAxis: { key: 'entity', label: 'Entity Type' },
    yAxis: { label: 'Record Count' },
    series: [{ key: 'records', label: 'Records', color: '#34D399' }],
    data: types.map(t => ({
      entity: t.name,
      records: t.totalObjects,
    })),
  };
}

function buildQualityRadarChart(t: TwinType): ChartSpecData | null {
  const schema = safeParse(t.schemaAnalysis, null);
  const pop = safeParse(t.populationAnalysis, null);
  const topo = safeParse(t.relationshipTopology, null);

  // Build dimensions from available data
  const dimensions: Array<{ dimension: string; score: number }> = [];

  // Completeness from schema
  if (schema?.dataProfile?.completenessScore != null) {
    dimensions.push({ dimension: 'Completeness', score: Math.round(schema.dataProfile.completenessScore * 100) });
  } else {
    dimensions.push({ dimension: 'Completeness', score: Math.round(t.healthScore * 100) });
  }

  // Uniqueness — proxy from anomalies (fewer duplication anomalies = higher uniqueness)
  const hasDupAnomaly = safeParse(t.populationAnalysis, null)?.anomalies?.some(
    (a: any) => a.anomalyType?.includes('duplicate') || a.description?.toLowerCase().includes('duplicate')
  );
  dimensions.push({ dimension: 'Uniqueness', score: hasDupAnomaly ? 45 : 82 });

  // Connectivity — based on degree and hub score
  dimensions.push({ dimension: 'Connectivity', score: Math.min(100, Math.round((t.degree / Math.max(1, t.degree)) * 50 + t.hubScore * 50)) });

  // Reliability — from data lineage
  const lineage = safeParse(t.dataLineage, null);
  if (lineage?.reliability?.score != null) {
    dimensions.push({ dimension: 'Reliability', score: Math.round(lineage.reliability.score * 100) });
  }

  // Segmentation — how well-segmented is the population
  if (pop?.segments?.length > 0) {
    const segScore = Math.min(100, pop.segments.length * 20);
    dimensions.push({ dimension: 'Segmentation', score: segScore });
  }

  // Referential integrity — from topology coverage
  if (topo?.linkTypes?.length > 0) {
    const coverageScores = topo.linkTypes
      .filter((l: any) => l.coverage)
      .map((l: any) => {
        const c = String(l.coverage).replace('%', '');
        return parseFloat(c) || 50;
      });
    if (coverageScores.length > 0) {
      const avgCoverage = coverageScores.reduce((a: number, b: number) => a + b, 0) / coverageScores.length;
      dimensions.push({ dimension: 'Referential', score: Math.round(avgCoverage) });
    }
  }

  if (dimensions.length < 3) return null;

  return {
    type: 'radar',
    title: `${t.name} — Quality Profile`,
    subtitle: `${dimensions.length} quality dimensions assessed`,
    xAxis: { key: 'dimension' },
    series: [{ key: 'score', label: 'Score', color: '#4B83F0' }],
    data: dimensions,
  };
}

function buildSegmentBreakdownChart(t: TwinType, segs: TwinSegment[]): ChartSpecData | null {
  if (segs.length < 2) return null;
  const topSegs = segs.slice(0, 8);
  const othersCount = segs.slice(8).reduce((s, seg) => s + seg.estimatedCount, 0);

  const data: Array<Record<string, unknown>> = topSegs.map(seg => ({
    segment: seg.name,
    count: seg.estimatedCount,
  }));

  if (othersCount > 0) {
    data.push({ segment: 'Other', count: othersCount });
  }

  // Use pie for ≤6, bar for more
  const usePie = data.length <= 6;

  return usePie ? {
    type: 'pie',
    title: `${t.name} — Segment Distribution`,
    subtitle: `${segs.length} segments, ${t.totalObjects.toLocaleString()} total records`,
    xAxis: { key: 'segment' },
    series: [{ key: 'count', label: 'Records' }],
    data,
  } : {
    type: 'horizontal_bar',
    title: `${t.name} — Segment Distribution`,
    subtitle: `${segs.length} segments, ${t.totalObjects.toLocaleString()} total records`,
    xAxis: { key: 'segment', label: 'Segment' },
    yAxis: { label: 'Records' },
    series: [{ key: 'count', label: 'Records', color: '#8B5CF6' }],
    data,
  };
}

// ════════════════════════════════════════════════════════════════
// CHART BUILDERS — v2.0 Advanced types
// ════════════════════════════════════════════════════════════════

/** heatmap: Property completeness across entity types */
function buildPropertyCompletenessHeatmap(types: TwinType[]): ChartSpecData | null {
  const typeNames: string[] = [];
  const propNames = new Set<string>();
  const completenessMap = new Map<string, number>();

  for (const t of types) {
    const schema = safeParse(t.schemaAnalysis, null);
    if (!schema?.propertySemantics?.length) continue;
    typeNames.push(t.name);
    for (const p of schema.propertySemantics) {
      if (!p.column) continue;
      propNames.add(p.column);
      const completeness = p.completeness != null
        ? Math.round(p.completeness * 100)
        : (p.importance === 'high' ? 85 : p.importance === 'medium' ? 65 : 40);
      completenessMap.set(`${t.name}::${p.column}`, completeness);
    }
  }

  if (typeNames.length < 2 || propNames.size < 2) return null;

  // Top 10 most common properties
  const propFreq = new Map<string, number>();
  for (const p of propNames) {
    const freq = typeNames.filter(tn => completenessMap.has(`${tn}::${p}`)).length;
    propFreq.set(p, freq);
  }
  const topProps = [...propFreq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([p]) => p);

  const data: Array<Record<string, unknown>> = [];
  for (const tn of typeNames) {
    for (const prop of topProps) {
      const val = completenessMap.get(`${tn}::${prop}`);
      if (val !== undefined) {
        data.push({ entity: tn, property: prop, completeness: val });
      }
    }
  }

  if (data.length < 4) return null;

  return {
    type: 'heatmap',
    title: 'Property Completeness Map',
    subtitle: `${topProps.length} properties across ${typeNames.length} entity types`,
    xAxis: { key: 'property', label: 'Property' },
    yAxis: { label: 'Entity Type' },
    series: [{ key: 'completeness', label: 'Completeness %' }],
    data,
    heatmap: {
      xCategories: topProps,
      yCategories: typeNames,
      valueKey: 'completeness',
      colorRange: ['#1e293b', '#3B82F6'],
    },
  };
}

/** bubble: Connection analysis — weight × confidence × degree × health */
function buildConnectionBubbleChart(connections: TwinConnection[], types: TwinType[]): ChartSpecData | null {
  if (connections.length < 3) return null;

  const typeMap = new Map(types.map(t => [t.name, t]));
  const seen = new Set<string>();
  const data: Array<Record<string, unknown>> = [];

  for (const c of connections) {
    const key = [c.fromName, c.toName].sort().join('↔');
    if (seen.has(key)) continue;
    seen.add(key);

    const fromType = typeMap.get(c.fromName);
    const toType = typeMap.get(c.toName);
    const avgDegree = ((fromType?.degree || 0) + (toType?.degree || 0)) / 2;
    const avgHealth = ((fromType?.healthScore || 0) + (toType?.healthScore || 0)) / 2;

    data.push({
      label: `${c.fromName} ↔ ${c.toName}`,
      weight: Math.round(c.weight * 100) / 100,
      confidence: Math.round(c.confidence * 100) / 100,
      degree: Math.max(1, Math.round(avgDegree)),
      health: Math.round(avgHealth * 100),
    });
  }

  if (data.length < 3) return null;

  return {
    type: 'bubble',
    title: 'Connection Strength Analysis',
    subtitle: `${data.length} relationships — size = degree, color = health`,
    xAxis: { key: 'weight', label: 'Connection Weight' },
    yAxis: { label: 'Confidence' },
    series: [{ key: 'confidence', label: 'Confidence' }],
    data,
    zAxis: { key: 'degree', label: 'Avg Degree', range: [30, 300] },
    colorAxis: { key: 'health', label: 'Avg Health %', gradient: ['#EF4444', '#34D399'] },
  };
}

/** heatmap: Community members × quality dimensions */
function buildCommunityHeatmap(comm: TwinCommunity, types: TwinType[]): ChartSpecData | null {
  const members = comm.memberNames
    .map(n => types.find(t => t.name === n))
    .filter(Boolean) as TwinType[];
  if (members.length < 2) return null;

  const dimensions = ['Records (norm)', 'Connectivity'];
  const data: Array<Record<string, unknown>> = [];

  for (const t of members) {
    const maxRecords = Math.max(...members.map(m => m.totalObjects), 1);
    data.push(
      { member: t.name, dimension: 'Records (norm)', value: Math.round((t.totalObjects / maxRecords) * 100) },
      { member: t.name, dimension: 'Connectivity', value: Math.min(100, t.degree * 25) },
    );
  }

  return {
    type: 'heatmap',
    title: 'Community Quality Matrix',
    subtitle: `${members.length} members across ${dimensions.length} dimensions`,
    xAxis: { key: 'dimension', label: 'Quality Dimension' },
    yAxis: { label: 'Member' },
    series: [{ key: 'value', label: 'Score (0-100)' }],
    data,
    heatmap: {
      xCategories: dimensions,
      yCategories: members.map(t => t.name),
      valueKey: 'value',
      colorRange: ['#1e293b', '#8B5CF6'],
    },
  };
}

// ════════════════════════════════════════════════════════════════
// MAP BUILDERS — v3.0: Neo4j :Object nodes → MapSpec
// ════════════════════════════════════════════════════════════════

/** v3.0: Ecosystem point map — all locatable objects, colored by type */
function buildEcosystemPointMap(locatable: TwinLocatableObject[], types: TwinType[]): MapSpecData | null {
  if (locatable.length < 2) return null;
  const typeColorMap = new Map<string, string>();
  const typeNames = [...new Set(locatable.map(o => o.objectTypeName))];
  typeNames.forEach((name, i) => typeColorMap.set(name, GEO_TYPE_COLORS[i % GEO_TYPE_COLORS.length]));
  const sampled = locatable.length > MAX_MAP_POINTS ? sampleObjects(locatable, MAX_MAP_POINTS) : locatable;
  const points = sampled.map(o => {
    const props = safeParse(o.propertiesJson, {});
    return { id: o.id, name: o.name, lat: o.lat, lng: o.lng, category: o.objectTypeName, color: typeColorMap.get(o.objectTypeName), properties: extractDisplayProps(props) };
  });
  const legendItems = typeNames.map(name => ({ label: name, color: typeColorMap.get(name) || '#4B83F0', count: locatable.filter(o => o.objectTypeName === name).length }));
  return { type: 'point_map', title: 'Entity Locations', subtitle: `${locatable.length} locatable entities across ${typeNames.length} types`, points, config: { showLegend: true, globe: typeNames.length > 1 }, legend: { title: 'Entity Types', items: legendItems } };
}

/** v3.1: Enhanced entity point map — auto-detects numeric fields for bubble size
 *  and continuous color gradient (like Databricks bubble maps), plus category coloring.
 *  Produces Databricks-style maps: size = one metric, color = another or category. */
function buildEntityPointMap(t: TwinType, objects: TwinLocatableObject[], segments?: TwinSegment[]): MapSpecData | null {
  if (objects.length < 2) return null;
  const sampled = objects.length > MAX_MAP_POINTS ? sampleObjects(objects, MAX_MAP_POINTS) : objects;

  // ── Auto-detect fields from propertiesJson ──
  const sampleProps = sampled.slice(0, 30).map(o => safeParse(o.propertiesJson, {}));

  // Detect numeric fields (candidates for size/color gradient)
  const numericKeys = ['price', 'amount', 'revenue', 'total', 'count', 'score', 'value', 'size', 'quantity', 'cost', 'balance', 'weight', 'rating', 'salary', 'budget', 'sales', 'income', 'population', 'area', 'volume'];
  let sizeField: string | null = null;
  let valueField: string | null = null;
  const detectedNumericFields: string[] = [];

  for (const props of sampleProps) {
    for (const [key, val] of Object.entries(props)) {
      if (typeof val === 'number' && val > 0 && !key.toLowerCase().includes('latitude') && !key.toLowerCase().includes('longitude') && !key.toLowerCase().includes('id')) {
        if (!detectedNumericFields.includes(key)) detectedNumericFields.push(key);
      }
    }
  }

  // Prioritize well-known numeric field names, then use first detected
  for (const candidate of numericKeys) {
    const match = detectedNumericFields.find(k => k.toLowerCase().includes(candidate));
    if (match && !sizeField) { sizeField = match; continue; }
    if (match && !valueField) { valueField = match; break; }
  }
  if (!sizeField && detectedNumericFields.length > 0) sizeField = detectedNumericFields[0];
  if (!valueField && detectedNumericFields.length > 1) valueField = detectedNumericFields[1];

  // Detect category field (string with 2-20 unique values)
  let colorCategory: string | null = null;
  const categoryKeys = ['category', 'type', 'status', 'segment', 'class', 'group', 'region', 'country', 'state', 'sector', 'industry', 'tier', 'plan', 'stage'];
  const firstProps = sampleProps[0] || {};
  for (const key of categoryKeys) {
    const actualKey = Object.keys(firstProps).find(k => k.toLowerCase() === key || k.toLowerCase().includes(key));
    if (actualKey && typeof firstProps[actualKey] === 'string') {
      const vals = new Set(sampleProps.map(p => p[actualKey]).filter(Boolean));
      if (vals.size >= 2 && vals.size <= 20) { colorCategory = actualKey; break; }
    }
  }

  // ── Build points with size, value, category ──
  const points = sampled.map(o => {
    const props = safeParse(o.propertiesJson, {});
    const point: any = {
      id: o.id, name: o.name, lat: o.lat, lng: o.lng,
      properties: extractDisplayProps(props),
    };
    if (sizeField && typeof props[sizeField] === 'number') {
      point.value = props[sizeField];
    }
    if (colorCategory) {
      point.category = String(props[colorCategory] || '');
    }
    return point;
  });

  // ── Build legend and config ──
  let legend: MapSpecData['legend'] = undefined;
  const config: MapSpecData['config'] = { showLegend: true };

  if (sizeField) {
    const vals = points.map((p: any) => p.value).filter((v: any) => typeof v === 'number' && v > 0);
    if (vals.length > 0) {
      config.sizeField = sizeField;
      config.sizeRange = [5, 32];
    }
  }

  if (colorCategory) {
    // Category coloring (discrete)
    const cats = new Map<string, number>();
    for (const p of points) { if (p.category) cats.set(p.category, (cats.get(p.category) || 0) + 1); }
    const items = [...cats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([label, count], i) => ({
      label, count, color: GEO_TYPE_COLORS[i % GEO_TYPE_COLORS.length],
    }));
    legend = { title: colorCategory.replace(/_/g, ' '), items };
    const colorMap = new Map(items.map(it => [it.label, it.color]));
    for (const p of points) { if (p.category && colorMap.has(p.category)) p.color = colorMap.get(p.category); }
  } else if (valueField && !sizeField) {
    // Continuous color gradient (no category available)
    config.colorField = valueField;
    config.colorRange = ['#3B82F6', '#EF4444'];
    const vals = points.map((p: any) => {
      const props = safeParse(sampled.find(o => o.id === p.id)?.propertiesJson, {});
      const v = typeof props[valueField!] === 'number' ? props[valueField!] : 0;
      p.value = v;
      return v;
    }).filter(v => v > 0);
    if (vals.length > 0) {
      legend = { title: valueField.replace(/_/g, ' '), gradient: { label: valueField.replace(/_/g, ' '), min: Math.min(...vals), max: Math.max(...vals), colorRange: ['#3B82F6', '#EF4444'] } };
    }
  }

  // ── Build subtitle ──
  const subtitleParts = [`${objects.length} ${t.pluralName || t.name}`];
  if (sizeField) subtitleParts.push(`size = ${sizeField.replace(/_/g, ' ')}`);
  if (colorCategory) subtitleParts.push(`color = ${colorCategory.replace(/_/g, ' ')}`);
  else if (valueField && !sizeField) subtitleParts.push(`color = ${valueField.replace(/_/g, ' ')}`);

  return {
    type: 'point_map',
    title: `${t.name} — Geographic Distribution`,
    subtitle: subtitleParts.join(' · '),
    points,
    config,
    legend,
  };
}

/** v3.0: Geo density heatmap */
function buildGeoHeatmap(objects: TwinLocatableObject[], title: string, subtitle: string): MapSpecData | null {
  if (objects.length < 5) return null;
  const points = objects.slice(0, MAX_MAP_POINTS).map(o => ({ id: o.id, name: o.name, lat: o.lat, lng: o.lng, value: 1 }));
  return { type: 'geo_heatmap', title, subtitle, points, config: { heatmapRadius: Math.max(15, Math.min(40, 300 / Math.sqrt(objects.length))) }, legend: { title: 'Concentration' } };
}

/** v3.1: Enhanced choropleth — aggregates a numeric field per region (sum/avg),
 *  falls back to count if no numeric field found. Like Databricks choropleth. */
function buildChoroplethByRegion(objects: TwinLocatableObject[], regionField: string, title: string, subtitle: string): MapSpecData | null {
  // Detect best numeric field to aggregate
  const sampleProps = objects.slice(0, 30).map(o => safeParse(o.propertiesJson, {}));
  let aggregateField: string | null = null;
  const numericCandidates = ['revenue', 'amount', 'total', 'price', 'sales', 'value', 'count', 'score', 'population', 'balance', 'income', 'budget', 'cost'];
  for (const candidate of numericCandidates) {
    const match = Object.keys(sampleProps[0] || {}).find(k => k.toLowerCase().includes(candidate));
    if (match && sampleProps.filter(p => typeof p[match] === 'number').length >= sampleProps.length * 0.3) {
      aggregateField = match;
      break;
    }
  }

  // Aggregate by region
  const regionData = new Map<string, { sum: number; count: number }>();
  for (const o of objects) {
    const props = safeParse(o.propertiesJson, {});
    const region = props[regionField];
    if (!region || typeof region !== 'string') continue;
    if (!regionData.has(region)) regionData.set(region, { sum: 0, count: 0 });
    const entry = regionData.get(region)!;
    entry.count++;
    if (aggregateField && typeof props[aggregateField] === 'number') {
      entry.sum += props[aggregateField];
    }
  }

  if (regionData.size < 2) return null;

  const useSum = aggregateField && [...regionData.values()].some(v => v.sum > 0);
  const valueLabel = useSum ? `Total ${aggregateField!.replace(/_/g, ' ')}` : 'Objects';
  const regions = [...regionData.entries()]
    .map(([name, data]) => ({ name, value: useSum ? Math.round(data.sum) : data.count }))
    .sort((a, b) => b.value - a.value);

  return {
    type: 'choropleth',
    title: useSum ? `${title} — ${valueLabel}` : title,
    subtitle: `${regions.length} regions · ${useSum ? 'aggregated by ' + aggregateField!.replace(/_/g, ' ') : subtitle}`,
    choropleth: { level: 'country', valueLabel, regions, colorRange: ['#1e293b', '#4B83F0'] },
    config: { showLegend: true },
  };
}

/** v3.0: Community geo map — members' objects colored by type */
function buildCommunityGeoMap(comm: TwinCommunity, locatable: TwinLocatableObject[]): MapSpecData | null {
  const memberObjs = locatable.filter(o => comm.memberNames.includes(o.objectTypeName));
  if (memberObjs.length < 3) return null;
  const typeColorMap = new Map<string, string>();
  comm.memberNames.forEach((name, i) => typeColorMap.set(name, GEO_TYPE_COLORS[i % GEO_TYPE_COLORS.length]));
  const sampled = memberObjs.length > MAX_MAP_POINTS ? sampleObjects(memberObjs, MAX_MAP_POINTS) : memberObjs;
  const points = sampled.map(o => ({ id: o.id, name: o.name, lat: o.lat, lng: o.lng, category: o.objectTypeName, color: typeColorMap.get(o.objectTypeName), properties: extractDisplayProps(safeParse(o.propertiesJson, {})) }));
  return { type: 'point_map', title: 'Community Geographic Spread', subtitle: `${memberObjs.length} locatable objects across ${comm.memberNames.length} types`, points, config: { showLegend: true }, legend: { title: 'Community Members', items: comm.memberNames.map((name, i) => ({ label: name, color: GEO_TYPE_COLORS[i % GEO_TYPE_COLORS.length], count: memberObjs.filter(o => o.objectTypeName === name).length })).filter(it => it.count > 0) } };
}

/** v3.1: Relationship geo map — plots objects from two connected types on the same map
 *  showing geographic overlap/separation between related entity types.
 *  Useful for visualizing patterns like "customers near warehouses" or "deals by office". */
function buildRelationshipGeoMap(
  conn: TwinConnection, locatable: TwinLocatableObject[], types: TwinType[],
): MapSpecData | null {
  const fromObjs = locatable.filter(o => o.objectTypeName === conn.fromName);
  const toObjs = locatable.filter(o => o.objectTypeName === conn.toName);
  if (fromObjs.length < 2 && toObjs.length < 2) return null;
  if (fromObjs.length + toObjs.length < 4) return null;

  const allObjs = [...fromObjs, ...toObjs];
  const sampled = allObjs.length > MAX_MAP_POINTS ? sampleObjects(allObjs, MAX_MAP_POINTS) : allObjs;

  const fromColor = GEO_TYPE_COLORS[0];
  const toColor = GEO_TYPE_COLORS[1];

  const points = sampled.map(o => ({
    id: o.id, name: o.name, lat: o.lat, lng: o.lng,
    category: o.objectTypeName,
    color: o.objectTypeName === conn.fromName ? fromColor : toColor,
    properties: extractDisplayProps(safeParse(o.propertiesJson, {})),
  }));

  return {
    type: 'point_map',
    title: `${conn.fromName} ↔ ${conn.toName} — Geographic Overlap`,
    subtitle: `${fromObjs.length} ${conn.fromName} + ${toObjs.length} ${conn.toName} · ${conn.relType.replace(/_/g, ' ')}`,
    points,
    config: { showLegend: true },
    legend: {
      title: 'Entity Types',
      items: [
        { label: conn.fromName, color: fromColor, count: fromObjs.length },
        { label: conn.toName, color: toColor, count: toObjs.length },
      ].filter(it => it.count > 0),
    },
  };
}

/** v3.0: Helper — sample objects evenly */
function sampleObjects(objects: TwinLocatableObject[], target: number): TwinLocatableObject[] {
  if (objects.length <= target) return objects;
  const first = objects.slice(0, Math.floor(target * 0.3));
  const last = objects.slice(-Math.floor(target * 0.1));
  const middleTarget = target - first.length - last.length;
  const middle: TwinLocatableObject[] = [];
  const step = Math.max(1, Math.floor((objects.length - first.length - last.length) / middleTarget));
  for (let i = first.length; i < objects.length - last.length && middle.length < middleTarget; i += step) middle.push(objects[i]);
  return [...first, ...middle, ...last];
}

/** v3.0: Helper — extract clean display properties */
function extractDisplayProps(props: Record<string, any>): Record<string, unknown> {
  const skip = new Set(['geo_latitude', 'geo_longitude', '_geo', '_display', 'id', 'object_type_id', 'user_id', 'created_at', 'updated_at', 'extraction_id', 'primary_key']);
  const result: Record<string, unknown> = {};
  let count = 0;
  for (const [k, v] of Object.entries(props)) { if (skip.has(k.toLowerCase()) || v == null || v === '' || typeof v === 'object') continue; result[k] = v; count++; if (count >= 6) break; }
  return result;
}

/** v3.0: Helper — detect region field for choropleth */
function detectRegionField(objects: TwinLocatableObject[]): string | null {
  const candidates = ['country', 'state', 'region', 'province', 'territory', 'nation', 'pais', 'estado', 'continent'];
  const sample = objects.slice(0, 50);
  for (const field of candidates) {
    let hits = 0;
    for (const o of sample) { const props = safeParse(o.propertiesJson, {}); const key = Object.keys(props).find(k => k.toLowerCase() === field); if (key && props[key] && typeof props[key] === 'string') hits++; }
    if (hits >= sample.length * 0.3) { const props = safeParse(sample[0].propertiesJson, {}); return Object.keys(props).find(k => k.toLowerCase() === field) || field; }
  }
  return null;
}

/** Helper to create a ContentSection of type 'chart' */
function chartSection(id: string, title: string, spec: ChartSpecData): ContentSection {
  return { id, title, type: 'chart', body: '', chartSpec: spec };
}

/** v3.0: Helper to create a ContentSection of type 'map' */
function mapSection(id: string, title: string, spec: MapSpecData): ContentSection {
  return { id, title, type: 'map', body: '', mapSpec: spec };
}

// ════════════════════════════════════════════════════════════════
// MAIN ENTRY
// ════════════════════════════════════════════════════════════════

export async function scaffoldTwinKnowledge(
  userId: string,
  projectId: string,
  extractionChanged: boolean = true,
): Promise<TwinScaffoldResult> {
  const t0 = Date.now();

  const intel = await buildTwinIntelligence(userId);

  if (intel.types.length === 0) {
    logger.info({ userId }, '📁 [TwinScaffold] No types in graph — skipping');
    return emptyResult(t0);
  }

  let patterns: any[] = [];
  try {
    const { detectGlobalPatterns } = await import('@/lib/neo4j/twin-pattern-detector');
    const detectorInput = {
      computedAt: new Date().toISOString(),
      computeMs: 0,
      twin: { status: 'alive', lastTwinAt: null, synthesis: intel.vitals.synthesis, synthesisAt: null },
      scope: {
        types: intel.types.map(t => ({
          ...t,
          role: 'focus' as const,
          synthesis: '',
          schemaDigest: digestSchema(t.schemaAnalysis),
          populationDigest: digestPopulation(t.populationAnalysis),
          relationshipDigest: null,
        })),
        relationships: intel.connections.map(c => ({
          sourceId: c.fromId, sourceName: c.fromName,
          targetId: c.toId, targetName: c.toName,
          type: c.relType, weight: c.weight, properties: {},
        })),
        properties: [],
        segments: intel.segments.map(seg => ({
          name: seg.name, parentTypeName: seg.parentTypeName,
          memberCount: seg.estimatedCount, percentage: seg.percentage, criteria: '',
        })),
        anomalies: intel.anomalies.map(a => ({
          parentTypeName: a.parentTypeName, anomalyType: a.anomalyType,
          severity: a.severity, description: a.description,
          metric: '', expected: '', actual: '',
        })),
        linkPatterns: [],
        totals: {
          types: intel.types.length,
          objects: intel.types.reduce((s, t) => s + t.totalObjects, 0),
          connections: intel.connections.length,
          properties: 0,
          segments: intel.segments.length,
          anomalies: intel.anomalies.length,
        },
      },
      vitals: {
        health: intel.vitals.avgHealth,
        risk: intel.vitals.avgRisk,
        typeCount: intel.vitals.typeCount,
        totalObjects: intel.vitals.totalObjects,
        totalLinks: intel.vitals.totalLinks,
        segmentCount: intel.vitals.segmentCount,
        anomalyCount: intel.vitals.anomalyCount,
        communityCount: intel.vitals.communityCount,
        graphDensity: intel.vitals.graphDensity,
        criticalTypes: intel.vitals.criticalTypes,
        warningTypes: intel.vitals.warningTypes,
      },
      communities: intel.communities.map(c => ({
        label: c.label, memberCount: c.memberCount,
        memberNames: c.memberNames, avgHealth: c.avgHealth,
        totalObjects: c.totalObjects,
      })),
      criticalPath: intel.criticalPath,
      narrative: { identity: '', state: '', topology: '', intelligence: '', risks: '' },
    };
    patterns = detectGlobalPatterns(detectorInput as any).patterns;
  } catch (err) {
    logger.warn({ userId, err }, '📁 [TwinScaffold] Pattern detection failed — continuing without');
  }

  const plan = planGlobalStructure(intel, patterns);

  enrichWithContent(plan, intel);

  for (const folder of plan) {
    const siblingNames = folder.children.map(c => c.name);
    for (const child of folder.children) {
      child.metadata.siblings = siblingNames.filter(n => n !== child.name);
    }
  }

  const result = await reconcileAndPersist(userId, projectId, plan, intel.vitals);

  // Log content sections per snippet for debugging
  for (const folder of plan) {
    for (const snippet of folder.children) {
      const sectionCount = snippet.metadata.content?.length ?? 0;
      if (sectionCount > 0) {
        logger.info({ folder: folder.name, snippet: snippet.name, sections: sectionCount }, '📁 [TwinScaffold] Snippet content');
      }
    }
  }

  const plannedSnippets = plan.reduce((s, f) => s + f.children.length, 0);
  logger.info({
    userId,
    plannedFolders: plan.length,
    plannedSnippets,
    foldersCreated: result.foldersCreated,
    foldersUpdated: result.foldersUpdated,
    snippetsCreated: result.snippetsCreated,
    snippetsUpdated: result.snippetsUpdated,
    stale: result.itemsMarkedStale,
    locatableObjects: intel.locatableObjects.length,
    durationMs: Date.now() - t0,
  }, '📁 [TwinScaffold] Knowledge structure synced');

  return { ...result, durationMs: Date.now() - t0 };
}

// ════════════════════════════════════════════════════════════════
// STEP 1: BUILD TWIN INTELLIGENCE
// ════════════════════════════════════════════════════════════════

async function buildTwinIntelligence(userId: string): Promise<TwinIntelligence> {
  const vitalsRaw = await neo4jQuery<any>(
    `MATCH (u:User {id: $userId})
     RETURN u.vitalTypeCount AS typeCount, u.vitalTotalObjects AS totalObjects,
            u.vitalTotalLinks AS totalLinks, u.vitalSegmentCount AS segmentCount,
            u.vitalAnomalyCount AS anomalyCount, u.vitalCommunityCount AS communityCount,
            u.vitalAvgHealth AS avgHealth, u.vitalAvgRisk AS avgRisk,
            u.vitalGraphDensity AS graphDensity, u.vitalCriticalTypes AS criticalTypes,
            u.vitalWarningTypes AS warningTypes, u.twinSynthesis AS synthesis`,
    { userId }, 'READ',
  );
  const v = vitalsRaw[0] || {};

  const typesRaw = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     RETURN ot.id AS id, ot.name AS name, ot.description AS description,
            ot.pluralName AS pluralName, ot.synthesis AS synthesis,
            ot.sourceService AS sourceService,
            COALESCE(ot.totalObjects, 0) AS totalObjects,
            COALESCE(ot.healthScore, 0) AS healthScore,
            COALESCE(ot.riskScore, 0) AS riskScore,
            COALESCE(ot.riskCategory, 'healthy') AS riskCategory,
            COALESCE(ot.hubScore, 0) AS hubScore,
            COALESCE(ot.pageRank, 0) AS pageRank,
            COALESCE(ot.bridgeScore, 0) AS bridgeScore,
            COALESCE(ot.influenceScore, 0) AS influenceScore,
            COALESCE(ot.flowRole, 'isolated') AS flowRole,
            COALESCE(ot.flowDepth, 0) AS flowDepth,
            COALESCE(ot.communityId, '') AS communityId,
            COALESCE(ot.communityLabel, 0) AS communityLabel,
            COALESCE(ot.cascadeImpact, 0) AS cascadeImpact,
            COALESCE(ot.contagionRisk, 0) AS contagionRisk,
            COALESCE(ot.degree, 0) AS degree,
            ot.schemaAnalysis AS schemaAnalysis, ot.populationAnalysis AS populationAnalysis,
            ot.crossTypeContext AS crossTypeContext, ot.dataLineage AS dataLineage,
            ot.relationshipTopology AS relationshipTopology
     ORDER BY ot.influenceScore DESC`,
    { userId }, 'READ',
  );

  const segmentsRaw = await neo4jQuery<any>(
    `MATCH (seg:Segment {userId: $userId})
     MATCH (ot:ObjectType {id: seg.parentTypeId, userId: $userId})
     RETURN seg.id AS id, seg.name AS name, seg.parentTypeId AS parentTypeId,
            ot.name AS parentTypeName, COALESCE(seg.estimatedCount, 0) AS estimatedCount,
            COALESCE(seg.percentage, 0) AS percentage, seg.description AS segDescription
     ORDER BY seg.estimatedCount DESC`,
    { userId }, 'READ',
  );

  const anomaliesRaw = await neo4jQuery<any>(
    `MATCH (a:Anomaly {userId: $userId})
     MATCH (ot:ObjectType {id: a.parentTypeId, userId: $userId})
     RETURN a.id AS id, a.anomalyType AS anomalyType, a.severity AS severity,
            a.description AS description, a.parentTypeId AS parentTypeId,
            ot.name AS parentTypeName, COALESCE(a.weight, 0) AS weight
     ORDER BY a.weight DESC`,
    { userId }, 'READ',
  );

  const connectionsRaw = await neo4jQuery<any>(
    `MATCH (a:ObjectType {userId: $userId})-[r]->(b:ObjectType {userId: $userId})
     WHERE type(r) IN ['INFERRED_FK', 'DEPENDS_ON', 'GRAVITATIONAL_PULL',
                        'TEMPORAL_COHORT', 'SHARED_KEY', 'STRUCTURALLY_SIMILAR']
     RETURN a.id AS fromId, a.name AS fromName, b.id AS toId, b.name AS toName,
            type(r) AS relType, COALESCE(r.weight, 0.5) AS weight,
            COALESCE(r.confidence, 0.5) AS confidence, COALESCE(r.meaning, '') AS meaning,
            COALESCE(r.fkProperty, '') AS fkProperty
     ORDER BY r.weight DESC`,
    { userId }, 'READ',
  );

  const communitiesRaw = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WITH ot.communityLabel AS label, collect(ot.name) AS names, collect(ot.id) AS ids,
          count(ot) AS cnt, avg(ot.healthScore) AS avgHealth,
          sum(COALESCE(ot.totalObjects, 0)) AS totalObjects
     WHERE label IS NOT NULL
     RETURN label, cnt AS memberCount, names AS memberNames, ids AS memberIds, avgHealth, totalObjects
     ORDER BY cnt DESC`,
    { userId }, 'READ',
  );

  const critPathRaw = await neo4jQuery<any>(
    `MATCH (a:ObjectType {userId: $userId})-[:CRITICAL_PATH]->(b:ObjectType {userId: $userId})
     RETURN a.name AS from, b.name AS to ORDER BY a.flowDepth ASC`,
    { userId }, 'READ',
  );

  // ── v3.0: Load locatable objects from Neo4j spatial index ──
  // Strategy: primary query uses spatial `o.location`, fallback parses propertiesJson
  let locatableRaw: any[] = [];
  try {
    locatableRaw = await neo4jQuery<any>(
      `MATCH (o:Object {userId: $userId})
       WHERE o.location IS NOT NULL
       MATCH (ot:ObjectType {id: o.objectTypeId, userId: $userId})
       RETURN o.id AS id, o.name AS name,
              o.objectTypeId AS objectTypeId, ot.name AS objectTypeName,
              o.location.latitude AS lat, o.location.longitude AS lng,
              o.propertiesJson AS propertiesJson
       ORDER BY ot.name, o.name
       LIMIT 5000`,
      { userId }, 'READ',
    );
  } catch (err) {
    logger.warn({ userId, err }, '📁 [TwinScaffold] Spatial index query failed — trying propertiesJson fallback');
  }

  // v3.0 fix: Fallback — if spatial index returned 0, search propertiesJson for geo fields
  if (locatableRaw.length === 0) {
    try {
      locatableRaw = await neo4jQuery<any>(
        `MATCH (o:Object {userId: $userId})
         WHERE o.propertiesJson CONTAINS 'geo_latitude'
            OR o.propertiesJson CONTAINS '"latitude"'
            OR o.propertiesJson CONTAINS '"lat"'
         MATCH (ot:ObjectType {id: o.objectTypeId, userId: $userId})
         RETURN o.id AS id, o.name AS name,
                o.objectTypeId AS objectTypeId, ot.name AS objectTypeName,
                0.0 AS lat, 0.0 AS lng,
                o.propertiesJson AS propertiesJson
         ORDER BY ot.name, o.name
         LIMIT 5000`,
        { userId }, 'READ',
      );
      if (locatableRaw.length > 0) {
        logger.info({ userId, count: locatableRaw.length }, '🌍 [TwinScaffold] Locatable objects found via propertiesJson fallback');
      }
    } catch (err) {
      logger.warn({ userId, err }, '📁 [TwinScaffold] propertiesJson fallback query also failed — continuing without geo');
    }
  }
  logger.info({ userId, locatable: locatableRaw.length }, '🌍 [TwinScaffold] Locatable objects loaded');

  // ── v4.0: Real property definitions from neo4j-sync prop_ fields ──
  const propertiesRaw = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WITH ot, [k IN keys(ot) WHERE k STARTS WITH 'prop_'] AS propKeys
     UNWIND propKeys AS pk
     RETURN ot.id AS objectTypeId, ot.name AS objectTypeName,
            substring(pk, 5) AS column, ot[pk] AS definition
     ORDER BY ot.name, pk`,
    { userId }, 'READ',
  );

  // ── v4.0: Real user-defined link types (RELATES_TO edges) ──
  const linkTypesRaw = await neo4jQuery<any>(
    `MATCH (src:ObjectType {userId: $userId})-[r:RELATES_TO]->(tgt:ObjectType {userId: $userId})
     RETURN r.id AS id, r.name AS name, r.displayName AS displayName,
            r.description AS description,
            src.id AS sourceTypeId, src.name AS sourceTypeName,
            tgt.id AS targetTypeId, tgt.name AS targetTypeName,
            r.cardinality AS cardinality, r.foreignKeyColumn AS foreignKeyColumn
     ORDER BY src.name, tgt.name`,
    { userId }, 'READ',
  );

  logger.info({ userId, properties: propertiesRaw.length, linkTypes: linkTypesRaw.length }, '📁 [TwinScaffold] v4.0 real data loaded');

  // ── v4.0: Instance link stats — aggregated LINKED_TO counts ──
  const instanceLinkStatsRaw = await neo4jQuery<any>(
    `MATCH (a:Object {userId: $userId})-[r:LINKED_TO]->(b:Object {userId: $userId})
     MATCH (sta:ObjectType {id: a.objectTypeId, userId: $userId})
     MATCH (stb:ObjectType {id: b.objectTypeId, userId: $userId})
     RETURN r.displayName AS linkTypeName,
            sta.name AS sourceTypeName, stb.name AS targetTypeName,
            count(r) AS linkCount
     ORDER BY linkCount DESC
     LIMIT 50`,
    { userId }, 'READ',
  );

  return {
    vitals: {
      typeCount: num(v.typeCount), totalObjects: num(v.totalObjects),
      totalLinks: num(v.totalLinks), segmentCount: num(v.segmentCount),
      anomalyCount: num(v.anomalyCount), communityCount: num(v.communityCount),
      avgHealth: num(v.avgHealth), avgRisk: num(v.avgRisk),
      graphDensity: num(v.graphDensity), criticalTypes: num(v.criticalTypes),
      warningTypes: num(v.warningTypes), synthesis: v.synthesis || null,
    },
    types: typesRaw.map((t: any) => ({
      id: t.id, name: t.name, description: t.description || '', pluralName: t.pluralName || '',
      synthesis: t.synthesis || '', sourceService: t.sourceService || '',
      totalObjects: num(t.totalObjects), healthScore: num(t.healthScore),
      riskScore: num(t.riskScore), riskCategory: t.riskCategory || 'healthy',
      hubScore: num(t.hubScore), pageRank: num(t.pageRank),
      bridgeScore: num(t.bridgeScore), influenceScore: num(t.influenceScore),
      flowRole: t.flowRole || 'isolated', flowDepth: num(t.flowDepth),
      communityId: t.communityId, communityLabel: num(t.communityLabel),
      cascadeImpact: num(t.cascadeImpact), contagionRisk: num(t.contagionRisk),
      degree: num(t.degree), schemaAnalysis: t.schemaAnalysis || null,
      populationAnalysis: t.populationAnalysis || null, crossTypeContext: t.crossTypeContext || null,
      dataLineage: t.dataLineage || null, relationshipTopology: t.relationshipTopology || null,
    })),
    segments: segmentsRaw.map((s: any) => ({
      id: s.id, name: s.name, parentTypeId: s.parentTypeId, parentTypeName: s.parentTypeName,
      estimatedCount: num(s.estimatedCount), percentage: num(s.percentage), description: s.segDescription || '',
    })),
    anomalies: anomaliesRaw.map((a: any) => ({
      id: a.id, anomalyType: a.anomalyType || 'unknown', severity: a.severity || 'low',
      description: a.description || '', parentTypeId: a.parentTypeId,
      parentTypeName: a.parentTypeName, weight: num(a.weight),
    })),
    connections: connectionsRaw.map((c: any) => ({
      fromId: c.fromId, fromName: c.fromName, toId: c.toId, toName: c.toName,
      relType: c.relType, weight: num(c.weight), confidence: num(c.confidence),
      meaning: c.meaning || '', fkProperty: c.fkProperty || '',
    })),
    communities: communitiesRaw.map((c: any) => ({
      label: num(c.label), memberCount: num(c.memberCount),
      memberNames: c.memberNames || [], memberIds: c.memberIds || [],
      avgHealth: num(c.avgHealth), totalObjects: num(c.totalObjects),
    })),
    criticalPath: critPathRaw.map((p: any) => ({ from: p.from, to: p.to })),
    locatableObjects: locatableRaw.map((o: any) => {
      let lat = num(o.lat);
      let lng = num(o.lng);

      // v3.0 fix: If lat/lng are 0 (fallback query or missing spatial), parse from propertiesJson
      if (lat === 0 && lng === 0 && o.propertiesJson) {
        const props = safeParse(o.propertiesJson, null);
        if (props) {
          lat = num(props.geo_latitude ?? props.latitude ?? props.lat ?? 0);
          lng = num(props.geo_longitude ?? props.longitude ?? props.lng ?? props.lon ?? 0);
        }
      }

      return {
        id: o.id, name: o.name || '',
        objectTypeId: o.objectTypeId, objectTypeName: o.objectTypeName || '',
        lat, lng,
        propertiesJson: o.propertiesJson || null,
      };
    // v3.0 fix: Validate non-zero AND within valid geographic range
    }).filter(o => o.lat !== 0 && o.lng !== 0 && o.lat >= -90 && o.lat <= 90 && o.lng >= -180 && o.lng <= 180),
    properties: propertiesRaw.map((p: any) => {
      const def = (p.definition || '') as string;
      const match = def.match(/^([^(]+?)(?:\s*\((.+)\))?$/);
      return {
        id: `${p.objectTypeId}::${p.column}`,
        objectTypeId: p.objectTypeId,
        objectTypeName: p.objectTypeName || '',
        column: p.column || '',
        displayName: p.column || '',
        dataType: match ? match[1].trim() : def,
        role: match && match[2] ? match[2].trim() : '',
      };
    }),
    linkTypes: linkTypesRaw.map((l: any) => ({
      id: l.id || '', name: l.name || '', displayName: l.displayName || l.name || '',
      description: l.description || '',
      sourceTypeId: l.sourceTypeId, sourceTypeName: l.sourceTypeName || '',
      targetTypeId: l.targetTypeId, targetTypeName: l.targetTypeName || '',
      cardinality: l.cardinality || 'many_to_many',
      foreignKeyColumn: l.foreignKeyColumn || '',
    })),
    instanceLinkStats: instanceLinkStatsRaw.map((s: any) => ({
      linkTypeName: s.linkTypeName || 'related_to',
      sourceTypeName: s.sourceTypeName || '',
      targetTypeName: s.targetTypeName || '',
      linkCount: num(s.linkCount),
    })),
  };
}

// ════════════════════════════════════════════════════════════════
// STEP 3: PLAN GLOBAL STRUCTURE — deterministic, zero LLM
// ════════════════════════════════════════════════════════════════

function planGlobalStructure(
  intel: TwinIntelligence,
  patterns: any[],
): PlannedFolder[] {
  const folders: PlannedFolder[] = [];
  const { vitals, types, segments, anomalies, connections, communities, criticalPath } = intel;
  const allNames = types.map(t => t.name);

  // ═══════ 1. OVERVIEW ═══════

  const overviewSnippets: PlannedSnippet[] = [];

  overviewSnippets.push({
    name: 'Twin Overview', icon: ICON.overview, color: SC.focus,
    graphNodeId: null, graphLabel: null,
    metadata: {
      description: `Comprehensive overview of the data ecosystem — ${vitals.typeCount} entity types, ${vitals.totalObjects.toLocaleString()} records, architecture, data flow, and subsystem reference`,
      category: 'overview', focusEntities: allNames, relatedEntities: [],
      reason: 'Root-level architectural understanding of the entire digital twin',
      suggestedPrompt: 'Give me a complete overview of my data ecosystem. What is the architecture, how do the entities relate, and what should I focus on?',
      sourcePatterns: [], autoPopulate: true,
      tags: ['overview', 'twin', 'architecture', 'ecosystem'], origin: 'twin_scaffold',
      objectCount: vitals.totalObjects, healthScore: vitals.avgHealth, riskScore: vitals.avgRisk,
    },
  });

  if (vitals.synthesis) {
    overviewSnippets.push({
      name: 'AI Narrative', icon: ICON.report, color: SC.neutral,
      graphNodeId: null, graphLabel: null,
      metadata: {
        description: 'AI-synthesized briefing on current data state',
        category: 'overview', focusEntities: allNames, relatedEntities: [],
        reason: 'Twin narrative available from synthesis engine',
        suggestedPrompt: 'What are the most important things I should know about my data ecosystem right now?',
        sourcePatterns: [], autoPopulate: false,
        tags: ['narrative', 'briefing', 'synthesis'], origin: 'twin_scaffold',
      },
    });
  }

  overviewSnippets.push({
    name: 'Health Map', icon: ICON.health, color: healthColor(vitals.avgHealth),
    graphNodeId: null, graphLabel: null,
    metadata: {
      description: `${vitals.typeCount} types assessed, avg ${pct(vitals.avgHealth)} health`,
      category: 'monitoring', focusEntities: allNames, relatedEntities: [],
      reason: `Average health ${pct(vitals.avgHealth)}`,
      suggestedPrompt: 'Show me the health of every entity type. Which ones need attention?',
      sourcePatterns: [], autoPopulate: true,
      tags: ['health', 'map', 'all-types'], origin: 'twin_scaffold',
      healthScore: vitals.avgHealth,
    },
  });

  if (vitals.criticalTypes > 0 || vitals.warningTypes > 0) {
    overviewSnippets.push({
      name: 'Risk Assessment', icon: ICON.alert, color: vitals.criticalTypes > 0 ? SC.risk : SC.warning,
      graphNodeId: null, graphLabel: null,
      metadata: {
        description: `${vitals.criticalTypes} critical, ${vitals.warningTypes} warning types`,
        category: 'investigation', focusEntities: types.filter(t => t.riskCategory !== 'healthy').map(t => t.name),
        relatedEntities: allNames,
        reason: `${vitals.criticalTypes + vitals.warningTypes} types at risk`,
        suggestedPrompt: 'Which entity types are at risk? What are the root causes and how do they cascade?',
        sourcePatterns: [], autoPopulate: false,
        tags: ['risk', 'critical', 'assessment'], origin: 'twin_scaffold',
        riskScore: vitals.avgRisk,
      },
    });
  }

  folders.push({
    name: 'Overview', icon: null, color: FOLDER_COLOR,
    purpose: 'Global awareness and strategic view of the digital twin',
    graphNodeId: null, graphLabel: null, children: overviewSnippets,
  });

  // ═══════ 2. ENTITY PROFILES ═══════

  for (const t of types) {
    const typeAnomalies = anomalies.filter(a => a.parentTypeName === t.name);
    const typeSegments = segments.filter(seg => seg.parentTypeName === t.name);
    const typeConnections = connections.filter(c => c.fromName === t.name || c.toName === t.name);
    const relatedNames = new Set<string>();
    for (const c of typeConnections) {
      if (c.fromName !== t.name) relatedNames.add(c.fromName);
      if (c.toName !== t.name) relatedNames.add(c.toName);
    }

    const children: PlannedSnippet[] = [];

    children.push({
      name: `${t.name} Profile`, icon: ICON.entity, color: healthColor(t.healthScore),
      graphNodeId: t.id, graphLabel: 'ObjectType',
      metadata: {
        description: `${t.totalObjects.toLocaleString()} records, ${pct(t.healthScore)} health, hub=${t.hubScore.toFixed(2)}`,
        category: 'entity_profile', focusEntities: [t.name], relatedEntities: [...relatedNames],
        reason: `Entity with ${t.totalObjects.toLocaleString()} objects and influence score ${t.influenceScore.toFixed(0)}`,
        suggestedPrompt: `Tell me everything about ${t.name}. Health, anomalies, relationships, role in the ecosystem?`,
        sourcePatterns: [], autoPopulate: true,
        tags: ['entity', 'profile', t.name.toLowerCase()], origin: 'twin_scaffold',
        hubScore: t.hubScore, pageRank: t.pageRank, healthScore: t.healthScore,
        riskScore: t.riskScore, riskCategory: t.riskCategory, flowRole: t.flowRole,
        flowDepth: t.flowDepth, cascadeImpact: t.cascadeImpact, contagionRisk: t.contagionRisk,
        bridgeScore: t.bridgeScore, objectCount: t.totalObjects,
        anomalyCount: typeAnomalies.length, segmentCount: typeSegments.length,
      },
    });

    const schemaDig = digestSchema(t.schemaAnalysis);
    if (schemaDig && schemaDig.columnCount > 0) {
      children.push({
        name: `${t.name} Schema`, icon: ICON.schema, color: SC.focus,
        graphNodeId: t.id, graphLabel: 'ObjectType',
        metadata: {
          description: `${schemaDig.columnCount} columns${schemaDig.primaryKey ? `, PK: ${schemaDig.primaryKey}` : ''}, ${pct(schemaDig.completeness)} complete`,
          category: 'schema', focusEntities: [t.name], relatedEntities: [...relatedNames],
          reason: `Schema with ${schemaDig.columnCount} columns`,
          suggestedPrompt: `Analyze the schema of ${t.name}. Key columns, data types, completeness, foreign keys?`,
          sourcePatterns: [], autoPopulate: false,
          tags: ['schema', 'columns', t.name.toLowerCase()], origin: 'twin_scaffold',
          schemaDigest: schemaDig,
        },
      });
    }

    if (typeSegments.length >= 2) {
      const segNames = typeSegments.slice(0, 4).map(seg => seg.name).join(', ');
      children.push({
        name: `${t.name} Population`, icon: ICON.population, color: SC.community,
        graphNodeId: t.id, graphLabel: 'ObjectType',
        metadata: {
          description: `${typeSegments.length} segments: ${segNames}`,
          category: 'population', focusEntities: [t.name], relatedEntities: [...relatedNames],
          reason: `${typeSegments.length} population segments`,
          suggestedPrompt: `Break down ${t.name} by segments. Distribution, growth, imbalances?`,
          sourcePatterns: [], autoPopulate: false,
          tags: ['population', 'segments', t.name.toLowerCase()], origin: 'twin_scaffold',
          segmentCount: typeSegments.length, populationDigest: digestPopulation(t.populationAnalysis),
        },
      });
    }

    const critAnomalies = typeAnomalies.filter(a => a.severity === 'critical' || a.severity === 'high');
    if (critAnomalies.length > 0) {
      children.push({
        name: `${t.name} Quality Issues`, icon: ICON.alert, color: SC.risk,
        graphNodeId: t.id, graphLabel: 'ObjectType',
        metadata: {
          description: `${critAnomalies.length} critical/high anomalies`,
          category: 'investigation', focusEntities: [t.name], relatedEntities: [...relatedNames],
          reason: `${critAnomalies.length} high-severity anomalies need attention`,
          suggestedPrompt: `Diagnose the critical issues in ${t.name}. Root causes, impact, and recommended fixes?`,
          sourcePatterns: [], autoPopulate: false,
          tags: ['quality', 'anomalies', 'urgent', t.name.toLowerCase()], origin: 'twin_scaffold',
          anomalyCount: critAnomalies.length,
        },
      });
    }

    if (typeConnections.length > 0) {
      children.push({
        name: `${t.name} Relationships`, icon: ICON.relationship, color: SC.relationship,
        graphNodeId: t.id, graphLabel: 'ObjectType',
        metadata: {
          description: `${typeConnections.length} connections to ${relatedNames.size} types`,
          category: 'relationship', focusEntities: [t.name], relatedEntities: [...relatedNames],
          reason: `${typeConnections.length} inferred relationships`,
          suggestedPrompt: `Analyze all relationships of ${t.name}. Data flow, integrity, dependencies?`,
          sourcePatterns: [], autoPopulate: false,
          tags: ['relationships', 'connections', t.name.toLowerCase()], origin: 'twin_scaffold',
        },
      });
    }

    folders.push({
      name: t.name, icon: null, color: FOLDER_COLOR,
      purpose: `Deep analysis of ${t.name} (${t.totalObjects.toLocaleString()} records)`,
      graphNodeId: t.id, graphLabel: 'ObjectType', children,
    });
  }

  // ═══════ 3. COMMUNITIES ═══════

  const multiMemberComms = communities.filter(c => c.memberCount > 1);
  for (const comm of multiMemberComms) {
    const commName = comm.memberNames.slice(0, 3).join(', ');
    const commChildren: PlannedSnippet[] = [];

    commChildren.push({
      name: 'Community Overview', icon: ICON.community, color: SC.community,
      graphNodeId: null, graphLabel: null,
      metadata: {
        description: `${comm.memberCount} types: ${comm.memberNames.join(', ')} — avg health ${pct(comm.avgHealth)}`,
        category: 'community', focusEntities: comm.memberNames,
        relatedEntities: allNames.filter(n => !comm.memberNames.includes(n)),
        reason: `Community with ${comm.memberCount} members and ${comm.totalObjects.toLocaleString()} total objects`,
        suggestedPrompt: 'Analyze this community cluster. Why are these types grouped? Cohesion, inter-dependencies, shared health patterns?',
        sourcePatterns: [], autoPopulate: false,
        tags: ['community', 'cluster'], origin: 'twin_scaffold',
        communityId: comm.label, communityMembers: comm.memberNames,
        healthScore: comm.avgHealth, objectCount: comm.totalObjects,
      },
    });

    for (const memberName of comm.memberNames) {
      const memberType = types.find(t => t.name === memberName);
      if (!memberType) continue;
      const role = memberType.hubScore > 0.7 ? 'Hub' : memberType.bridgeScore > 0.3 ? 'Bridge' : 'Member';
      commChildren.push({
        name: `${memberName} (${role})`,
        icon: role === 'Hub' ? 'bolt' : role === 'Bridge' ? ICON.relationship : ICON.entity,
        color: role === 'Hub' ? SC.action : role === 'Bridge' ? SC.relationship : SC.neutral,
        graphNodeId: memberType.id, graphLabel: 'ObjectType',
        metadata: {
          description: `${role} — ${memberType.totalObjects.toLocaleString()} records, ${pct(memberType.healthScore)} health`,
          category: 'community', focusEntities: [memberName],
          relatedEntities: comm.memberNames.filter(n => n !== memberName),
          reason: `${role} in community ${comm.label}`,
          suggestedPrompt: `What is ${memberName}'s role in this community? How does it connect to other members?`,
          sourcePatterns: [], autoPopulate: false,
          tags: ['community', role.toLowerCase(), memberName.toLowerCase()], origin: 'twin_scaffold',
          communityId: comm.label, hubScore: memberType.hubScore,
          bridgeScore: memberType.bridgeScore, healthScore: memberType.healthScore,
        },
      });
    }

    folders.push({
      name: `Community: ${commName}${comm.memberCount > 3 ? ` +${comm.memberCount - 3}` : ''}`,
      icon: null, color: FOLDER_COLOR,
      purpose: `Community cluster with ${comm.memberCount} types`,
      graphNodeId: null, graphLabel: null, children: commChildren,
    });
  }

  // ═══════ 4. DATA FLOW ═══════

  const sources = types.filter(t => t.flowRole === 'source');
  const transforms = types.filter(t => t.flowRole === 'transform');
  const sinks = types.filter(t => t.flowRole === 'sink');
  const hasFlow = sources.length > 0 || sinks.length > 0;

  if (hasFlow) {
    const flowChildren: PlannedSnippet[] = [];

    flowChildren.push({
      name: 'Flow Overview', icon: ICON.flow, color: SC.flow,
      graphNodeId: null, graphLabel: null,
      metadata: {
        description: `${sources.length} source${sources.length !== 1 ? 's' : ''} → ${transforms.length} transform${transforms.length !== 1 ? 's' : ''} → ${sinks.length} sink${sinks.length !== 1 ? 's' : ''}`,
        category: 'flow', focusEntities: [...sources, ...transforms, ...sinks].map(t => t.name),
        relatedEntities: allNames, reason: 'Data flow topology detected',
        suggestedPrompt: 'Map the data flow. Where does data originate, how is it transformed, and where does it land?',
        sourcePatterns: [], autoPopulate: true,
        tags: ['flow', 'sources', 'sinks'], origin: 'twin_scaffold',
      },
    });

    if (criticalPath.length > 0) {
      const pathStr = criticalPath.map(p => p.from).concat(criticalPath[criticalPath.length - 1]?.to || '').filter(Boolean).join(' → ');
      flowChildren.push({
        name: 'Critical Path', icon: ICON.action, color: SC.risk,
        graphNodeId: null, graphLabel: null,
        metadata: {
          description: pathStr, category: 'flow',
          focusEntities: criticalPath.flatMap(p => [p.from, p.to]), relatedEntities: allNames,
          reason: `Critical path: ${pathStr}`,
          suggestedPrompt: 'Analyze the critical data path. What happens if any node in this chain degrades?',
          sourcePatterns: [], autoPopulate: false,
          tags: ['critical-path', 'cascade'], origin: 'twin_scaffold',
        },
      });
    }

    for (const src of sources.slice(0, 4)) {
      flowChildren.push({
        name: `Source: ${src.name}`, icon: ICON.entity, color: SC.flow,
        graphNodeId: src.id, graphLabel: 'ObjectType',
        metadata: {
          description: `Data origin — ${src.totalObjects.toLocaleString()} records, chain length ${src.flowDepth}`,
          category: 'flow', focusEntities: [src.name], relatedEntities: allNames,
          reason: `Data source with flow depth ${src.flowDepth}`,
          suggestedPrompt: `How does data flow from ${src.name}? What depends on it downstream?`,
          sourcePatterns: [], autoPopulate: false,
          tags: ['source', 'flow', src.name.toLowerCase()], origin: 'twin_scaffold',
          flowRole: 'source', flowDepth: src.flowDepth,
        },
      });
    }

    for (const sink of sinks.slice(0, 4)) {
      flowChildren.push({
        name: `Sink: ${sink.name}`, icon: ICON.entity, color: SC.neutral,
        graphNodeId: sink.id, graphLabel: 'ObjectType',
        metadata: {
          description: `Data destination — ${sink.totalObjects.toLocaleString()} records`,
          category: 'flow', focusEntities: [sink.name], relatedEntities: allNames,
          reason: 'Data sink at end of flow',
          suggestedPrompt: `What feeds into ${sink.name}? Is the data arriving complete and healthy?`,
          sourcePatterns: [], autoPopulate: false,
          tags: ['sink', 'flow', sink.name.toLowerCase()], origin: 'twin_scaffold',
          flowRole: 'sink',
        },
      });
    }

    folders.push({
      name: 'Data Flow', icon: null, color: FOLDER_COLOR,
      purpose: 'Data flow analysis: sources, transforms, sinks, critical path',
      graphNodeId: null, graphLabel: null, children: flowChildren,
    });
  }

  // ═══════ 5. CONNECTIONS ═══════

  if (connections.length > 0) {
    const seen = new Set<string>();
    const connChildren: PlannedSnippet[] = [];

    for (const conn of connections.slice(0, 12)) {
      const key = [conn.fromName, conn.toName].sort().join('↔');
      if (seen.has(key)) continue;
      seen.add(key);
      const desc = conn.fkProperty ? `${conn.relType}: ${conn.fkProperty}` : `${conn.relType}${conn.meaning ? ` — ${conn.meaning}` : ''}`;
      connChildren.push({
        name: `${conn.fromName} ↔ ${conn.toName}`, icon: ICON.relationship, color: SC.relationship,
        graphNodeId: null, graphLabel: null,
        metadata: {
          description: desc, category: 'relationship',
          focusEntities: [conn.fromName, conn.toName],
          relatedEntities: allNames.filter(n => n !== conn.fromName && n !== conn.toName),
          reason: `${conn.relType} relationship (weight: ${conn.weight.toFixed(2)})`,
          suggestedPrompt: `Analyze the relationship between ${conn.fromName} and ${conn.toName}. Data integrity, coverage, dependency direction?`,
          sourcePatterns: [], autoPopulate: false,
          tags: ['relationship', conn.relType.toLowerCase()], origin: 'twin_scaffold',
        },
      });
    }

    if (connChildren.length > 0) {
      folders.push({
        name: 'Connections', icon: null, color: FOLDER_COLOR,
        purpose: `${connChildren.length} cross-type relationships`,
        graphNodeId: null, graphLabel: null, children: connChildren,
      });
    }
  }

  // ═══════ 6. INVESTIGATIONS ═══════

  const actionable = patterns.filter(p => (p.severity === 'critical' || p.severity === 'warning') && p.confidence > 0.6);

  if (actionable.length > 0) {
    const invChildren: PlannedSnippet[] = [];
    const groups = groupPatternsByEntity(actionable);

    for (const [, entityPatterns] of groups.entries()) {
      if (invChildren.length >= 8) break;
      const top = entityPatterns[0];
      const isCrit = entityPatterns.some(p => p.severity === 'critical');

      invChildren.push({
        name: top.title.length > 45 ? top.title.slice(0, 42) + '…' : top.title,
        icon: ICON.investigation, color: isCrit ? SC.risk : SC.warning,
        graphNodeId: null, graphLabel: null,
        metadata: {
          description: `${entityPatterns.length} pattern(s) — ${top.severity}`,
          category: 'investigation',
          focusEntities: entityPatterns.flatMap((p: any) =>
            (p.affectedEntities || []).filter((e: any) => e.type === 'ObjectType').map((e: any) => e.name)
          ),
          relatedEntities: allNames, reason: top.description,
          suggestedPrompt: `Investigate: ${top.title}. Root cause, impact, and recommended fix?`,
          sourcePatterns: entityPatterns.map((p: any) => p.patternId),
          autoPopulate: false, tags: ['investigation', 'pattern', top.severity],
          origin: 'twin_scaffold',
        },
      });
    }

    if (invChildren.length > 0) {
      folders.push({
        name: 'Investigations', icon: null, color: FOLDER_COLOR,
        purpose: `${invChildren.length} detected patterns needing investigation`,
        graphNodeId: null, graphLabel: null, children: invChildren,
      });
    }
  }

  // ═══════ 7. MONITORING ═══════

  if (vitals.avgHealth < 0.7 || vitals.anomalyCount > 5 || vitals.criticalTypes > 0) {
    const monChildren: PlannedSnippet[] = [];

    monChildren.push({
      name: 'Health Dashboard', icon: ICON.monitoring,
      color: vitals.avgHealth < 0.5 ? SC.risk : SC.health,
      graphNodeId: null, graphLabel: null,
      metadata: {
        description: `Health: ${pct(vitals.avgHealth)}, Risk: ${pct(vitals.avgRisk)}, ${vitals.anomalyCount} anomalies`,
        category: 'monitoring', focusEntities: allNames, relatedEntities: [],
        reason: `Overall health at ${pct(vitals.avgHealth)}`,
        suggestedPrompt: 'Run a full health check across all entity types. What changed, trends, what needs attention?',
        sourcePatterns: [], autoPopulate: true,
        tags: ['monitoring', 'health', 'dashboard'], origin: 'twin_scaffold',
        healthScore: vitals.avgHealth, riskScore: vitals.avgRisk, anomalyCount: vitals.anomalyCount,
      },
    });

    for (const t of types.filter(t => t.healthScore < 0.6)) {
      monChildren.push({
        name: `Monitor: ${t.name}`, icon: ICON.monitoring, color: SC.risk,
        graphNodeId: t.id, graphLabel: 'ObjectType',
        metadata: {
          description: `Health: ${pct(t.healthScore)}, ${anomalies.filter(a => a.parentTypeName === t.name).length} anomalies`,
          category: 'monitoring', focusEntities: [t.name],
          relatedEntities: allNames.filter(n => n !== t.name),
          reason: `${t.name} health below 60%`,
          suggestedPrompt: `What's the latest on ${t.name}? Has health improved? What's still broken?`,
          sourcePatterns: [], autoPopulate: false,
          tags: ['monitoring', 'entity', t.name.toLowerCase()], origin: 'twin_scaffold',
          healthScore: t.healthScore, objectCount: t.totalObjects,
        },
      });
    }

    folders.push({
      name: 'Monitoring', icon: null, color: FOLDER_COLOR,
      purpose: 'Health tracking, anomaly monitoring, drift detection',
      graphNodeId: null, graphLabel: null, children: monChildren,
    });
  }

  return folders;
}

// ════════════════════════════════════════════════════════════════
// CONTENT ENRICHMENT — Raw graph → DeepWiki-style prose + charts
// ════════════════════════════════════════════════════════════════

function humanizeProse(text: string): string {
  if (!text) return text;
  let out = text;
  out = out.replace(/\bI am a digital twin representing\b/gi, 'This twin represents');
  out = out.replace(/\bI am a digital twin\b/gi, 'This twin is');
  out = out.replace(/\bI represent\b/gi, 'This twin represents');
  out = out.replace(/\bI encompass\b/gi, 'The ecosystem encompasses');
  out = out.replace(/\bI contain\b/gi, 'The ecosystem contains');
  out = out.replace(/\bI have\b/gi, 'The ecosystem has');
  out = out.replace(/\bI exist\b/gi, 'The data exists');
  out = out.replace(/\bI track\b/gi, 'The twin tracks');
  out = out.replace(/\bI monitor\b/gi, 'The twin monitors');
  out = out.replace(/\bI serve\b/gi, 'The data serves');
  out = out.replace(/\bMy singular\b/gi, 'The');
  out = out.replace(/\bMy (\w+) type\b/gi, 'The $1 type');
  out = out.replace(/\bMy types\b/gi, 'The entity types');
  out = out.replace(/\bMy health\b/gi, 'Overall health');
  out = out.replace(/\bMy data\b/gi, 'The data');
  out = out.replace(/\bMy ecosystem\b/gi, 'The ecosystem');
  out = out.replace(/\bMy \b/gi, 'The ');
  out = out.replace(/\s*(?:with\s+)?hubScore\s*[\d.]+/gi, '');
  out = out.replace(/\s*(?:and\s+)?pageRank\s*[\d.]+/gi, '');
  out = out.replace(/\s*bridgeScore\s*[\d.]+/gi, '');
  out = out.replace(/\s*influenceScore\s*[\d.]+/gi, '');
  out = out.replace(/\s*structuralHoleScore\s*[\d.]+/gi, '');
  out = out.replace(/\s*contagionRisk\s*[\d.]+/gi, '');
  out = out.replace(/\s*healthScore\s*[\d.]+/gi, '');
  out = out.replace(/commands absolute dominance/gi, 'is the primary type');
  out = out.replace(/not through network influence but by default,?\s*/gi, '');
  out = out.replace(/being the only actor in this disconnected ecosystem\.?\s*/gi, '');
  out = out.replace(/in perfect isolation with zero connectivity/gi, 'currently without cross-type connections');
  out = out.replace(/existing in perfect isolation/gi, 'currently standalone');
  out = out.replace(/a data archipelago of disconnected \w+/gi, 'a collection of standalone records');
  out = out.replace(/This isn't a living.*?silos,?\s*/gi, '');
  out = out.replace(/incapable of supporting.*?reasoning\.?\s*/gi, '');
  out = out.replace(/trapped in disconnected silos/gi, 'stored independently');
  out = out.replace(/lurk within/gi, 'exist within');
  out = out.replace(/paint a concerning picture:?\s*/gi, 'indicate: ');
  out = out.replace(/a? ?density of\s*[\d.]+/gi, '');
  out = out.replace(/The complete absence of links.*?\./gi, 'No cross-type connections have been established yet.');
  out = out.replace(/complete isolation means no data enters from external sources,?\s*/gi, '');
  out = out.replace(/no transformations occur between entities,? ?and no downstream systems receive enriched.*?intelligence\.?\s*/gi, '');
  out = out.replace(/ {2,}/g, ' ');
  out = out.replace(/,\s*,/g, ',');
  out = out.replace(/\.\s*\./g, '.');
  out = out.replace(/\s+\./g, '.');
  out = out.replace(/\s+,/g, ',');
  out = out.replace(/— —/g, '—');
  out = out.replace(/\s*—\s*—\s*/g, ' — ');
  return out.trim();
}

// ── Diagram generators (unchanged from v1.0) ──

function generateEcosystemDiagram(intel: TwinIntelligence): string {
  const { types, connections, communities, segments, anomalies } = intel;
  if (types.length === 0) return '';
  const safe = (n: string) => n.replace(/[^a-zA-Z0-9_]/g, '_');
  const safeLabel = (n: string) => n.replace(/["[\]{}()<>#&|]/g, '').replace(/\\/g, '').trim();
  const lines: string[] = ['graph TB'];
  lines.push('  classDef core fill:#3b82f6,stroke:#2563eb,color:#fff,stroke-width:2px');
  lines.push('  classDef healthy fill:#059669,stroke:#047857,color:#fff');
  lines.push('  classDef moderate fill:#d97706,stroke:#b45309,color:#fff');
  lines.push('  classDef degraded fill:#dc2626,stroke:#b91c1c,color:#fff');
  lines.push('  classDef potential fill:#6366f1,stroke:#4f46e5,color:#fff,stroke-dasharray:5 5');
  lines.push('  classDef segment fill:rgba(15,23,42,0.13),stroke:#475569,color:#cbd5e1');
  lines.push('  classDef anomalyStyle fill:rgba(239,68,68,0.13),stroke:#ef4444,color:#ef4444');

  const potentialTypes = new Set<string>();
  const potentialRels: Array<{ from: string; to: string; label: string; strength: string }> = [];
  for (const t of types) {
    const ctx = safeParse(t.crossTypeContext, null);
    if (ctx?.relatedTypes) {
      for (const r of ctx.relatedTypes) {
        if (!types.some(tt => tt.name === r.name)) {
          potentialTypes.add(r.name);
          potentialRels.push({ from: t.name, to: r.name, label: safeLabel(r.relationship || 'related'), strength: r.strength });
        }
      }
    }
  }

  const hasCommunities = communities.length > 1;
  if (hasCommunities) {
    for (const comm of communities) {
      const commLabel = safeLabel(comm.memberNames.join(' + '));
      lines.push(`  subgraph Community_${comm.label}["${commLabel}"]`);
      lines.push('    direction LR');
      for (const name of comm.memberNames) {
        const t = types.find(tt => tt.name === name);
        if (!t) continue;
        const cls = t.healthScore >= 0.7 ? 'healthy' : t.healthScore >= 0.4 ? 'moderate' : 'degraded';
        lines.push(`    ${safe(t.name)}["${safeLabel(t.name)} - ${t.totalObjects.toLocaleString()} records"]:::${cls}`);
      }
      lines.push('  end');
    }
  } else {
    lines.push('  subgraph Current["Current Ecosystem"]');
    lines.push('    direction LR');
    for (const t of types) {
      const cls = t.healthScore >= 0.7 ? 'healthy' : t.healthScore >= 0.4 ? 'moderate' : 'degraded';
      const role = t.hubScore > 0.7 ? ' Hub' : t.bridgeScore > 0.3 ? ' Bridge' : '';
      lines.push(`    ${safe(t.name)}["${safeLabel(t.name)}${role} - ${t.totalObjects.toLocaleString()} records"]:::${cls}`);
      const typeSegs = segments.filter(seg => seg.parentTypeName === t.name).slice(0, 4);
      for (const seg of typeSegs) {
        const segId = `seg_${safe(t.name)}_${safe(seg.name)}`;
        lines.push(`    ${segId}["${safeLabel(seg.name)} - ${seg.estimatedCount}"]:::segment`);
        lines.push(`    ${safe(t.name)} --- ${segId}`);
      }
    }
    lines.push('  end');
  }

  if (potentialTypes.size > 0) {
    lines.push('  subgraph Potential["Potential Connections"]');
    lines.push('    direction LR');
    for (const name of potentialTypes) lines.push(`    ${safe(name)}["${safeLabel(name)} - not yet connected"]:::potential`);
    lines.push('  end');
  }

  const seen = new Set<string>();
  for (const c of connections) {
    const key = `${safe(c.fromName)}-${safe(c.toName)}`;
    if (seen.has(key)) continue; seen.add(key);
    lines.push(`  ${safe(c.fromName)} -->|${safeLabel(c.relType.replace(/_/g, ' '))}| ${safe(c.toName)}`);
  }
  for (const r of potentialRels) {
    const key = `${safe(r.from)}-${safe(r.to)}`;
    if (seen.has(key)) continue; seen.add(key);
    const arrow = r.strength === 'strong' ? '==>' : r.strength === 'moderate' ? '-->' : '-.->';
    lines.push(`  ${safe(r.from)} ${arrow}|${safeLabel(r.label)}| ${safe(r.to)}`);
  }

  const critAnomalies = anomalies.filter(a => a.severity === 'critical' || a.severity === 'high');
  if (critAnomalies.length > 0) {
    const anomByType = new Map<string, number>();
    for (const a of critAnomalies) anomByType.set(a.parentTypeName, (anomByType.get(a.parentTypeName) || 0) + 1);
    for (const [typeName, count] of anomByType) {
      const anomId = `anom_${safe(typeName)}`;
      lines.push(`  ${anomId}["${count} issue${count > 1 ? 's' : ''}"]:::anomalyStyle`);
      lines.push(`  ${safe(typeName)} -.- ${anomId}`);
    }
  }
  return lines.join('\n');
}

function generateFlowDiagram(intel: TwinIntelligence): string {
  const { types, criticalPath } = intel;
  const safe = (n: string) => n.replace(/[^a-zA-Z0-9_]/g, '_');
  const safeLabel = (n: string) => n.replace(/["[\]{}()<>#&|]/g, '').replace(/\\/g, '').trim();
  const lines: string[] = ['graph TB'];
  lines.push('  classDef source fill:#0ea5e9,stroke:#0284c7,color:#fff');
  lines.push('  classDef transform fill:#8b5cf6,stroke:#7c3aed,color:#fff');
  lines.push('  classDef sink fill:#f97316,stroke:#ea580c,color:#fff');
  lines.push('  classDef hub fill:#3b82f6,stroke:#2563eb,color:#fff,stroke-width:3px');
  lines.push('  classDef neutral fill:#64748b,stroke:#475569,color:#fff');

  const sources = types.filter(t => t.flowRole === 'source');
  const transforms = types.filter(t => t.flowRole === 'transform');
  const sinks = types.filter(t => t.flowRole === 'sink');
  const hubs = types.filter(t => t.hubScore > 0.7 && t.flowRole === 'isolated');
  const rest = types.filter(t => !sources.includes(t) && !transforms.includes(t) && !sinks.includes(t) && !hubs.includes(t));

  if (sources.length > 0) { lines.push('  subgraph Sources["Data Sources"]'); for (const t of sources) lines.push(`    ${safe(t.name)}(["${safeLabel(t.name)} - ${t.totalObjects.toLocaleString()}"]):::source`); lines.push('  end'); }
  if (transforms.length > 0) { lines.push('  subgraph Processing["Processing"]'); for (const t of transforms) lines.push(`    ${safe(t.name)}["${safeLabel(t.name)} - ${t.totalObjects.toLocaleString()}"]:::transform`); lines.push('  end'); }
  if (hubs.length > 0) { lines.push('  subgraph Core["Core Entities"]'); for (const t of hubs) lines.push(`    ${safe(t.name)}(("${safeLabel(t.name)} - ${t.totalObjects.toLocaleString()}")):::hub`); lines.push('  end'); }
  if (sinks.length > 0) { lines.push('  subgraph Outputs["Data Outputs"]'); for (const t of sinks) lines.push(`    ${safe(t.name)}(["${safeLabel(t.name)} - ${t.totalObjects.toLocaleString()}"]):::sink`); lines.push('  end'); }
  if (rest.length > 0) { lines.push('  subgraph Entities["Entities"]'); for (const t of rest) lines.push(`    ${safe(t.name)}["${safeLabel(t.name)} - ${t.totalObjects.toLocaleString()}"]:::neutral`); lines.push('  end'); }

  for (const p of criticalPath) lines.push(`  ${safe(p.from)} ==>|critical| ${safe(p.to)}`);
  if (criticalPath.length === 0) {
    for (const s of sources) { for (const tr of transforms.length > 0 ? transforms : hubs.length > 0 ? hubs : rest) lines.push(`  ${safe(s.name)} --> ${safe(tr.name)}`); }
    for (const tr of transforms) { for (const sk of sinks.length > 0 ? sinks : rest.slice(0, 2)) lines.push(`  ${safe(tr.name)} --> ${safe(sk.name)}`); }
  }
  return lines.length > 6 ? lines.join('\n') : '';
}

function generatePopulationPie(t: TwinType, _intel: TwinIntelligence): string {
  const pop = safeParse(t.populationAnalysis, null);
  if (!pop?.segments?.length) return '';
  const safeLabel = (n: string) => n.replace(/["[\]{}()<>#&|]/g, '').replace(/\\/g, '').trim();
  const lines: string[] = ['pie showData', `  title ${safeLabel(t.name)} Segments`];
  for (const seg of pop.segments) { if (seg.estimatedCount > 0) lines.push(`  "${safeLabel(seg.name)}" : ${seg.estimatedCount}`); }
  return lines.length > 2 ? lines.join('\n') : '';
}

function generateRelationshipDiagram(t: TwinType): string {
  const ctx = safeParse(t.crossTypeContext, null);
  const topo = safeParse(t.relationshipTopology, null);
  if (!ctx?.relatedTypes?.length && !topo?.linkTypes?.length) return '';
  const safe = (n: string) => n.replace(/[^a-zA-Z0-9_]/g, '_');
  const safeLabel = (n: string) => n.replace(/["[\]{}()<>#&|]/g, '').replace(/\\/g, '').trim();
  const lines: string[] = ['graph LR'];
  lines.push('  classDef center fill:#3b82f6,stroke:#2563eb,color:#fff,stroke-width:3px');
  lines.push('  classDef strong fill:#059669,stroke:#047857,color:#fff');
  lines.push('  classDef moderate fill:#d97706,stroke:#b45309,color:#fff');
  lines.push('  classDef weak fill:#94a3b8,stroke:#64748b,color:#fff');
  lines.push('  classDef missing fill:rgba(239,68,68,0.19),stroke:#ef4444,color:#ef4444,stroke-dasharray:5 5');
  lines.push(`  ${safe(t.name)}(("${safeLabel(t.name)} - ${t.totalObjects.toLocaleString()} records")):::center`);
  const added = new Set<string>();
  if (ctx?.relatedTypes) {
    for (const r of ctx.relatedTypes) {
      const target = safe(r.name); if (added.has(target)) continue; added.add(target);
      const cls = r.strength === 'strong' ? 'strong' : r.strength === 'moderate' ? 'moderate' : 'weak';
      const arrow = r.strength === 'strong' ? '==>' : r.strength === 'moderate' ? '-->' : '-.->';
      lines.push(`  ${target}["${safeLabel(r.name)}"]:::${cls}`);
      lines.push(`  ${safe(t.name)} ${arrow}|${safeLabel(r.relationship || r.name)}| ${target}`);
    }
  }
  if (topo?.linkTypes) {
    for (const l of topo.linkTypes) {
      if (!l.targetType) continue; const target = safe(l.targetType);
      if (added.has(target)) continue; added.add(target);
      lines.push(`  ${target}["${safeLabel(l.targetType)}"]:::weak`);
      lines.push(`  ${safe(t.name)} -.->|${safeLabel(l.name || 'link')}| ${target}`);
    }
  }
  if (topo?.missingRelationships?.length > 0) {
    for (let i = 0; i < Math.min(topo.missingRelationships.length, 3); i++) {
      const desc = topo.missingRelationships[i];
      const shortDesc = safeLabel(desc.length > 45 ? desc.slice(0, 42) + '...' : desc);
      lines.push(`  miss_${i}["${shortDesc}"]:::missing`);
      lines.push(`  ${safe(t.name)} -.- miss_${i}`);
    }
  }
  return lines.length > 6 ? lines.join('\n') : '';
}

// ── enrichWithContent — the DeepWiki transformation ──

function enrichWithContent(plan: PlannedFolder[], intel: TwinIntelligence): void {
  const { vitals, types, segments, anomalies, connections, communities, criticalPath, locatableObjects, properties, linkTypes, instanceLinkStats } = intel;
  const typeMap = new Map(types.map(t => [t.name, t]));
  const globalSynthesis = humanizeProse(vitals.synthesis || '');
  const typeSynthesis = new Map(types.map(t => [t.name, humanizeProse(t.synthesis || '')]));
  const jp = (raw: string | null | undefined): any => { if (!raw) return null; try { return JSON.parse(raw); } catch { return null; } };

  // v3.0: Pre-group locatable objects by type
  const locatableByType = new Map<string, TwinLocatableObject[]>();
  for (const o of locatableObjects) {
    if (!locatableByType.has(o.objectTypeName)) locatableByType.set(o.objectTypeName, []);
    locatableByType.get(o.objectTypeName)!.push(o);
  }

  // v4.0: Pre-group properties and link types by ObjectType name
  const propsByType = new Map<string, TwinProperty[]>();
  for (const p of properties) {
    if (!propsByType.has(p.objectTypeName)) propsByType.set(p.objectTypeName, []);
    propsByType.get(p.objectTypeName)!.push(p);
  }
  const linkTypesByType = new Map<string, TwinLinkType[]>();
  for (const lt of linkTypes) {
    if (!linkTypesByType.has(lt.sourceTypeName)) linkTypesByType.set(lt.sourceTypeName, []);
    linkTypesByType.get(lt.sourceTypeName)!.push(lt);
    if (lt.targetTypeName !== lt.sourceTypeName) {
      if (!linkTypesByType.has(lt.targetTypeName)) linkTypesByType.set(lt.targetTypeName, []);
      linkTypesByType.get(lt.targetTypeName)!.push(lt);
    }
  }
  const instanceStatsByType = new Map<string, TwinInstanceLinkStat[]>();
  for (const s of instanceLinkStats) {
    for (const name of [s.sourceTypeName, s.targetTypeName]) {
      if (!instanceStatsByType.has(name)) instanceStatsByType.set(name, []);
      instanceStatsByType.get(name)!.push(s);
    }
  }
  const hasLocatable = locatableObjects.length > 0;

  for (const folder of plan) {
    for (const snippet of folder.children) {
      const meta = snippet.metadata;
      const sections: ContentSection[] = [];

      logger.info({ folder: folder.name, snippet: snippet.name, category: meta.category }, '📁 [TwinScaffold] enriching snippet');

      // ══════════ OVERVIEW SNIPPETS ══════════

      if (meta.category === 'overview' && snippet.name === 'Twin Overview') {
        // ═══════════════════════════════════════════════════════════
        // DeepWiki-level Overview — architectural narrative, not an
        // inventory. Structure:
        //   1. Identity paragraph: what IS this ecosystem
        //   2. Core architecture: layers, subsystems, relationships
        //   3. Technology/data stack: sources, services, storage
        //   4. Major subsystems: each entity with role + cross-refs
        //   5. Data flow + critical path
        //   6. Ecosystem diagram (supporting visual)
        //   7. Quantitative evidence (charts)
        //   8. Geographic context (maps if available)
        // ═══════════════════════════════════════════════════════════

        // ── 1. IDENTITY: What is this ecosystem? ──
        const totalRecords = types.reduce((s, t) => s + t.totalObjects, 0);
        const sourceServices = [...new Set(types.map(t => t.sourceService).filter(Boolean))];
        const hubs = types.filter(t => t.hubScore > 0.6);
        const bridges = types.filter(t => t.bridgeScore > 0.3 && t.hubScore <= 0.6);
        const healthAvg = vitals.avgHealth;
        const healthLabel = healthAvg >= 0.8 ? 'healthy' : healthAvg >= 0.6 ? 'moderate' : healthAvg >= 0.4 ? 'degraded' : 'critical';

        let identityText = '';
        if (globalSynthesis) {
          identityText = globalSynthesis;
        } else {
          // Generate a DeepWiki-style identity paragraph from the graph structure
          identityText = `This digital twin represents a data ecosystem of ${types.length} entity type${types.length !== 1 ? 's' : ''} comprising ${totalRecords.toLocaleString()} total records`;
          if (sourceServices.length > 0) {
            identityText += `, sourced from ${sourceServices.join(', ')}`;
          }
          identityText += `. The ecosystem is currently in ${healthLabel} state (${pct(healthAvg)} average health)`;
          if (communities.length > 1) {
            identityText += `, organized into ${communities.length} communities`;
          }
          identityText += '.';

          // Add the structural insight
          if (hubs.length > 0) {
            identityText += ` ${hubs.map(h => h.name).join(' and ')} ${hubs.length === 1 ? 'serves' : 'serve'} as the central hub${hubs.length !== 1 ? 's' : ''}, connecting the majority of data flows.`;
          }
          if (criticalPath.length > 0) {
            const pathStr = criticalPath.map(p => p.from).concat(criticalPath[criticalPath.length - 1]?.to || '').filter(Boolean);
            if (pathStr.length >= 2) {
              identityText += ` The critical data path runs ${pathStr.join(' → ')}.`;
            }
          }
        }
        sections.push({ id: 'identity', title: 'Ecosystem Overview', type: 'prose', body: identityText });

        // ── 2. CORE ARCHITECTURE: Layers and roles ──
        const sources = types.filter(t => t.flowRole === 'source');
        const transforms = types.filter(t => t.flowRole === 'transform');
        const sinks = types.filter(t => t.flowRole === 'sink');
        const isolated = types.filter(t => t.flowRole === 'isolated' || !t.flowRole);

        let archText = '';
        if (sources.length > 0 || transforms.length > 0 || sinks.length > 0) {
          archText += 'The ecosystem follows a layered data architecture:\n\n';
          if (sources.length > 0) {
            archText += `**Data sources** — ${sources.map(t => `${t.name} (${t.totalObjects.toLocaleString()} records)`).join(', ')}. `;
            archText += 'These entities originate data that flows into the rest of the ecosystem.\n\n';
          }
          if (transforms.length > 0) {
            archText += `**Processing layer** — ${transforms.map(t => `${t.name} (${t.totalObjects.toLocaleString()} records)`).join(', ')}. `;
            archText += 'These entities transform, enrich, or aggregate data from upstream sources.\n\n';
          }
          if (sinks.length > 0) {
            archText += `**Consumers** — ${sinks.map(t => `${t.name} (${t.totalObjects.toLocaleString()} records)`).join(', ')}. `;
            archText += 'These entities are the final consumers of data in the ecosystem.\n\n';
          }
          if (isolated.length > 0 && (sources.length > 0 || transforms.length > 0 || sinks.length > 0)) {
            archText += `**Standalone** — ${isolated.map(t => t.name).join(', ')}. `;
            archText += 'These entities operate independently without strong data flow dependencies.';
          }
        } else {
          // No flow roles computed — describe by connectivity
          const byDegree = [...types].sort((a, b) => b.degree - a.degree);
          if (byDegree.length >= 2) {
            archText += 'The ecosystem is organized around a hub-and-spoke topology. ';
            archText += `${byDegree[0].name} (degree ${byDegree[0].degree}) is the most connected entity`;
            if (byDegree[1].degree > 0) {
              archText += `, followed by ${byDegree[1].name} (degree ${byDegree[1].degree})`;
            }
            archText += '. ';
            const leafs = byDegree.filter(t => t.degree <= 1);
            if (leafs.length > 0) {
              archText += `${leafs.map(t => t.name).join(', ')} ${leafs.length === 1 ? 'is a' : 'are'} leaf entit${leafs.length === 1 ? 'y' : 'ies'} with minimal connections.`;
            }
          }
        }
        if (archText.trim()) {
          sections.push({ id: 'architecture', title: 'Core Architecture', type: 'prose', body: archText.trim() });
        }

        // ── 3. DATA STACK: Sources, services, storage ──
        {
          const stackRows: string[][] = [];
          for (const t of types) {
            const lineage = jp(t.dataLineage);
            const service = t.sourceService || '—';
            const freshness = lineage?.freshness || lineage?.reliability?.freshness || '—';
            // v4.0: Use real property count from propsByType, fallback to schemaAnalysis
            const realProps = propsByType.get(t.name);
            const schema = jp(t.schemaAnalysis);
            const colCount = realProps?.length || schema?.columns?.length || schema?.properties?.length || '—';
            const typeLts = linkTypesByType.get(t.name);
            const linkCount = typeLts?.length || '—';
            stackRows.push([t.name, service, String(colCount), String(linkCount), String(t.totalObjects.toLocaleString()), String(freshness)]);
          }
          if (stackRows.length > 0) {
            sections.push({ id: 'data-stack', title: 'Data Stack', type: 'table', body: '', headers: ['Entity', 'Source', 'Properties', 'Links', 'Records', 'Freshness'], tableRows: stackRows });
          }
        }

        // ── 4. MAJOR SUBSYSTEMS: Each entity with role + cross-refs ──
        // This is the DeepWiki hallmark: each subsystem gets a short
        // description with a cross-reference to its full profile page.
        for (const t of types) {
          const ctx = jp(t.crossTypeContext);
          const pop = jp(t.populationAnalysis);
          const schema = jp(t.schemaAnalysis);

          // v4.0: Real data counts
          const entityProps = propsByType.get(t.name) || [];
          const entityLts = linkTypesByType.get(t.name) || [];

          let entityText = `**${t.name}**`;
          if (t.description) entityText += ` — ${t.description}`;
          entityText += ` (${t.totalObjects.toLocaleString()} records`;
          if (entityProps.length > 0) entityText += `, ${entityProps.length} properties`;
          if (entityLts.length > 0) entityText += `, ${entityLts.length} link type${entityLts.length !== 1 ? 's' : ''}`;
          if (t.sourceService) entityText += `, from ${t.sourceService}`;
          entityText += ')';

          // Role in the ecosystem
          if (ctx?.workspaceRole) entityText += `\n${ctx.workspaceRole}`;
          else if (t.hubScore > 0.6) entityText += `\nServes as a central hub connecting ${t.degree} other entities.`;
          else if (t.bridgeScore > 0.3) entityText += `\nActs as a bridge between different parts of the ecosystem.`;
          else if (t.flowRole && t.flowRole !== 'isolated') entityText += `\nFlow role: ${t.flowRole} (depth ${t.flowDepth}).`;

          // Data flow context
          if (ctx?.dataFlow) entityText += `\n${ctx.dataFlow}`;

          // Key schema insight
          if (schema?.identitySignature) entityText += `\nIdentity: ${schema.identitySignature}`;
          else if (schema?.purpose) entityText += `\n${schema.purpose}`;

          // Population highlight
          if (pop?.segments?.length > 0) {
            const topSeg = pop.segments[0];
            entityText += `\nLargest segment: ${topSeg.name}${topSeg.percentage ? ` (${topSeg.percentage}%)` : ''}`;
          }

          // Health + cross-reference
          const qual = t.healthScore >= 0.8 ? 'Healthy' : t.healthScore >= 0.6 ? 'Moderate' : t.healthScore >= 0.4 ? 'Degraded' : 'Critical';
          entityText += `\nHealth: ${qual} (${pct(t.healthScore)})`;
          entityText += `\n→ For detailed schema, segments, and metrics, see the ${t.name} Profile.`;

          sections.push({ id: `subsystem-${t.name}`, title: t.name, type: 'prose', body: entityText });
        }

        // ── 5. RELATIONSHIP TOPOLOGY ──
        if (connections.length > 0) {
          let relText = `The ecosystem has ${connections.length} discovered connection${connections.length !== 1 ? 's' : ''} between entities:\n\n`;

          // Group connections by type
          const byType = new Map<string, TwinConnection[]>();
          for (const c of connections) {
            const key = c.relType.replace(/_/g, ' ').toLowerCase();
            if (!byType.has(key)) byType.set(key, []);
            byType.get(key)!.push(c);
          }
          for (const [relType, conns] of byType) {
            relText += `**${relType}**: `;
            relText += conns.map(c => `${c.fromName} → ${c.toName}${c.meaning ? ` (${c.meaning})` : ''}`).join(', ');
            relText += '\n\n';
          }

          if (criticalPath.length > 0) {
            const pathStr = criticalPath.map(p => p.from).concat(criticalPath[criticalPath.length - 1]?.to || '').filter(Boolean);
            relText += `**Critical path**: ${pathStr.join(' → ')} — the longest dependency chain in the ecosystem.`;
          }

          sections.push({ id: 'relationships', title: 'Relationship Topology', type: 'prose', body: relText.trim() });
        }

        // ── 5b. REAL LINK TYPES (v4.0) ──
        if (linkTypes.length > 0) {
          const ltRows = linkTypes.map(lt => [lt.displayName || lt.name, lt.sourceTypeName, lt.targetTypeName, lt.cardinality.replace(/_/g, ' '), lt.foreignKeyColumn || '—']);
          sections.push({ id: 'link-types', title: 'Defined Link Types', type: 'table', body: '', headers: ['Link', 'Source', 'Target', 'Cardinality', 'FK Column'], tableRows: ltRows });
        }

        // ── 5c. INSTANCE LINK STATS (v4.0) ──
        if (instanceLinkStats.length > 0) {
          const totalLinks = instanceLinkStats.reduce((s, l) => s + l.linkCount, 0);
          const ilRows = instanceLinkStats.map(s => [s.linkTypeName, `${s.sourceTypeName} → ${s.targetTypeName}`, s.linkCount.toLocaleString()]);
          sections.push({ id: 'instance-link-overview', title: `Instance Links (${totalLinks.toLocaleString()} total)`, type: 'table', body: '', headers: ['Link Type', 'Between', 'Count'], tableRows: ilRows });
        }

        // ── 6. COMMUNITY STRUCTURE ──
        if (communities.length > 0) {
          let commText = `The ecosystem organizes into ${communities.length} communit${communities.length === 1 ? 'y' : 'ies'}:\n\n`;
          for (const c of communities) {
            commText += `**Community ${c.label}** — ${c.memberNames.join(', ')}`;
            commText += ` (${c.memberCount} types, ${c.totalObjects.toLocaleString()} records, avg health ${pct(c.avgHealth)})`;
            commText += '\n\n';
          }
          sections.push({ id: 'communities', title: 'Community Structure', type: 'prose', body: commText.trim() });
        }

        // ── 7. ECOSYSTEM DIAGRAM (supporting visual) ──
        const ecosystemDiagram = generateEcosystemDiagram(intel);
        if (ecosystemDiagram) sections.push({ id: 'diagram-ecosystem', title: 'Ecosystem Map', type: 'diagram', body: ecosystemDiagram, diagramType: 'graph' });

        // ── 8. CHARTS: Quantitative evidence ──
        const recordChart = buildRecordCountChart(types);
        if (recordChart) sections.push(chartSection('chart-records', 'Records by Entity', recordChart));


        // ── 9. MAPS: Geographic context ──
        if (hasLocatable) {
          const ecoMap = buildEcosystemPointMap(locatableObjects, types);
          if (ecoMap) sections.push(mapSection('map-ecosystem', 'Entity Locations', ecoMap));
          if (locatableObjects.length >= 20) {
            const heatmap = buildGeoHeatmap(locatableObjects, 'Geographic Density', `Concentration of ${locatableObjects.length} locatable entities`);
            if (heatmap) sections.push(mapSection('map-density', 'Geographic Density', heatmap));
          }
        }
      }

      if (meta.category === 'overview' && snippet.name === 'AI Narrative') {
        if (globalSynthesis) sections.push({ id: 'synthesis', title: 'AI Synthesis', type: 'prose', body: globalSynthesis });
        for (const t of types) {
          if (typeSynthesis.get(t.name)) sections.push({ id: `syn-${t.name}`, title: t.name, type: 'prose', body: typeSynthesis.get(t.name) || '' });
        }
      }

      // ══════════ HEALTH MAP ══════════

      if (meta.category === 'monitoring' && snippet.name === 'Health Map') {
        for (const t of types) {
          const lineage = jp(t.dataLineage);
          let text = `**${t.name}** — ${t.totalObjects.toLocaleString()} records`;
          const typeAnoms = anomalies.filter(a => a.parentTypeName === t.name);
          if (typeAnoms.length > 0) text += `\n${typeAnoms.length} issues: ${typeAnoms.map(a => a.description).filter(Boolean).join('; ')}`;
          if (lineage?.reliability?.concerns?.length > 0) text += `\nReliability concerns: ${lineage.reliability.concerns.join('; ')}`;
          sections.push({ id: `health-${t.name}`, title: t.name, type: 'prose', body: text });
        }
      }

      // Risk Assessment
      if (meta.category === 'investigation' && snippet.name === 'Risk Assessment') {
        // ── DeepWiki pattern: Describe risks first, then show charts ──

        // 1. PROSE: Risk descriptions per entity
        const atRisk = types.filter(t => t.riskCategory !== 'healthy');
        if (atRisk.length > 0) {
          for (const t of atRisk) {
            const pop = jp(t.populationAnalysis);
            let text = `**${t.name}** — ${t.riskCategory}`;
            const typeAnoms = anomalies.filter(a => a.parentTypeName === t.name);
            if (typeAnoms.length > 0) text += `\n${typeAnoms.map(a => `${a.severity}: ${a.description}`).join('\n')}`;
            if (pop?.dataQualityIssues?.length > 0) text += `\nQuality issues: ${pop.dataQualityIssues.join(', ')}`;
            if (t.contagionRisk > 0.5) text += `\nCascade risk: ${(t.contagionRisk * 100).toFixed(0)}% — problems here affect connected types`;
            sections.push({ id: `risk-${t.name}`, title: t.name, type: 'prose', body: text });
          }
        }

      }

      // ══════════ ENTITY PROFILE ══════════

      if (meta.category === 'entity_profile' && snippet.name.endsWith('Profile')) {
        const entityName = meta.focusEntities?.[0];
        const t = entityName ? typeMap.get(entityName) : null;
        if (t) {
          // ── DeepWiki pattern: All prose/narrative first, visuals support the text ──

          // 1. ABOUT: What is this entity?
          if (typeSynthesis.get(t.name)) sections.push({ id: 'about', title: 'About', type: 'prose', body: typeSynthesis.get(t.name) || '' });
          else if (t.description) sections.push({ id: 'about', title: 'About', type: 'prose', body: t.description });

          // 2. SCHEMA: Structure and properties (prose)
          const schema = jp(t.schemaAnalysis);
          if (schema) {
            let text = '';
            if (schema.purpose) text += schema.purpose + '\n\n';
            if (schema.domainInsights?.length > 0) text += schema.domainInsights.join('\n\n') + '\n\n';
            if (schema.identitySignature) text += `**Identity**: ${schema.identitySignature}\n\n`;
            if (schema.propertySemantics?.length > 0) {
              const props = schema.propertySemantics.filter((p: any) => p.meaning).map((p: any) => `**${p.column}** (${p.category}): ${p.meaning}`);
              if (props.length > 0) text += 'Properties:\n' + props.join('\n') + '\n\n';
            }
            if (schema.dataProfile) {
              const dp = schema.dataProfile; const parts: string[] = [];
              if (dp.completenessScore != null) parts.push(`Completeness: ${(dp.completenessScore * 100).toFixed(0)}%`);
              if (dp.mostPopulated) parts.push(`Most populated: ${dp.mostPopulated}`);
              if (dp.leastPopulated) parts.push(`Least populated: ${dp.leastPopulated}`);
              if (parts.length > 0) text += parts.join(' · ');
            }
            if (text.trim()) sections.push({ id: 'schema', title: 'Schema & Properties', type: 'prose', body: text.trim() });
            if (schema.propertySemantics?.length >= 3) {
              const propRows = schema.propertySemantics.filter((p: any) => p.column && p.meaning).map((p: any) => [p.column, p.category || '—', p.meaning, p.importance || '—']);
              if (propRows.length >= 3) sections.push({ id: 'schema-table', title: 'Property Reference', type: 'table', body: '', headers: ['Column', 'Category', 'Meaning', 'Importance'], tableRows: propRows });
            }
          }

          // 3. POPULATION: Who's in it? (prose first, then chart)
          const pop = jp(t.populationAnalysis);
          if (pop) {
            let text = '';
            if (pop.segments?.length > 0) {
              text += pop.segments.map((seg: any) => {
                let s = `**${seg.name}**`; if (seg.estimatedCount) s += ` — ${seg.estimatedCount} records`;
                if (seg.criteria) s += `\n${seg.criteria}`; if (seg.significance) s += `\n*${seg.significance}*`; return s;
              }).join('\n\n');
            }
            if (pop.temporalPatterns) text += `\n\n**Temporal patterns**: ${pop.temporalPatterns}`;
            if (pop.anomalies?.length > 0) text += '\n\n**Issues detected**:\n' + pop.anomalies.map((a: any) => { let s = `${a.severity}: ${a.description}`; if (a.affectedCount) s += ` (${a.affectedCount} affected)`; return s; }).join('\n');
            if (pop.dataQualityIssues?.length > 0) text += `\n\n**Quality concerns**: ${pop.dataQualityIssues.join(', ')}`;
            if (text.trim()) sections.push({ id: 'population', title: 'Population & Segments', type: 'prose', body: text.trim() });
            if (pop.segments?.length >= 2) {
              const segRows = pop.segments.map((seg: any) => [seg.name, seg.estimatedCount ? seg.estimatedCount.toLocaleString() : '—', seg.percentage != null ? `${seg.percentage}%` : '—', seg.significance || seg.criteria || '—']);
              sections.push({ id: 'segments-table', title: 'Segment Breakdown', type: 'table', body: '', headers: ['Segment', 'Records', '%', 'Description'], tableRows: segRows });
            }

            // Segment chart — supporting evidence for population prose above
            const typeSegs = segments.filter(seg => seg.parentTypeName === t.name);
            const segChart = buildSegmentBreakdownChart(t, typeSegs);
            if (segChart) sections.push(chartSection('chart-segments', 'Segment Distribution', segChart));
          }

          // 4. ECOSYSTEM CONTEXT: How it fits with other entities
          const ctx = jp(t.crossTypeContext);
          if (ctx) {
            let text = '';
            if (ctx.dataFlow) text += ctx.dataFlow + '\n\n';
            if (ctx.workspaceRole) text += `**Role**: ${ctx.workspaceRole}\n\n`;
            if (ctx.relatedTypes?.length > 0) text += '**Related entities**:\n' + ctx.relatedTypes.map((r: any) => `**${r.name}** (${r.strength}): ${r.relationship}`).join('\n') + '\n\n';
            if (ctx.crossTypeInsights?.length > 0) text += '**Insights**:\n' + ctx.crossTypeInsights.join('\n');
            if (text.trim()) sections.push({ id: 'context', title: 'Ecosystem Context', type: 'prose', body: text.trim() });
          }

          // 5. RELATIONSHIPS & TOPOLOGY
          const topo = jp(t.relationshipTopology);
          if (topo) {
            let text = '';
            if (topo.linkTypes?.length > 0) text += topo.linkTypes.map((l: any) => { let s = `**${l.name}** → ${l.targetType || 'unknown'}`; if (l.meaning) s += `: ${l.meaning}`; if (l.coverage) s += ` (coverage: ${l.coverage})`; if (l.patterns) s += `\n${l.patterns}`; return s; }).join('\n\n') + '\n\n';
            if (topo.topologyInsights?.length > 0) text += topo.topologyInsights.join('\n') + '\n\n';
            if (topo.missingRelationships?.length > 0) text += '**Missing relationships**:\n' + topo.missingRelationships.join('\n');
            if (text.trim()) sections.push({ id: 'topology', title: 'Relationships & Topology', type: 'prose', body: text.trim() });
          }

          // 6. DATA LINEAGE
          const lineage = jp(t.dataLineage);
          if (lineage) {
            let text = '';
            if (lineage.source?.description) text += lineage.source.description;
            else if (lineage.source?.service) text += `Sourced from ${lineage.source.service}`;
            if (lineage.source?.dataset) text += ` (dataset: ${lineage.source.dataset})`;
            if (lineage.freshness) { if (lineage.freshness.updatePattern) text += `\n\n**Freshness**: ${lineage.freshness.updatePattern}`; if (lineage.freshness.staleness) text += ` (staleness: ${lineage.freshness.staleness})`; }
            if (lineage.reliability) { if (lineage.reliability.score != null) text += `\n\n**Reliability**: ${(lineage.reliability.score * 100).toFixed(0)}%`; if (lineage.reliability.concerns?.length > 0) text += '\n' + lineage.reliability.concerns.join('\n'); }
            if (text.trim()) sections.push({ id: 'lineage', title: 'Data Lineage', type: 'prose', body: text.trim() });
          }

          // ── v4.0: REAL PROPERTIES from object_type_properties ──
          const typeProps = propsByType.get(t.name) || [];
          if (typeProps.length > 0) {
            const propRows = typeProps.map(p => [p.column, p.dataType, p.role || '—']);
            sections.push({ id: 'real-properties', title: 'Properties', type: 'table', body: '', headers: ['Column', 'Type', 'Role'], tableRows: propRows });
          }

          // ── v4.0: REAL LINK TYPES from link_types table ──
          const typeLts = linkTypesByType.get(t.name) || [];
          if (typeLts.length > 0) {
            const ltRows = typeLts.map(lt => {
              const dir = lt.sourceTypeName === t.name ? `→ ${lt.targetTypeName}` : `← ${lt.sourceTypeName}`;
              return [lt.displayName || lt.name, dir, lt.cardinality.replace(/_/g, ' '), lt.foreignKeyColumn || '—'];
            });
            sections.push({ id: 'real-link-types', title: 'Link Types', type: 'table', body: '', headers: ['Link', 'Direction', 'Cardinality', 'FK Column'], tableRows: ltRows });
          }

          // ── v4.0: INSTANCE LINK STATS — real LINKED_TO counts ──
          const typeIls = instanceStatsByType.get(t.name) || [];
          if (typeIls.length > 0) {
            const ilRows = typeIls.map(s => {
              const dir = s.sourceTypeName === t.name ? `→ ${s.targetTypeName}` : `← ${s.sourceTypeName}`;
              return [s.linkTypeName, dir, s.linkCount.toLocaleString()];
            });
            sections.push({ id: 'instance-links', title: 'Instance Links', type: 'table', body: '', headers: ['Link', 'Direction', 'Count'], tableRows: ilRows });
          }

          // ── VISUALS: Supporting evidence for all prose above ──

          // Quality radar — summarizes schema, population, connectivity quality
          const radarChart = buildQualityRadarChart(t);
          if (radarChart) sections.push(chartSection('chart-quality', 'Quality Profile', radarChart));

          // Relationship diagram — visual map of connections described in topology prose
          const relDiagram = generateRelationshipDiagram(t);
          if (relDiagram) sections.push({ id: 'diagram-rels', title: 'Relationship Map', type: 'diagram', body: relDiagram, diagramType: 'graph' });

          // Population pie — visual for segment distribution
          const pieDiagram = generatePopulationPie(t, intel);
          if (pieDiagram) sections.push({ id: 'diagram-pop', title: 'Population Distribution', type: 'diagram', body: pieDiagram, diagramType: 'pie' });

          // Maps — geographic complement (last, most specialized)
          const typeObjects = locatableByType.get(t.name) || [];
          if (typeObjects.length >= 2) {
            const ptMap = buildEntityPointMap(t, typeObjects, segments.filter(seg => seg.parentTypeName === t.name));
            if (ptMap) sections.push(mapSection('map-entity', 'Geographic Distribution', ptMap));
            if (typeObjects.length >= 15) {
              const hm = buildGeoHeatmap(typeObjects, `${t.name} — Density`, `Concentration of ${typeObjects.length} ${t.pluralName || t.name}`);
              if (hm) sections.push(mapSection('map-entity-density', 'Density Map', hm));
            }
            const regionField = detectRegionField(typeObjects);
            if (regionField) {
              const choro = buildChoroplethByRegion(typeObjects, regionField, `${t.name} by ${regionField.replace(/_/g, ' ')}`, `Distribution across ${regionField.replace(/_/g, ' ')}s`);
              if (choro) sections.push(mapSection('map-entity-choropleth', `Distribution by ${regionField.replace(/_/g, ' ')}`, choro));
            }
          }
        }
      }

      // ══════════ SCHEMA SNIPPETS ══════════

      if (meta.category === 'schema') {
        const entityName = meta.focusEntities?.[0]; const t = entityName ? typeMap.get(entityName) : null;
        if (t) {
          const schema = jp(t.schemaAnalysis);
          if (schema) {
            if (schema.purpose) sections.push({ id: 'purpose', title: 'Purpose', type: 'prose', body: schema.purpose });
            if (schema.domainInsights?.length > 0) sections.push({ id: 'insights', title: 'Domain Insights', type: 'prose', body: schema.domainInsights.join('\n\n') });
            if (schema.propertySemantics?.length > 0) {
              const props = schema.propertySemantics.map((p: any) => `**${p.column}** (${p.category}, importance: ${p.importance}): ${p.meaning}`);
              sections.push({ id: 'properties', title: 'Property Definitions', type: 'prose', body: props.join('\n\n') });
            }
            if (schema.identitySignature) sections.push({ id: 'identity', title: 'Identity Signature', type: 'prose', body: schema.identitySignature });
          }

          // ── v4.0: Real properties table ──
          const schemaProps = propsByType.get(t.name) || [];
          if (schemaProps.length > 0) {
            const propRows = schemaProps.map(p => [p.column, p.dataType, p.role || '—']);
            sections.push({ id: 'real-schema-props', title: 'Defined Properties', type: 'table', body: '', headers: ['Column', 'Type', 'Role'], tableRows: propRows });
          }

          // ── v2.0: heatmap of property completeness across entities ──
          const hm = buildPropertyCompletenessHeatmap(types);
          if (hm) sections.push(chartSection('chart-completeness-heatmap', 'Property Completeness Map', hm));
        }
      }

      // ══════════ POPULATION SNIPPETS ══════════

      if (meta.category === 'population') {
        const entityName = meta.focusEntities?.[0]; const t = entityName ? typeMap.get(entityName) : null;
        if (t) {
          // ── CHART: Segment breakdown ──
          const typeSegs = segments.filter(seg => seg.parentTypeName === t.name);
          const segChart = buildSegmentBreakdownChart(t, typeSegs);
          if (segChart) sections.push(chartSection('chart-pop-segments', 'Segment Distribution', segChart));

          // ── v3.0: Population geo map ──
          const typeObjectsPop = locatableByType.get(t.name) || [];
          if (typeObjectsPop.length >= 3) {
            const ptMap = buildEntityPointMap(t, typeObjectsPop, typeSegs);
            if (ptMap) sections.push(mapSection('map-pop-geo', 'Geographic Spread', ptMap));
          }

          const pop = jp(t.populationAnalysis);
          if (pop?.segments?.length > 0) {
            const segs = pop.segments.map((seg: any) => { let s = `**${seg.name}** — ${seg.estimatedCount || '?'} records`; if (seg.criteria) s += `\n${seg.criteria}`; if (seg.significance) s += `\n*${seg.significance}*`; return s; });
            sections.push({ id: 'segments', title: 'Segments', type: 'prose', body: segs.join('\n\n') });
          }
          if (pop?.temporalPatterns) sections.push({ id: 'temporal', title: 'Temporal Patterns', type: 'prose', body: pop.temporalPatterns });
        }
      }

      // ══════════ QUALITY ISSUES SNIPPETS ══════════

      if (meta.category === 'investigation' && snippet.name.includes('Quality')) {
        const entityName = meta.focusEntities?.[0]; const t = entityName ? typeMap.get(entityName) : null;
        if (t) {
          // ── v2.0: waterfall for this entity's anomalies ──
          const typeAnoms = anomalies.filter(a => a.parentTypeName === t.name);
          if (typeAnoms.length >= 2) {
            const wf = buildAnomalyWaterfallChart([t], typeAnoms);
            if (wf) sections.push(chartSection('chart-quality-waterfall', 'Issue Impact', wf));
          }

          const pop = jp(t.populationAnalysis);
          if (pop?.anomalies?.length > 0) {
            const texts = pop.anomalies.map((a: any) => { let s = `**${a.severity}**: ${a.description}`; if (a.affectedCount) s += ` — ${a.affectedCount} records affected`; return s; });
            sections.push({ id: 'anomalies', title: 'Detected Anomalies', type: 'prose', body: texts.join('\n\n') });
          }
          if (pop?.dataQualityIssues?.length > 0) sections.push({ id: 'quality', title: 'Quality Concerns', type: 'prose', body: pop.dataQualityIssues.join('\n\n') });
        }
      }

      // ══════════ RELATIONSHIP SNIPPETS ══════════

      if (meta.category === 'relationship') {
        // ── Prose first: describe connections ──
        for (const name of (meta.focusEntities || [])) {
          const t = typeMap.get(name); if (!t) continue;
          const topo = jp(t.relationshipTopology); const ctx = jp(t.crossTypeContext);
          if (topo?.linkTypes?.length > 0) {
            const texts = topo.linkTypes.map((l: any) => { let s = `**${l.name}** → ${l.targetType || 'unknown'}`; if (l.meaning) s += `: ${l.meaning}`; if (l.coverage) s += ` (coverage: ${l.coverage})`; return s; });
            sections.push({ id: `links-${name}`, title: `${name} Link Types`, type: 'prose', body: texts.join('\n\n') });
          }
          if (ctx?.relatedTypes?.length > 0) {
            const texts = ctx.relatedTypes.map((r: any) => `**${r.name}** (${r.strength}): ${r.relationship}`);
            sections.push({ id: `related-${name}`, title: `${name} Related Types`, type: 'prose', body: texts.join('\n\n') });
          }
        }

        // ── v4.0: Real link types for focus entities ──
        for (const name of (meta.focusEntities || [])) {
          const entityLts = linkTypesByType.get(name) || [];
          if (entityLts.length > 0) {
            const ltRows = entityLts.map(lt => {
              const dir = lt.sourceTypeName === name ? `→ ${lt.targetTypeName}` : `← ${lt.sourceTypeName}`;
              return [lt.displayName || lt.name, dir, lt.cardinality.replace(/_/g, ' ')];
            });
            sections.push({ id: `real-links-${name}`, title: `${name} Defined Links`, type: 'table', body: '', headers: ['Link', 'Direction', 'Cardinality'], tableRows: ltRows });
          }
          const entityIls = instanceStatsByType.get(name) || [];
          if (entityIls.length > 0) {
            const ilRows = entityIls.map(s => {
              const dir = s.sourceTypeName === name ? `→ ${s.targetTypeName}` : `← ${s.sourceTypeName}`;
              return [s.linkTypeName, dir, s.linkCount.toLocaleString()];
            });
            sections.push({ id: `real-instance-links-${name}`, title: `${name} Instance Links`, type: 'table', body: '', headers: ['Link', 'Direction', 'Count'], tableRows: ilRows });
          }
        }

        // ── Visuals: charts and maps as evidence ──
        if (connections.length >= 3) {
          const bc = buildConnectionBubbleChart(connections, types);
          if (bc) sections.push(chartSection('chart-bubble-connections', 'Connection Strength', bc));
        }

        // v3.1: Relationship geo map — geographic overlap between connected types
        if (hasLocatable && meta.focusEntities?.length === 2) {
          const conn = connections.find(c =>
            (c.fromName === meta.focusEntities![0] && c.toName === meta.focusEntities![1]) ||
            (c.fromName === meta.focusEntities![1] && c.toName === meta.focusEntities![0])
          );
          if (conn) {
            const relGeo = buildRelationshipGeoMap(conn, locatableObjects, types);
            if (relGeo) sections.push(mapSection('map-rel-geo', 'Geographic Overlap', relGeo));
          }
        }
      }

      // ══════════ COMMUNITY SNIPPETS ══════════

      if (meta.category === 'community') {
        const members = meta.communityMembers || meta.focusEntities || [];

        // ── CHART: Community member health comparison ──
        if (snippet.name === 'Community Overview') {
          const commLabel = meta.communityId;
          const comm = communities.find(c => c.label === commLabel);
          if (comm) {
            const commChart = buildCommunityHealthChart(comm, types);
            if (commChart) sections.push(chartSection('chart-community', 'Member Health', commChart));

            // ── v2.0: heatmap of community quality dimensions ──
            const chm = buildCommunityHeatmap(comm, types);
            if (chm) sections.push(chartSection('chart-community-heatmap', 'Quality Matrix', chm));

            // ── v3.0: Community geo map ──
            if (hasLocatable) {
              const commGeo = buildCommunityGeoMap(comm, locatableObjects);
              if (commGeo) sections.push(mapSection('map-community-geo', 'Geographic Spread', commGeo));
            }
          }
        }

        for (const name of members) {
          const t = typeMap.get(name); if (!t) continue;
          const ctx = jp(t.crossTypeContext);
          let text = `**${t.name}** — ${t.totalObjects.toLocaleString()} records`;
          if (t.description) text += `\n${t.description}`;
          if (ctx?.workspaceRole) text += `\n*${ctx.workspaceRole}*`;
          sections.push({ id: `member-${name}`, title: name, type: 'prose', body: text });
        }
      }

      // ══════════ MONITORING SNIPPETS ══════════

      if (meta.category === 'monitoring' && snippet.name.startsWith('Monitor:')) {
        const entityName = meta.focusEntities?.[0]; const t = entityName ? typeMap.get(entityName) : null;
        if (t) {
          if (typeSynthesis.get(t.name)) sections.push({ id: 'about', title: 'About', type: 'prose', body: typeSynthesis.get(t.name) || '' });
          const typeAnoms = anomalies.filter(a => a.parentTypeName === t.name);
          if (typeAnoms.length > 0) sections.push({ id: 'issues', title: 'Active Issues', type: 'prose', body: typeAnoms.map(a => `**${a.severity}**: ${a.description}`).join('\n\n') });

          // ── v3.0: Monitor entity map ──
          const typeObjectsMon = locatableByType.get(t.name) || [];
          if (typeObjectsMon.length >= 3) {
            const ptMap = buildEntityPointMap(t, typeObjectsMon);
            if (ptMap) sections.push(mapSection('map-monitor-geo', 'Entity Locations', ptMap));
          }

          const lineage = jp(t.dataLineage);
          if (lineage?.reliability?.concerns?.length > 0) sections.push({ id: 'reliability', title: 'Reliability Concerns', type: 'prose', body: lineage.reliability.concerns.join('\n\n') });
        }
      }

      if (meta.category === 'monitoring' && snippet.name === 'Health Dashboard') {
        // ── DeepWiki pattern: Entity status prose first, then visual evidence ──

        // 1. PROSE: Status of each entity
        for (const t of types) {
          const qual = t.healthScore >= 0.8 ? 'Healthy' : t.healthScore >= 0.6 ? 'Moderate' : t.healthScore >= 0.4 ? 'Degraded' : 'Critical';
          let text = `**${t.name}** — ${qual}, ${t.totalObjects.toLocaleString()} records`;
          const typeAnoms = anomalies.filter(a => a.parentTypeName === t.name);
          if (typeAnoms.length > 0) text += `, ${typeAnoms.length} issues`;
          sections.push({ id: `dash-${t.name}`, title: t.name, type: 'prose', body: text });
        }

        // 2. MAP: Geographic context
        if (hasLocatable && locatableObjects.length >= 5) {
          const ecoMap = buildEcosystemPointMap(locatableObjects, types);
          if (ecoMap) sections.push(mapSection('map-dash-geo', 'Entity Locations', ecoMap));
        }
      }

      // ══════════ FLOW SNIPPETS ══════════

      if (meta.category === 'flow') {
        if (snippet.name.includes('Overview') || snippet.name.includes('Flow')) {
          const flowDiagram = generateFlowDiagram(intel);
          if (flowDiagram) sections.push({ id: 'diagram-flow', title: 'Data Flow', type: 'diagram', body: flowDiagram, diagramType: 'flowchart' });
          const sources = types.filter(t => t.flowRole === 'source');
          const transforms = types.filter(t => t.flowRole === 'transform');
          const sinks = types.filter(t => t.flowRole === 'sink');
          let text = '';
          if (sources.length > 0) text += `**Sources**: ${sources.map(t => `${t.name} (${t.totalObjects.toLocaleString()} records)`).join(', ')}`;
          if (transforms.length > 0) text += `\n\n**Transforms**: ${transforms.map(t => `${t.name} (${t.totalObjects.toLocaleString()} records)`).join(', ')}`;
          if (sinks.length > 0) text += `\n\n**Sinks**: ${sinks.map(t => `${t.name} (${t.totalObjects.toLocaleString()} records)`).join(', ')}`;
          if (criticalPath.length > 0) {
            const pathStr = criticalPath.map(p => p.from).concat(criticalPath[criticalPath.length - 1]?.to || '').filter(Boolean).join(' → ');
            text += `\n\n**Critical path**: ${pathStr}`;
          }
          if (text) sections.push({ id: 'flow-detail', title: 'Flow Details', type: 'prose', body: text.trim() });
        }
      }

      // ══════════ INVESTIGATION (pattern-based) ══════════

      if (meta.category === 'investigation' && !snippet.name.includes('Quality') && snippet.name !== 'Risk Assessment') {
        if (meta.reason) sections.push({ id: 'reason', title: 'Investigation', type: 'prose', body: meta.reason });
        for (const name of (meta.focusEntities || []).slice(0, 3)) {
          if (typeSynthesis.get(name)) sections.push({ id: `ctx-${name}`, title: `${name} Context`, type: 'prose', body: typeSynthesis.get(name) || '' });
        }
      }

      logger.info({ snippet: snippet.name, sectionsGenerated: sections.length }, '📁 [TwinScaffold] sections result');
      if (sections.length > 0) meta.content = sections;
    }
  }
}

// ════════════════════════════════════════════════════════════════
// STEP 4: RECONCILE + PERSIST (delta-aware)
// ════════════════════════════════════════════════════════════════

async function reconcileAndPersist(userId: string, projectId: string, plan: PlannedFolder[], vitals: TwinVitals): Promise<TwinScaffoldResult> {
  const { default: supabaseAdmin } = await import('@/lib/db/client');
  const result: TwinScaffoldResult = { foldersCreated: 0, foldersUpdated: 0, snippetsCreated: 0, snippetsUpdated: 0, itemsMarkedStale: 0, totalItems: 0, structure: [], durationMs: 0 };

  const { data: existing } = await supabaseAdmin.from('project_files').select('id, name, type, parent_id, graph_node_id, graph_label, auto_managed, trash_status, metadata, twin_gen').eq('project_id', projectId).eq('user_id', userId).eq('trash_status', 'active').eq('auto_managed', true);
  const existingItems = existing || [];

  const folderByName = new Map<string, any>();
  const snippetByKey = new Map<string, any>();
  for (const item of existingItems) {
    if (item.type === 'folder') folderByName.set(item.name, item);
    else snippetByKey.set(`${item.parent_id || 'root'}::${item.name}`, item);
  }

  const currentTwinGen = Date.now();
  const touchedIds = new Set<string>();

  for (let fi = 0; fi < plan.length; fi++) {
    const folder = plan[fi];
    let folderId: string;
    const existingFolder = folderByName.get(folder.name);

    if (existingFolder) {
      folderId = existingFolder.id; touchedIds.add(folderId);
      if (existingFolder.auto_managed) {
        await supabaseAdmin.from('project_files').update({ metadata: { purpose: folder.purpose, origin: 'twin_scaffold' }, graph_node_id: folder.graphNodeId, graph_label: folder.graphLabel, twin_gen: currentTwinGen, sort_order: fi, source_id: folder.graphNodeId || '', updated_at: new Date().toISOString() }).eq('id', folderId);
        result.foldersUpdated++;
      }
    } else {
      const { data: folderRow, error: folderErr } = await supabaseAdmin.from('project_files').insert({ project_id: projectId, user_id: userId, parent_id: null, name: folder.name, type: 'folder', pinned: fi === 0, sort_order: fi, metadata: { purpose: folder.purpose, origin: 'twin_scaffold' }, source_id: folder.graphNodeId || '', graph_node_id: folder.graphNodeId, graph_label: folder.graphLabel, twin_gen: currentTwinGen, auto_managed: true, trash_status: 'active' }).select('id').single();
      if (folderErr || !folderRow) { logger.warn({ userId, folder: folder.name, error: folderErr }, '📁 [TwinScaffold] Folder create failed'); continue; }
      folderId = folderRow.id; touchedIds.add(folderId); result.foldersCreated++;
    }

    const snippetNames: string[] = [];
    for (let si = 0; si < folder.children.length; si++) {
      const snippet = folder.children[si];
      const snippetKey = `${folderId}::${snippet.name}`;
      const existingSnippet = snippetByKey.get(snippetKey);

      if (existingSnippet) {
        touchedIds.add(existingSnippet.id);
        if (existingSnippet.auto_managed) {
          const safeMeta = JSON.parse(JSON.stringify(snippet.metadata));
          const { error: uErr } = await supabaseAdmin.from('project_files').update({ metadata: safeMeta, graph_node_id: snippet.graphNodeId, graph_label: snippet.graphLabel, twin_gen: currentTwinGen, sort_order: si, source_id: snippet.graphNodeId || '', trash_status: 'active', updated_at: new Date().toISOString() }).eq('id', existingSnippet.id);
          if (uErr) { logger.error({ userId, snippet: snippet.name, folder: folder.name, error: uErr.message, code: uErr.code, contentSections: safeMeta.content?.length ?? 0 }, '📁 [TwinScaffold] Snippet UPDATE failed'); }
          result.snippetsUpdated++;
        }
        snippetNames.push(snippet.name);
      } else {
        // Ensure metadata is safe for Supabase JSONB — strip undefined values
        // and guard against oversized payloads
        const safeMeta = JSON.parse(JSON.stringify(snippet.metadata));
        const { data: snippetRow, error: sErr } = await supabaseAdmin.from('project_files').insert({ project_id: projectId, user_id: userId, parent_id: folderId, name: snippet.name, type: 'knowledge', pinned: snippet.metadata.autoPopulate || false, sort_order: si, metadata: safeMeta, source_id: snippet.graphNodeId || '', graph_node_id: snippet.graphNodeId, graph_label: snippet.graphLabel, twin_gen: currentTwinGen, auto_managed: true, trash_status: 'active' }).select('id').single();
        if (sErr) { logger.error({ userId, snippet: snippet.name, folder: folder.name, error: sErr.message, code: sErr.code, details: sErr.details, metaSize: JSON.stringify(safeMeta).length }, '📁 [TwinScaffold] Snippet INSERT failed'); }
        if (!sErr && snippetRow) { touchedIds.add(snippetRow.id); result.snippetsCreated++; snippetNames.push(snippet.name); }
      }
    }
    result.structure.push({ folder: folder.name, snippets: snippetNames });
  }

  for (const item of existingItems) {
    if (!touchedIds.has(item.id) && item.auto_managed && item.trash_status === 'active') {
      await supabaseAdmin.from('project_files').update({ trash_status: 'trashed', trashed_at: new Date().toISOString() }).eq('id', item.id);
      result.itemsMarkedStale++;
    }
  }

  result.totalItems = result.foldersCreated + result.foldersUpdated + result.snippetsCreated + result.snippetsUpdated;
  return result;
}

// ════════════════════════════════════════════════════════════════
// FACET DIGESTERS
// ════════════════════════════════════════════════════════════════

function digestSchema(raw: string | null): SchemaDigest | null {
  const data = safeParse(raw, null); if (!data) return null;
  const columns = data.columns || data.properties || data.fields || [];
  if (!Array.isArray(columns)) return null;
  const pk = columns.find((c: any) => c.role === 'primary' || c.role === 'identifier');
  const fks = columns.filter((c: any) => c.role === 'foreign_key' || c.role === 'fk' || String(c.name || '').endsWith('_id')).map((c: any) => String(c.name));
  const ids = columns.filter((c: any) => c.role === 'identifier' || c.role === 'primary').map((c: any) => String(c.name));
  const completenessArr = columns.filter((c: any) => typeof c.completeness === 'number').map((c: any) => c.completeness);
  const avgCompleteness = completenessArr.length > 0 ? completenessArr.reduce((a: number, b: number) => a + b, 0) / completenessArr.length : 0;
  return { columnCount: columns.length, primaryKey: pk ? String(pk.name) : null, foreignKeys: fks, identifiers: ids, completeness: avgCompleteness };
}

function digestPopulation(raw: string | null): PopulationDigest | null {
  const data = safeParse(raw, null); if (!data) return null;
  const segs = Array.isArray(data.segments) ? data.segments : [];
  return {
    totalActive: num(data.totalActive || data.total || data.count),
    totalInactive: num(data.totalInactive || data.inactive),
    growthRate: num(data.growthRate || data.growth),
    topSegments: segs.slice(0, 5).map((s: any) => ({ name: s.name || 'Unknown', count: num(s.count || s.memberCount), percentage: num(s.percentage || s.pct) })),
  };
}

// ════════════════════════════════════════════════════════════════
// HELPERS
// ════════════════════════════════════════════════════════════════

function num(val: any): number {
  if (val == null) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && typeof val.toNumber === 'function') return val.toNumber();
  const n = Number(val); return isNaN(n) ? 0 : n;
}

function pct(score: number): string { return `${(score * 100).toFixed(0)}%`; }

function safeParse(json: string | null | undefined, fallback: any): any {
  if (!json) return fallback;
  try { return JSON.parse(json); } catch { return fallback; }
}

function groupPatternsByEntity(patterns: any[]): Map<string, any[]> {
  const g = new Map<string, any[]>();
  for (const p of patterns) {
    const e = p.affectedEntities?.find((e: any) => e.type === 'ObjectType')?.name || 'global';
    if (!g.has(e)) g.set(e, []); g.get(e)!.push(p);
  }
  for (const [, pats] of g) pats.sort((a: any, b: any) => (b.impact * b.confidence) - (a.impact * a.confidence));
  return g;
}

function emptyResult(t0: number): TwinScaffoldResult {
  return { foldersCreated: 0, foldersUpdated: 0, snippetsCreated: 0, snippetsUpdated: 0, itemsMarkedStale: 0, totalItems: 0, structure: [], durationMs: Date.now() - t0 };
}