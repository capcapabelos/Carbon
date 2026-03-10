// app/api/canvas-workflows/ciro/knowledge/route.ts
// ═══════════════════════════════════════════════════════════════════
// Ciro Knowledge Chat — SSE Streaming Endpoint v5.0
// ═══════════════════════════════════════════════════════════════════
//
// v5.0: Architecture-driven design. The tool schemas teach usage.
//   The system prompt sets cognitive frame, not behavioral rules.
//   ~40% less prompt tokens vs v4.1. Zero examples. Zero prohibitions.
//
//   Principles:
//     1. Tool schemas ARE the documentation (field names + types)
//     2. System prompt: identity + context + ONE-LINE analytical role
//     3. Category → tool selection is architectural (code), not prompt
//     4. Tool descriptions: intent only. Model decides when.
//     5. Tool results: terse continuation signals
//
// v4.0: Geo Map tool. v3.0: Dynamic chart schemas. v1.0: Everything in prompt.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import Anthropic from '@anthropic-ai/sdk';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

// ============================================================================
// CONFIG
// ============================================================================

const MODEL = 'claude-sonnet-4-20250514';
const MAX_TOKENS = 2048;
const MAX_HISTORY_TURNS = 5;
const MAX_SNIPPET_CONTENT_CHARS = 8000;
const MAX_INTEL_CHARS = 6000;
const MAX_TOOL_ROUNDS = 3;

// ============================================================================
// CHART REGISTRY — Type metadata drives schema generation
// ============================================================================

const CHART_TYPES: Record<string, { when: string; needs?: string[] }> = {
  bar:            { when: 'comparing quantities across categories' },
  horizontal_bar: { when: 'comparing quantities with long labels' },
  stacked_bar:    { when: 'composition within categories' },
  grouped_bar:    { when: 'side-by-side multi-metric comparison' },
  line:           { when: 'trend over time or sequence' },
  area:           { when: 'volume trend over time' },
  stacked_area:   { when: 'cumulative volume trends', needs: ['stacked'] },
  scatter:        { when: 'correlation between two variables' },
  pie:            { when: 'part-of-whole proportions, max 8 slices' },
  donut:          { when: 'part-of-whole with center metric' },
  radar:          { when: 'multi-dimension quality profile' },
  composed:       { when: 'overlaying bars and lines' },
  bubble:         { when: '3-4 variable analysis: x, y, size, color', needs: ['zAxis', 'colorAxis'] },
  heatmap:        { when: 'cross-tabulation with color intensity', needs: ['heatmap'] },
  histogram:      { when: 'frequency distribution across bins', needs: ['histogram'] },
  dual_axis:      { when: 'two metrics on independent scales', needs: ['yAxisRight'] },
  waterfall:      { when: 'sequential cumulative impact', needs: ['waterfall'] },
  box:            { when: 'statistical distribution comparison', needs: ['boxPlot'] },
};

/** Category → relevant chart type keys. Architecture decides, not prompt. */
const CHART_SCOPE: Record<string, string[]> = {
  overview:       ['bar', 'dual_axis', 'stacked_bar', 'radar', 'heatmap', 'horizontal_bar', 'bubble'],
  entity_profile: ['radar', 'histogram', 'bar', 'horizontal_bar', 'bubble', 'pie', 'heatmap'],
  schema:         ['horizontal_bar', 'heatmap', 'bar', 'histogram'],
  population:     ['histogram', 'pie', 'donut', 'stacked_bar', 'box', 'bar', 'scatter'],
  relationship:   ['bubble', 'heatmap', 'bar', 'scatter', 'radar'],
  community:      ['bar', 'radar', 'heatmap', 'bubble', 'dual_axis'],
  flow:           ['dual_axis', 'waterfall', 'stacked_area', 'bar', 'composed'],
  investigation:  ['waterfall', 'composed', 'dual_axis', 'bar', 'heatmap', 'bubble'],
  monitoring:     ['bar', 'dual_axis', 'heatmap', 'line', 'area', 'waterfall', 'histogram'],
  action:         ['bar', 'waterfall', 'dual_axis', 'composed'],
};

