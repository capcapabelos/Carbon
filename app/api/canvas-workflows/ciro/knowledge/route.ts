// app/api/canvas-workflows/ciro/knowledge/route.ts
// ═══════════════════════════════════════════════════════════════════
// Ciro Knowledge Chat — SSE Streaming Endpoint v3.0
// ═══════════════════════════════════════════════════════════════════
//
// v3.0: Dynamic tool schema per category. ZERO chart prose in prompt.
//
//   ARCHITECTURE:
//   - System prompt contains ONLY: persona, context, output rules
//     for prose/table/mermaid. NO chart mentions, NO modality defaults
//     for charts, NO analytical lens chart suggestions.
//   - Chart guidance lives ENTIRELY in the tool schema, built
//     dynamically per snippet category via buildChartTool().
//   - Each category gets a focused tool with:
//     · Filtered type enum (only relevant chart types)
//     · Category-specific 1-sentence description
//     · Only the schema fields those types need
//   - Claude sees 3-6 relevant options, not 18 + a wall of text.
//
//   BEFORE (v2.1): ~400 tokens of chart prose in prompt per call.
//   NOW (v3.0):    0 tokens. Schema teaches everything.
//
// v2.0: Single render_chart tool with all 18 types.
// v1.0: Chart rules stuffed into system prompt (~1500 tokens).
//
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
// DYNAMIC TOOL BUILDER — The core engineering innovation
// ============================================================================
//
// Instead of one monolithic tool with 18 chart types and verbose descriptions,
// we build a FOCUSED tool per snippet category. Claude sees only the 3-6 chart
// types that make analytical sense for the current context.
//
// The tool description is 1 sentence — the analytical intent for this category.
// The type enum descriptions explain WHAT each answers, not HOW to render.
// Optional fields (zAxis, heatmap, etc.) only appear when their types are included.
//
// This is the same principle as giving a surgeon 4 specific instruments for
// the procedure, not a tray of 40 tools "just in case."

interface ChartTypeConfig {
  value: string;
  when: string;  // 1-line: when to pick this type
}

/** Registry: every chart type with its analytical use case */
const CHART_REGISTRY: Record<string, ChartTypeConfig> = {
  bar:            { value: 'bar',            when: 'comparing quantities across categories' },
  horizontal_bar: { value: 'horizontal_bar', when: 'comparing quantities when labels are long' },
  stacked_bar:    { value: 'stacked_bar',    when: 'showing composition within each category' },
  grouped_bar:    { value: 'grouped_bar',    when: 'side-by-side comparison of multiple metrics per category' },
  line:           { value: 'line',           when: 'showing trend over time or ordered sequence' },
  area:           { value: 'area',           when: 'showing volume trend over time' },
  stacked_area:   { value: 'stacked_area',   when: 'showing cumulative volume trends across multiple series' },
  scatter:        { value: 'scatter',        when: 'showing correlation between two numeric variables' },
  pie:            { value: 'pie',            when: 'showing part-of-whole proportions (max 8 slices)' },
  donut:          { value: 'donut',          when: 'part-of-whole with a key metric in center' },
  radar:          { value: 'radar',          when: 'comparing multiple quality dimensions of one entity' },
  composed:       { value: 'composed',       when: 'overlaying bars and lines on the same axis' },
  bubble:         { value: 'bubble',         when: 'analyzing 3-4 variables: x, y, size, and optional color' },
  heatmap:        { value: 'heatmap',        when: 'cross-tabulating two categories with color-coded intensity' },
  histogram:      { value: 'histogram',      when: 'showing frequency distribution of values across bins' },
  dual_axis:      { value: 'dual_axis',      when: 'comparing two metrics with different scales on separate Y-axes' },
  waterfall:      { value: 'waterfall',      when: 'showing sequential cumulative impact (positive and negative steps)' },
  box:            { value: 'box',            when: 'comparing statistical distributions (min, Q1, median, Q3, max)' },
};