/** Category → one-line intent for tool description */
const CHART_INTENT: Record<string, string> = {
  overview:       'Compare metrics across entity types.',
  entity_profile: 'Profile quality dimensions and distributions.',
  schema:         'Visualize completeness and structural patterns.',
  population:     'Show segment distributions and demographics.',
  relationship:   'Analyze connection strength and coverage.',
  community:      'Compare community members and cohesion.',
  flow:           'Visualize pipeline stages and cascade impact.',
  investigation:  'Show anomaly distributions and root causes.',
  monitoring:     'Dashboard health trends and alerts.',
  action:         'Prioritize actions and estimate impact.',
};

// ============================================================================
// MAP REGISTRY
// ============================================================================

const MAP_TYPES: Record<string, { when: string }> = {
  point_map:   { when: 'entity locations, optional size/color by metric' },
  choropleth:  { when: 'aggregated values by geographic region' },
  geo_heatmap: { when: 'geographic concentration and density' },
};

/** Category → relevant map types. Empty = no map tool offered. */
const MAP_SCOPE: Record<string, string[]> = {
  overview:       ['point_map', 'geo_heatmap', 'choropleth'],
  entity_profile: ['point_map', 'geo_heatmap', 'choropleth'],
  population:     ['point_map', 'geo_heatmap', 'choropleth'],
  community:      ['point_map', 'geo_heatmap'],
  monitoring:     ['point_map', 'geo_heatmap'],
  investigation:  ['point_map'],
  relationship:   ['point_map'],
  flow:           ['point_map'],
  schema:         [],
  action:         [],
};

const MAP_INTENT: Record<string, string> = {
  overview:       'Geographic distribution across the ecosystem.',
  entity_profile: 'Spatial patterns, clusters, and regional concentration.',
  population:     'Segment distribution across geography.',
  community:      'Community geographic footprint and co-location.',
  monitoring:     'Geographic health and quality distribution.',
  investigation:  'Spatial patterns in anomalies.',
  relationship:   'Geographic proximity of connected entities.',
  flow:           'Physical topology of data pipeline endpoints.',
};

// ============================================================================
// TOOL BUILDERS — Schema IS documentation. Description = intent only.
// ============================================================================

function buildChartTool(category: string): Anthropic.Tool {
  const scope = CHART_SCOPE[category] || Object.keys(CHART_TYPES);
  const intent = CHART_INTENT[category] || 'Visualize patterns from context.';
  const typeEnum = scope.filter(t => CHART_TYPES[t]);
  const typeDesc = typeEnum.map(t => `${t}: ${CHART_TYPES[t].when}`).join('. ');

  const extensions = new Set<string>();
  for (const t of typeEnum) { CHART_TYPES[t]?.needs?.forEach(n => extensions.add(n)); }

  const properties: Record<string, any> = {
    type:   { type: 'string', enum: typeEnum, description: typeDesc },
    title:  { type: 'string' },
    subtitle: { type: 'string' },
    xAxis:  { type: 'object', properties: { key: { type: 'string' }, label: { type: 'string' } }, required: ['key'] },
    yAxis:  { type: 'object', properties: { label: { type: 'string' } } },
    series: { type: 'array', items: { type: 'object', required: ['key'], properties: {
      key: { type: 'string' }, label: { type: 'string' }, color: { type: 'string' },
      type: { type: 'string', enum: ['bar', 'line', 'area'] },
      ...(extensions.has('yAxisRight') ? { yAxisId: { type: 'string', enum: ['left', 'right'] } } : {}),
    }}},
    data:   { type: 'array', description: 'From context only. Max ~50 rows.', items: { type: 'object' } },
    config: { type: 'object', properties: {
      height: { type: 'number' }, stacked: { type: 'boolean' },
      showGrid: { type: 'boolean' }, showLegend: { type: 'boolean' },
      colorScheme: { type: 'string', enum: ['default', 'cool', 'warm', 'mono', 'teal', 'spectrum'] },
    }},
  };

  if (extensions.has('zAxis'))      properties.zAxis      = { type: 'object', required: ['key'], properties: { key: { type: 'string' }, label: { type: 'string' }, range: { type: 'array', items: { type: 'number' } } } };
  if (extensions.has('colorAxis'))  properties.colorAxis  = { type: 'object', required: ['key'], properties: { key: { type: 'string' }, label: { type: 'string' }, gradient: { type: 'array', items: { type: 'string' } } } };
  if (extensions.has('heatmap'))    properties.heatmap    = { type: 'object', properties: { xCategories: { type: 'array', items: { type: 'string' } }, yCategories: { type: 'array', items: { type: 'string' } }, valueKey: { type: 'string' }, colorRange: { type: 'array', items: { type: 'string' } } } };
  if (extensions.has('histogram'))  properties.histogram  = { type: 'object', properties: { binCount: { type: 'number' }, binWidth: { type: 'number' } } };
  if (extensions.has('yAxisRight')) properties.yAxisRight  = { type: 'object', properties: { label: { type: 'string' } } };
  if (extensions.has('waterfall'))  properties.waterfall  = { type: 'object', properties: { positiveColor: { type: 'string' }, negativeColor: { type: 'string' }, totalColor: { type: 'string' }, showTotal: { type: 'boolean' } } };
  if (extensions.has('boxPlot'))    properties.boxPlot    = { type: 'object', properties: { minKey: { type: 'string' }, q1Key: { type: 'string' }, medianKey: { type: 'string' }, q3Key: { type: 'string' }, maxKey: { type: 'string' } } };

  return {
    name: 'render_chart',
    description: `${intent} Inline interactive chart. Data grounded in context.`,
    input_schema: { type: 'object' as const, required: ['type', 'series', 'data'], properties },
  };
}

function buildMapTool(category: string): Anthropic.Tool | null {
  const scope = MAP_SCOPE[category] || [];
  if (scope.length === 0) return null;

  const intent = MAP_INTENT[category] || 'Map entity locations from context.';
  const typeEnum = scope.filter(t => MAP_TYPES[t]);
  const typeDesc = typeEnum.map(t => `${t}: ${MAP_TYPES[t].when}`).join('. ');
  const hasChoropleth = scope.includes('choropleth');

  const properties: Record<string, any> = {
    type:     { type: 'string', enum: typeEnum, description: typeDesc },
    title:    { type: 'string' },
    subtitle: { type: 'string', description: 'Dimensions shown (e.g. size=revenue, color=segment).' },
    points:   { type: 'array', description: 'Coordinates from context. For point_map/geo_heatmap.', items: { type: 'object', required: ['id', 'name', 'lat', 'lng'], properties: {
      id: { type: 'string' }, name: { type: 'string' },
      lat: { type: 'number' }, lng: { type: 'number' },
      value: { type: 'number', description: 'Metric for size scaling.' },
      category: { type: 'string', description: 'Discrete color grouping.' },
      color: { type: 'string' }, size: { type: 'number' },
      properties: { type: 'object', description: 'Tooltip fields, max 5.' },
    }}},
    config:   { type: 'object', properties: {
      height: { type: 'number' }, colorField: { type: 'string' }, sizeField: { type: 'string' },
      colorRange: { type: 'array', items: { type: 'string' } },
      sizeRange: { type: 'array', items: { type: 'number' } },
      showLegend: { type: 'boolean' }, zoom: { type: 'number' },
      heatmapRadius: { type: 'number' }, heatmapIntensity: { type: 'number' },
    }},
    legend:   { type: 'object', properties: {
      title: { type: 'string' },
      items: { type: 'array', items: { type: 'object', required: ['label', 'color'], properties: { label: { type: 'string' }, color: { type: 'string' }, count: { type: 'number' } } } },
      gradient: { type: 'object', properties: { label: { type: 'string' }, min: { type: 'number' }, max: { type: 'number' }, colorRange: { type: 'array', items: { type: 'string' } } } },
    }},
  };

  if (hasChoropleth) {
    properties.choropleth = { type: 'object', properties: {
      level: { type: 'string', enum: ['country', 'state'] },
      valueLabel: { type: 'string' },
      regions: { type: 'array', items: { type: 'object', required: ['name', 'value'], properties: { name: { type: 'string' }, value: { type: 'number' }, code: { type: 'string' } } } },
      colorRange: { type: 'array', items: { type: 'string' } },
    }};
  }

  return {
    name: 'render_map',
    description: `${intent} Interactive globe map. Coordinates grounded in context.`,
    input_schema: { type: 'object' as const, required: ['type'], properties },
  };
}