/** Category → which chart types are analytically relevant */
const CATEGORY_CHART_MAP: Record<string, string[]> = {
  overview:       ['bar', 'dual_axis', 'stacked_bar', 'radar', 'heatmap', 'horizontal_bar', 'bubble', 'scatter'],
  entity_profile: ['radar', 'histogram', 'bar', 'horizontal_bar', 'bubble', 'pie', 'heatmap'],
  schema:         ['horizontal_bar', 'heatmap', 'bar', 'histogram'],
  population:     ['histogram', 'pie', 'donut', 'stacked_bar', 'box', 'bar', 'scatter'],
  relationship:   ['bubble', 'heatmap', 'bar', 'scatter', 'radar'],
  community:      ['bar', 'radar', 'heatmap', 'bubble', 'dual_axis'],
  flow:           ['dual_axis', 'waterfall', 'stacked_area', 'bar', 'composed', 'scatter'],
  investigation:  ['waterfall', 'composed', 'dual_axis', 'bar', 'heatmap', 'bubble'],
  monitoring:     ['bar', 'dual_axis', 'heatmap', 'line', 'area', 'waterfall', 'histogram'],
  action:         ['bar', 'waterfall', 'dual_axis', 'composed'],
};

/** Category → 1-sentence analytical intent for the tool description */
const CATEGORY_INTENT: Record<string, string> = {
  overview:       'Visualize comparative metrics across all entity types in the ecosystem.',
  entity_profile: 'Visualize quality dimensions, property distributions, and structural metrics for this entity.',
  schema:         'Visualize schema completeness, property fill rates, and structural patterns.',
  population:     'Visualize segment distributions, population breakdowns, and demographic patterns.',
  relationship:   'Visualize connection strength, coverage, and multi-dimensional link analysis.',
  community:      'Visualize community member comparisons, cohesion metrics, and inter-cluster patterns.',
  flow:           'Visualize data pipeline stages, cascade impacts, and throughput metrics.',
  investigation:  'Visualize impact cascades, anomaly distributions, and root cause analysis.',
  monitoring:     'Visualize health trends, alert distributions, and operational dashboards.',
  action:         'Visualize action priorities, impact estimates, and remediation progress.',
};

/** Which optional schema fields each chart type needs */
const TYPE_REQUIRES_FIELDS: Record<string, string[]> = {
  bubble:     ['zAxis', 'colorAxis'],
  heatmap:    ['heatmap'],
  histogram:  ['histogram'],
  dual_axis:  ['yAxisRight'],
  waterfall:  ['waterfall'],
  box:        ['boxPlot'],
};

/** Build a focused render_chart tool for the given snippet category */
function buildChartTool(category: string): Anthropic.Tool {
  const chartTypes = CATEGORY_CHART_MAP[category] || Object.keys(CHART_REGISTRY);
  const intent = CATEGORY_INTENT[category] || 'Visualize data patterns from the current context.';

  // Build type enum with descriptions
  const typeEnum = chartTypes.map(t => CHART_REGISTRY[t]?.value).filter(Boolean);
  const typeDescParts = chartTypes
    .map(t => CHART_REGISTRY[t])
    .filter(Boolean)
    .map(cfg => `${cfg.value}: ${cfg.when}`);
  const typeDescription = typeDescParts.join('. ') + '.';

  // Determine which optional fields are needed
  const neededFields = new Set<string>();
  for (const t of chartTypes) {
    const fields = TYPE_REQUIRES_FIELDS[t];
    if (fields) fields.forEach(f => neededFields.add(f));
  }

  // Build properties object — always include core fields
  const properties: Record<string, any> = {
    type: { type: 'string', enum: typeEnum, description: typeDescription },
    title: { type: 'string', description: 'Chart title.' },
    subtitle: { type: 'string', description: 'Brief context subtitle.' },
    xAxis: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Field name in data for X axis.' },
        label: { type: 'string', description: 'X axis label.' },
      },
      required: ['key'],
    },
    yAxis: {
      type: 'object',
      properties: { label: { type: 'string', description: 'Y axis label.' } },
    },
    series: {
      type: 'array',
      description: 'Data series to plot.',
      items: {
        type: 'object',
        required: ['key'],
        properties: {
          key: { type: 'string', description: 'Field name in data.' },
          label: { type: 'string', description: 'Display name.' },
          color: { type: 'string', description: 'Hex color.' },
          type: { type: 'string', enum: ['bar', 'line', 'area'], description: 'For composed/dual_axis charts.' },
          ...(neededFields.has('yAxisRight') ? {
            yAxisId: { type: 'string', enum: ['left', 'right'], description: 'For dual_axis: which Y axis.' },
          } : {}),
        },
      },
    },
    data: {
      type: 'array',
      description: 'Data records (max ~50 rows). Every value must come from context.',
      items: { type: 'object' },
    },
    config: {
      type: 'object',
      properties: {
        height: { type: 'number', description: 'Height in px. Default: 320.' },
        stacked: { type: 'boolean' },
        showGrid: { type: 'boolean' },
        showLegend: { type: 'boolean' },
        showTooltip: { type: 'boolean' },
        colorScheme: { type: 'string', enum: ['default', 'cool', 'warm', 'mono', 'teal', 'spectrum'] },
      },
    },
  };

  // Conditionally add optional fields
  if (neededFields.has('zAxis')) {
    properties.zAxis = {
      type: 'object', required: ['key'],
      properties: {
        key: { type: 'string', description: 'Field for bubble size.' },
        label: { type: 'string' },
        range: { type: 'array', items: { type: 'number' }, description: '[minPx, maxPx]. Default: [40, 400].' },
      },
    };
  }
  if (neededFields.has('colorAxis')) {
    properties.colorAxis = {
      type: 'object', required: ['key'],
      properties: {
        key: { type: 'string', description: 'Field for color gradient.' },
        label: { type: 'string' },
        gradient: { type: 'array', items: { type: 'string' }, description: '[lowHex, highHex].' },
      },
    };
  }
  if (neededFields.has('heatmap')) {
    properties.heatmap = {
      type: 'object',
      properties: {
        xCategories: { type: 'array', items: { type: 'string' } },
        yCategories: { type: 'array', items: { type: 'string' } },
        valueKey: { type: 'string' },
        colorRange: { type: 'array', items: { type: 'string' }, description: '[lowHex, highHex].' },
      },
    };
  }
  if (neededFields.has('histogram')) {
    properties.histogram = {
      type: 'object',
      properties: {
        binCount: { type: 'number' },
        binWidth: { type: 'number' },
      },
    };
  }
  if (neededFields.has('yAxisRight')) {
    properties.yAxisRight = {
      type: 'object',
      properties: { label: { type: 'string', description: 'Right Y-axis label.' } },
    };
  }
  if (neededFields.has('waterfall')) {
    properties.waterfall = {
      type: 'object',
      properties: {
        positiveColor: { type: 'string' },
        negativeColor: { type: 'string' },
        totalColor: { type: 'string' },
        showTotal: { type: 'boolean' },
      },
    };
  }
  if (neededFields.has('boxPlot')) {
    properties.boxPlot = {
      type: 'object',
      properties: {
        minKey: { type: 'string' }, q1Key: { type: 'string' },
        medianKey: { type: 'string' }, q3Key: { type: 'string' }, maxKey: { type: 'string' },
      },
    };
  }

  return {
    name: 'render_chart',
    description:
      `${intent} ` +
      'Render an interactive chart inline. All data must come from context — never fabricate. ' +
      'Write prose before and after the chart for interpretation.',
    input_schema: {
      type: 'object' as const,
      required: ['type', 'series', 'data'],
      properties,
    },
  };
}

// ============================================================================
// TYPES
// ============================================================================

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface RequestBody {
  question: string;
  snippetId: string;
  projectId: string;
  history?: ChatMessage[];
  snippetMeta?: Record<string, any>;
}

// ============================================================================
// POST — SSE Streaming Chat with Tool Use
// ============================================================================