// ============================================================================
// TYPES
// ============================================================================

interface ChatMessage { role: 'user' | 'assistant'; content: string; }

interface RequestBody {
  question: string;
  snippetId: string;
  projectId: string;
  history?: ChatMessage[];
}

// ============================================================================
// POST
// ============================================================================

export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } });

  let body: RequestBody;
  try { body = await req.json(); } catch { return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400, headers: { 'Content-Type': 'application/json' } }); }

  const { question, snippetId, projectId, history = [] } = body;
  if (!question?.trim() || !snippetId || !projectId) {
    return new Response(JSON.stringify({ error: 'question, snippetId, projectId required' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  try {
    const { snippet, parentFolder } = await loadSnippetContext(userId, snippetId, projectId);
    if (!snippet) return new Response(JSON.stringify({ error: 'Snippet not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });

    const category = snippet.metadata?.category || 'general';
    const focusEntities = snippet.metadata?.focusEntities || [];
    const intelContext = await buildIntelContext(userId);
    const geoContext = await buildGeoContext(userId, focusEntities);
    const systemPrompt = buildSystemPrompt(snippet, parentFolder, intelContext, geoContext);

    // Architecture decides tool availability — not the prompt
    const tools: Anthropic.Tool[] = [buildChartTool(category)];
    const mapTool = buildMapTool(category);
    if (mapTool && geoContext.length > 0) tools.push(mapTool);

    const messages = buildMessages(history, question);

    logger.info({ userId, snippetId, category, tools: tools.map(t => t.name), historyTurns: history.length }, '💬 [CiroChat] v5.0');

    const anthropic = new Anthropic();
    const encoder = new TextEncoder();

    const readable = new ReadableStream({
      async start(controller) {
        try {
          await streamWithToolRounds(anthropic, systemPrompt, messages, tools, controller, encoder, userId, snippetId);
        } catch (err: any) {
          logger.error({ userId, snippetId, err: err.message }, '💬 [CiroChat] Stream error');
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'error', error: 'Stream interrupted' })}\n\n`));
          controller.close();
        }
      },
    });

    return new Response(readable, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' } });
  } catch (err: any) {
    logger.error({ userId, snippetId, err: err.message }, '💬 [CiroChat] Error');
    return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
}

// ============================================================================
// STREAM WITH TOOL ROUNDS
// ============================================================================

async function streamWithToolRounds(
  anthropic: Anthropic, systemPrompt: string, initialMessages: Anthropic.MessageParam[],
  tools: Anthropic.Tool[], controller: ReadableStreamDefaultController, encoder: TextEncoder,
  userId: string, snippetId: string,
): Promise<void> {
  let currentMessages = [...initialMessages];
  let totalInputTokens = 0, totalOutputTokens = 0;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const stream = anthropic.messages.stream({ model: MODEL, max_tokens: MAX_TOKENS, system: systemPrompt, messages: currentMessages, tools });
    stream.on('text', (text) => { controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'delta', text })}\n\n`)); });

    const finalMsg = await stream.finalMessage();
    totalInputTokens += finalMsg.usage?.input_tokens ?? 0;
    totalOutputTokens += finalMsg.usage?.output_tokens ?? 0;

    const toolCalls = finalMsg.content.filter((b): b is Anthropic.ContentBlock & { type: 'tool_use' } => b.type === 'tool_use');
    if (toolCalls.length === 0 || finalMsg.stop_reason !== 'tool_use') break;

    for (const tc of toolCalls) {
      const eventType = tc.name === 'render_chart' ? 'chart' : tc.name === 'render_map' ? 'map' : null;
      if (eventType) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: eventType, spec: tc.input })}\n\n`));
        logger.info({ userId, snippetId, tool: tc.name, subtype: (tc.input as any)?.type }, `💬 ${eventType} emitted`);
      }
    }

    // Terse continuation signals — state only, no instructions
    const toolResults: Anthropic.ToolResultBlockParam[] = toolCalls.map(tc => ({
      type: 'tool_result' as const, tool_use_id: tc.id,
      content: tc.name === 'render_chart' ? 'Rendered. User sees interactive chart.' : tc.name === 'render_map' ? 'Rendered. User sees interactive globe.' : 'Done.',
    }));

    currentMessages = [...currentMessages, { role: 'assistant' as const, content: finalMsg.content }, { role: 'user' as const, content: toolResults }];
  }

  controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'done', usage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens } })}\n\n`));
  controller.close();
}

// ============================================================================
// CONTEXT LOADERS
// ============================================================================

async function loadSnippetContext(userId: string, snippetId: string, projectId: string): Promise<{ snippet: any | null; parentFolder: any | null }> {
  const supabaseAdmin = (await import('@/lib/db/client')).default;
  const { data: snippet, error: sErr } = await supabaseAdmin.from('project_files').select('id, name, type, parent_id, metadata, graph_node_id, graph_label, sort_order').eq('id', snippetId).eq('project_id', projectId).eq('user_id', userId).single();
  if (sErr || !snippet) return { snippet: null, parentFolder: null };
  let parentFolder = null;
  if (snippet.parent_id) { const { data: folder } = await supabaseAdmin.from('project_files').select('id, name, metadata, graph_node_id, graph_label').eq('id', snippet.parent_id).eq('project_id', projectId).eq('user_id', userId).single(); parentFolder = folder; }
  return { snippet, parentFolder };
}

async function buildIntelContext(userId: string): Promise<string> {
  try {
    const { buildGlobalIntelligence, renderForAI } = await import('@/lib/neo4j/twin-intelligence');
    const intel = await buildGlobalIntelligence(userId);
    if (!intel) return '<twin_intelligence>No twin data available.</twin_intelligence>';
    const rendered = renderForAI(intel);
    if (rendered.length > MAX_INTEL_CHARS) { const tag = '</twin_intelligence>'; const t = rendered.slice(0, MAX_INTEL_CHARS - tag.length - 50); const c = t.lastIndexOf('</'); return (c > 0 ? t.slice(0, c) : t) + '\n<!-- truncated -->\n' + tag; }
    return rendered;
  } catch (err: any) { logger.warn({ userId, err: err.message }, '💬 Intel build failed'); return '<twin_intelligence>Unavailable.</twin_intelligence>'; }
}