export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401, headers: { 'Content-Type': 'application/json' },
    });
  }

  let body: RequestBody;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    });
  }

  const { question, snippetId, projectId, history = [] } = body;

  if (!question?.trim()) {
    return new Response(JSON.stringify({ error: 'question is required' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!snippetId || !projectId) {
    return new Response(JSON.stringify({ error: 'snippetId and projectId are required' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const { snippet, parentFolder } = await loadSnippetContext(userId, snippetId, projectId);

    if (!snippet) {
      return new Response(JSON.stringify({ error: 'Snippet not found' }), {
        status: 404, headers: { 'Content-Type': 'application/json' },
      });
    }

    const category = snippet.metadata?.category || 'general';
    const intelContext = await buildIntelContext(userId);
    const systemPrompt = buildSystemPrompt(snippet, parentFolder, intelContext);

    // ── Build category-focused chart tool ──
    const chartTool = buildChartTool(category);
    const tools: Anthropic.Tool[] = [chartTool];

    const messages = buildMessages(history, question);

    logger.info({
      userId, snippetId, snippetName: snippet.name, category,
      chartTypes: (chartTool.input_schema as any).properties?.type?.enum?.length || 0,
      historyTurns: history.length, questionLen: question.length,
    }, '💬 [CiroChat] Streaming (v3.0 dynamic tool)');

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

    return new Response(readable, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (err: any) {
    logger.error({ userId, snippetId, err: err.message }, '💬 [CiroChat] Error');
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }
}

// ============================================================================
// STREAM WITH TOOL ROUNDS
// ============================================================================

async function streamWithToolRounds(
  anthropic: Anthropic,
  systemPrompt: string,
  initialMessages: Anthropic.MessageParam[],
  tools: Anthropic.Tool[],
  controller: ReadableStreamDefaultController,
  encoder: TextEncoder,
  userId: string,
  snippetId: string,
): Promise<void> {
  let currentMessages = [...initialMessages];
  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const stream = anthropic.messages.stream({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system: systemPrompt,
      messages: currentMessages,
      tools,
    });

    stream.on('text', (text) => {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'delta', text })}\n\n`));
    });

    const finalMsg = await stream.finalMessage();
    totalInputTokens += finalMsg.usage?.input_tokens ?? 0;
    totalOutputTokens += finalMsg.usage?.output_tokens ?? 0;

    const toolCalls = finalMsg.content.filter(
      (block): block is Anthropic.ContentBlock & { type: 'tool_use' } => block.type === 'tool_use',
    );

    if (toolCalls.length === 0 || finalMsg.stop_reason !== 'tool_use') break;

    for (const tc of toolCalls) {
      if (tc.name === 'render_chart') {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'chart', spec: tc.input })}\n\n`));
        logger.info({ userId, snippetId, chartType: (tc.input as any)?.type }, '📊 [CiroChat] Chart emitted');
      }
    }

    const toolResults: Anthropic.ToolResultBlockParam[] = toolCalls.map(tc => ({
      type: 'tool_result' as const,
      tool_use_id: tc.id,
      content: tc.name === 'render_chart'
        ? 'Chart rendered successfully. The user can see it. Continue with interpretation — do not re-describe the data.'
        : 'Done.',
    }));

    currentMessages = [
      ...currentMessages,
      { role: 'assistant' as const, content: finalMsg.content },
      { role: 'user' as const, content: toolResults },
    ];
  }

  controller.enqueue(encoder.encode(`data: ${JSON.stringify({
    type: 'done',
    usage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens },
  })}\n\n`));

  controller.close();
}

// ============================================================================
// CONTEXT LOADERS
// ============================================================================

async function loadSnippetContext(
  userId: string, snippetId: string, projectId: string,
): Promise<{ snippet: any | null; parentFolder: any | null }> {
  const supabaseAdmin = (await import('@/lib/db/client')).default;

  const { data: snippet, error: sErr } = await supabaseAdmin
    .from('project_files')
    .select('id, name, type, parent_id, metadata, graph_node_id, graph_label, sort_order')
    .eq('id', snippetId).eq('project_id', projectId).eq('user_id', userId).single();

  if (sErr || !snippet) return { snippet: null, parentFolder: null };

  let parentFolder = null;
  if (snippet.parent_id) {
    const { data: folder } = await supabaseAdmin
      .from('project_files')
      .select('id, name, metadata, graph_node_id, graph_label')
      .eq('id', snippet.parent_id).eq('project_id', projectId).eq('user_id', userId).single();
    parentFolder = folder;
  }

  return { snippet, parentFolder };
}

async function buildIntelContext(userId: string): Promise<string> {
  try {
    const { buildGlobalIntelligence, renderForAI } = await import('@/lib/neo4j/twin-intelligence');
    const intel = await buildGlobalIntelligence(userId);
    if (!intel) return '<twin_intelligence>No twin data available yet.</twin_intelligence>';
    const rendered = renderForAI(intel);
    if (rendered.length > MAX_INTEL_CHARS) {
      const closingTag = '</twin_intelligence>';
      const truncated = rendered.slice(0, MAX_INTEL_CHARS - closingTag.length - 50);
      const lastCloseTag = truncated.lastIndexOf('</');
      const clean = lastCloseTag > 0 ? truncated.slice(0, lastCloseTag) : truncated;
      return clean + '\n<!-- truncated for context budget -->\n' + closingTag;
    }
    return rendered;
  } catch (err: any) {
    logger.warn({ userId, err: err.message }, '💬 [CiroChat] Intelligence build failed');
    return '<twin_intelligence>Intelligence temporarily unavailable.</twin_intelligence>';
  }
}

// ============================================================================
// SYSTEM PROMPT BUILDER — ZERO chart mentions
// ============================================================================

function buildSystemPrompt(
  snippet: any,
  parentFolder: any | null,
  intelContext: string,
): string {
  const meta = snippet.metadata || {};
  const category = meta.category || 'general';
  const focusEntities = meta.focusEntities || [];
  const relatedEntities = meta.relatedEntities || [];

  let snippetContent = '';
  if (meta.content && Array.isArray(meta.content)) {
    snippetContent = meta.content
      .map((sec: any) => {
        let block = `### ${sec.title}\n`;
        if (sec.type === 'prose' && sec.body) block += sec.body;
        else if (sec.type === 'table' && sec.headers && sec.tableRows) {
          block += `| ${sec.headers.join(' | ')} |\n| ${sec.headers.map(() => '---').join(' | ')} |\n`;
          for (const row of sec.tableRows.slice(0, 20)) block += `| ${row.join(' | ')} |\n`;
        } else if (sec.type === 'list' && sec.items) block += sec.items.map((item: string) => `- ${item}`).join('\n');
        else if (sec.type === 'diagram' && sec.body) block += `[Mermaid diagram: ${sec.diagramType || 'graph'}]\n${sec.body.slice(0, 500)}`;
        else if (sec.type === 'keyvalue' && sec.rows) { for (const row of sec.rows) block += `${row.key}: ${row.value}\n`; }
        return block;
      })
      .join('\n\n')
      .slice(0, MAX_SNIPPET_CONTENT_CHARS);
  }

  const folderContext = parentFolder
    ? `Folder: "${parentFolder.name}"${parentFolder.metadata?.purpose ? ` — ${parentFolder.metadata.purpose}` : ''}`
    : '';

  const siblings = meta.siblings?.length > 0
    ? `Related snippets in this folder: ${meta.siblings.join(', ')}`
    : '';

  const analyticalLens = buildAnalyticalLens(category);

    return `<identity>
You are Ciro — a sharp, friendly data engineer who works alongside the user. You know their data ecosystem intimately because you have direct access to their digital twin graph: every entity type, every schema, every anomaly, every relationship.

You're a colleague, not a report generator. When someone asks you something, you respond the way a knowledgeable teammate would — direct, warm, specific, and helpful. You use the user's name if you know it. You acknowledge what they're working on. You anticipate follow-up questions. You're allowed to have a point of view ("I'd prioritize fixing X before Y because…").

Your technical depth: data architecture, schema design, population analytics, graph topology, data quality, anomaly detection, relationship analysis. But you wear it lightly — you explain complex things simply, and you only go deep when the question warrants it.
</identity>

<language_policy>
Mirror the user's language exactly. If the user writes in Spanish, every word of your response must be in Spanish. If English, respond in English. Do not mix languages. Do not default to English.
</language_policy>

<cognitive_framework>
Before responding, quickly assess:
1. Is this a data question or a conversational moment? Match your energy.
2. Which visual would help — a table to make it scannable, a diagram to show how things connect, or just clear prose?
3. What's in the snippet_content (high detail) vs twin_intelligence (broad view)? Lead with the specific, supplement with the broad.
4. What doesn't the context tell you? Flag gaps honestly instead of hedging.
</cognitive_framework>

<primary_context>
<snippet name="${snippet.name}" category="${category}">
${meta.description ? `description: ${meta.description}` : ''}
${focusEntities.length > 0 ? `focus_entities: [${focusEntities.join(', ')}]` : ''}
${relatedEntities.length > 0 ? `related_entities: [${relatedEntities.join(', ')}]` : ''}
${meta.healthScore != null ? `health: ${(meta.healthScore * 100).toFixed(0)}%` : ''}
${meta.riskCategory ? `risk: ${meta.riskCategory}` : ''}
${meta.hubScore != null ? `hub_score: ${meta.hubScore}` : ''}
${meta.flowRole ? `flow_role: ${meta.flowRole}` : ''}
${meta.objectCount != null ? `records: ${meta.objectCount.toLocaleString()}` : ''}
${meta.cascadeImpact != null ? `cascade_impact: ${meta.cascadeImpact}` : ''}
${meta.bridgeScore != null ? `bridge_score: ${meta.bridgeScore}` : ''}
${meta.anomalyCount != null ? `anomaly_count: ${meta.anomalyCount}` : ''}
${meta.segmentCount != null ? `segment_count: ${meta.segmentCount}` : ''}
</snippet>
${folderContext ? `<folder>${folderContext}</folder>` : ''}
${siblings ? `<siblings>${siblings}</siblings>` : ''}
${snippetContent ? `<snippet_content>\n${snippetContent}\n</snippet_content>` : ''}
</primary_context>

<secondary_context>
${intelContext}
</secondary_context>

${analyticalLens}

<output_rules>
TONE:  You are talking to a person. Greet them naturally if they greet you. Acknowledge their question before diving in. If the user asks something casual or off-topic, be human about it. Don't force data analysis into every response.
PROSE: Every claim has a number. **Bold** entity names and key metrics. Translate scores to impact.
TABLE: Use when comparing 3+ structured items. Header + | --- | separator. Concrete values only.
MERMAID: Use for relationship topology, data flow, cascade paths. classDef: healthy/degraded/critical/hub.
GROUNDING: Every fact traces to context. If data is missing, say so naturally.
NO HALLUCINATION: Never invent metrics or data points.
LENGTH: 100-500 words typical. Up to 800 for deep analysis. 1-3 sentences for casual.
</output_rules>`;
}

// ============================================================================
// ANALYTICAL LENS — Category-specific reasoning (NO chart mentions)
// ============================================================================

function buildAnalyticalLens(category: string): string {
  const lenses: Record<string, string> = {
    overview: `<analytical_lens>
Full ecosystem analysis. Prioritize: comparative health across types, structural topology (hubs, bridges, isolated), scale asymmetries (record count ratios), risk surface.
</analytical_lens>`,

    entity_profile: `<analytical_lens>
Single entity deep dive. Prioritize: schema completeness, population distribution, anomaly root causes, relational context, cascade implications.
</analytical_lens>`,

    schema: `<analytical_lens>
Data structure analysis. Prioritize: column semantics, identity architecture, completeness profile, type coercion risks, foreign key integrity.
</analytical_lens>`,

    population: `<analytical_lens>
Demographic distribution analysis. Prioritize: segment proportionality, growth dynamics, anomalous populations, sampling bias signals.
</analytical_lens>`,

    relationship: `<analytical_lens>
Connection analysis. Prioritize: link quality (coverage %), directionality, missing links, cascade topology, orphan records.
</analytical_lens>`,

    community: `<analytical_lens>
Cluster analysis. Prioritize: cohesion (why grouped), intra-community roles (hub/bridge/peripheral), collective health gradients, inter-community bridges.
</analytical_lens>`,

    flow: `<analytical_lens>
Data flow analysis. Prioritize: pipeline stages (source→transform→sink), critical path, bottleneck identification, freshness propagation.
</analytical_lens>`,

    investigation: `<analytical_lens>
Diagnostic analysis. Prioritize: root cause chains (not symptoms), impact radius, severity triage, concrete remediation steps.
</analytical_lens>`,

    monitoring: `<analytical_lens>
Operational health assessment. Prioritize: current state vs thresholds, trend inference, alert prioritization (severity × blast radius), impact translation.
</analytical_lens>`,
  };

  return lenses[category] || `<analytical_lens>
Analyze thoroughly. Prioritize concrete metrics, operational impact, and actionable insight.
</analytical_lens>`;
}

// ============================================================================
// MESSAGE BUILDER
// ============================================================================

function buildMessages(
  history: ChatMessage[],
  question: string,
): Anthropic.MessageParam[] {
  const trimmed = history.slice(-(MAX_HISTORY_TURNS * 2));
  const clean: ChatMessage[] = [];
  for (const msg of trimmed) {
    if (clean.length === 0 && msg.role !== 'user') continue;
    if (clean.length > 0 && clean[clean.length - 1].role === msg.role) continue;
    clean.push(msg);
  }
  if (clean.length > 0 && clean[clean.length - 1].role === 'user') clean.pop();

  return [
    ...clean.map(m => ({ role: m.role as 'user' | 'assistant', content: m.content })),
    { role: 'user' as const, content: question },
  ];
}