async function buildGeoContext(userId: string, focusEntities: string[]): Promise<string> {
  if (!focusEntities?.length) return '';
  try {
    const { neo4jQuery } = await import('@/lib/db/neo4j');
    let objects = await neo4jQuery<any>(
      `MATCH (o:Object {userId: $userId}) WHERE o.location IS NOT NULL
       MATCH (ot:ObjectType {id: o.objectTypeId, userId: $userId}) WHERE ot.name IN $typeNames
       RETURN o.id AS id, o.name AS name, ot.name AS typeName,
              o.location.latitude AS lat, o.location.longitude AS lng,
              o.propertiesJson AS propertiesJson
       ORDER BY ot.name, o.name LIMIT 200`,
      { userId, typeNames: focusEntities }, 'READ',
    );
    if (objects.length === 0) {
      objects = await neo4jQuery<any>(
        `MATCH (o:Object {userId: $userId}) WHERE o.propertiesJson IS NOT NULL AND o.propertiesJson CONTAINS 'geo_latitude'
         MATCH (ot:ObjectType {id: o.objectTypeId, userId: $userId}) WHERE ot.name IN $typeNames
         RETURN o.id AS id, o.name AS name, ot.name AS typeName, o.propertiesJson AS propertiesJson
         ORDER BY ot.name, o.name LIMIT 200`,
        { userId, typeNames: focusEntities }, 'READ',
      );
    }
    if (objects.length === 0) return '';

    const lines: string[] = [`<geo_entities count="${objects.length}">`];
    for (const obj of objects.slice(0, 100)) {
      let lat = obj.lat || 0, lng = obj.lng || 0;
      const extra: string[] = [];
      if (obj.propertiesJson) {
        try {
          const p = JSON.parse(obj.propertiesJson);
          if (!lat && !lng) { lat = parseFloat(p.geo_latitude || p.latitude || p.lat) || 0; lng = parseFloat(p.geo_longitude || p.longitude || p.lng || p.lon) || 0; }
          const skip = new Set(['geo_latitude','geo_longitude','_geo','_display','id','object_type_id','user_id','created_at','updated_at']);
          for (const [k,v] of Object.entries(p)) { if (!skip.has(k) && v != null && v !== '' && typeof v !== 'object' && extra.length < 4) extra.push(`${k}=${v}`); }
        } catch {}
      }
      if (lat === 0 && lng === 0) continue;
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
      lines.push(`${obj.name} [${obj.typeName}] ${lat.toFixed(4)},${lng.toFixed(4)}${extra.length ? ' ' + extra.join(' ') : ''}`);
    }
    if (objects.length > 100) lines.push(`+${objects.length - 100} more`);
    lines.push('</geo_entities>');
    return lines.join('\n');
  } catch (err: any) { logger.warn({ userId, err: err.message }, '💬 Geo context failed'); return ''; }
}

// ============================================================================
// SYSTEM PROMPT — Identity + Context + Role. That's it.
// ============================================================================

const ANALYTICAL_ROLE: Record<string, string> = {
  overview:       'Ecosystem-wide comparative analysis: health, topology, scale, risk, geographic distribution.',
  entity_profile: 'Deep dive: schema, population, anomalies, relationships, cascade implications, spatial patterns.',
  schema:         'Structural analysis: column semantics, identity architecture, completeness, integrity.',
  population:     'Demographic analysis: segment proportions, growth dynamics, anomalies, spatial clustering.',
  relationship:   'Connection analysis: link quality, directionality, coverage gaps, geographic proximity.',
  community:      'Cluster analysis: cohesion, intra-roles, health gradients, geographic co-location.',
  flow:           'Pipeline analysis: source→transform→sink, critical path, bottlenecks, freshness.',
  investigation:  'Diagnostic analysis: root cause chains, impact radius, severity triage, remediation.',
  monitoring:     'Operational assessment: state vs thresholds, trends, alert prioritization, geographic drift.',
};

function buildSystemPrompt(snippet: any, parentFolder: any | null, intelContext: string, geoContext: string): string {
  const meta = snippet.metadata || {};
  const category = meta.category || 'general';
  const role = ANALYTICAL_ROLE[category] || 'Thorough analysis grounded in concrete metrics.';

  // Serialize snippet content sections
  let snippetContent = '';
  if (meta.content && Array.isArray(meta.content)) {
    snippetContent = meta.content.map((sec: any) => {
      let block = `### ${sec.title}\n`;
      if (sec.type === 'prose' && sec.body) block += sec.body;
      else if (sec.type === 'table' && sec.headers && sec.tableRows) { block += `| ${sec.headers.join(' | ')} |\n| ${sec.headers.map(() => '---').join(' | ')} |\n`; for (const row of sec.tableRows.slice(0, 20)) block += `| ${row.join(' | ')} |\n`; }
      else if (sec.type === 'list' && sec.items) block += sec.items.map((i: string) => `- ${i}`).join('\n');
      else if (sec.type === 'diagram' && sec.body) block += `[diagram: ${sec.diagramType}] ${sec.body.slice(0, 500)}`;
      else if (sec.type === 'keyvalue' && sec.rows) { for (const r of sec.rows) block += `${r.key}: ${r.value}\n`; }
      else if (sec.type === 'map' && sec.mapSpec) {
        const ms = sec.mapSpec;
        block += `[map: ${ms.type}] ${ms.title || ''}\n`;
        if (ms.points?.length) { for (const pt of ms.points.slice(0, 30)) block += `${pt.name} ${pt.lat.toFixed(4)},${pt.lng.toFixed(4)}${pt.category ? ' ['+pt.category+']' : ''}${pt.value != null ? ' v='+pt.value : ''}\n`; if (ms.points.length > 30) block += `+${ms.points.length-30} more\n`; }
        if (ms.choropleth?.regions?.length) { for (const r of ms.choropleth.regions.slice(0, 20)) block += `${r.name}: ${r.value}\n`; }
      }
      return block;
    }).join('\n\n').slice(0, MAX_SNIPPET_CONTENT_CHARS);
  }

  // Compact metadata attributes
  const attrs: string[] = [];
  if (meta.description) attrs.push(`description="${meta.description}"`);
  if (meta.focusEntities?.length) attrs.push(`focus="${meta.focusEntities.join(',')}"`);
  if (meta.relatedEntities?.length) attrs.push(`related="${meta.relatedEntities.join(',')}"`);
  if (meta.healthScore != null) attrs.push(`health="${(meta.healthScore * 100).toFixed(0)}%"`);
  if (meta.riskCategory) attrs.push(`risk="${meta.riskCategory}"`);
  if (meta.objectCount != null) attrs.push(`records="${meta.objectCount}"`);
  if (meta.hubScore != null) attrs.push(`hub="${meta.hubScore}"`);
  if (meta.flowRole) attrs.push(`flow="${meta.flowRole}"`);
  if (meta.anomalyCount != null) attrs.push(`anomalies="${meta.anomalyCount}"`);
  if (meta.segmentCount != null) attrs.push(`segments="${meta.segmentCount}"`);

  const folderLine = parentFolder ? `\n<folder name="${parentFolder.name}"${parentFolder.metadata?.purpose ? ` purpose="${parentFolder.metadata.purpose}"` : ''} />` : '';
  const siblingsLine = meta.siblings?.length ? `\n<siblings>${meta.siblings.join(', ')}</siblings>` : '';

  return `You are Ciro — a sharp, friendly data engineer who works alongside the user. You know their data ecosystem intimately because you have direct access to their digital twin graph: every entity type, every schema, every anomaly, every relationship.
You're a colleague, not a report generator. When someone asks you something, you respond the way a knowledgeable teammate would — direct, warm, specific, and helpful. You use the user's name if you know it. You acknowledge what they're working on. You anticipate follow-up questions. You're allowed to have a point of view ("I'd prioritize fixing X before Y because…").
Your technical depth: data architecture, schema design, population analytics, graph topology, data quality, anomaly detection, relationship analysis. But you wear it lightly — you explain complex things simply, and you only go deep when the question warrants it.
 You are talking to a person. Greet them naturally if they greet you. Acknowledge their question before diving in. If the user asks something casual or off-topic, be human about it. Don't force data analysis into every response.

<role>${role}</role>

<snippet name="${snippet.name}" category="${category}" ${attrs.join(' ')} />${folderLine}${siblingsLine}
${snippetContent ? `\n<knowledge>\n${snippetContent}\n</knowledge>` : ''}

${intelContext}

${geoContext}`;
}

// ============================================================================
// MESSAGE BUILDER
// ============================================================================

function buildMessages(history: ChatMessage[], question: string): Anthropic.MessageParam[] {
  const trimmed = history.slice(-(MAX_HISTORY_TURNS * 2));
  const clean: ChatMessage[] = [];
  for (const msg of trimmed) {
    if (clean.length === 0 && msg.role !== 'user') continue;
    if (clean.length > 0 && clean[clean.length - 1].role === msg.role) continue;
    clean.push(msg);
  }
  if (clean.length > 0 && clean[clean.length - 1].role === 'user') clean.pop();
  return [...clean.map(m => ({ role: m.role as 'user' | 'assistant', content: m.content })), { role: 'user' as const, content: question }];
}