// app/api/canvas-workflows/ciro/knowledge/route.ts
// Ciro Knowledge Chat — SSE streaming with Claude Sonnet
// Tools: render_chart, render_map for rich data visualizations
//
// v2.0 — workspace paradigm. project_files is RLS-migrated, so all snippet
// reads go through supabaseRLS and respect workspace boundaries.

import { NextRequest } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// ============================================================================
// TOOLS
// ============================================================================

const TOOLS: Anthropic.Tool[] = [
  {
    name: 'render_chart',
    description: `Render an interactive chart. Use this when the user asks to visualize data, compare metrics, show distributions, or create any kind of chart. Supported types: bar, horizontal_bar, stacked_bar, grouped_bar, line, area, stacked_area, scatter, bubble, pie, donut, radar, composed, dual_axis, heatmap, histogram, waterfall, box.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        type: { type: 'string', description: 'Chart type' },
        title: { type: 'string', description: 'Chart title' },
        subtitle: { type: 'string', description: 'Optional subtitle' },
        xAxis: {
          type: 'object', properties: {
            key: { type: 'string' }, label: { type: 'string' },
          }, required: ['key'],
        },
        yAxis: {
          type: 'object', properties: {
            key: { type: 'string' }, label: { type: 'string' },
          },
        },
        series: {
          type: 'array', items: {
            type: 'object', properties: {
              key: { type: 'string' }, label: { type: 'string' }, color: { type: 'string' },
            }, required: ['key'],
          },
        },
        data: { type: 'array', items: { type: 'object' }, description: 'Array of data records' },
        config: {
          type: 'object', properties: {
            height: { type: 'number' }, stacked: { type: 'boolean' },
            showGrid: { type: 'boolean' }, showLegend: { type: 'boolean' },
          },
        },
      },
      required: ['type', 'series', 'data'],
    },
  },
  {
    name: 'render_map',
    description: `Render an interactive geographic map. Use this when the user asks about locations, spatial data, geographic distribution, or anything map-related. Types: point_map (entities as dots), choropleth (colored regions), geo_heatmap (density).`,
    input_schema: {
      type: 'object' as const,
      properties: {
        type: { type: 'string', enum: ['point_map', 'choropleth', 'geo_heatmap'] },
        title: { type: 'string' },
        points: {
          type: 'array', items: {
            type: 'object', properties: {
              lat: { type: 'number' }, lng: { type: 'number' },
              name: { type: 'string' }, value: { type: 'number' },
              color: { type: 'string' }, size: { type: 'number' },
            }, required: ['lat', 'lng'],
          },
        },
        center: {
          type: 'object', properties: { lat: { type: 'number' }, lng: { type: 'number' } },
        },
        zoom: { type: 'number' },
      },
      required: ['type'],
    },
  },
];

// ============================================================================
// CONTEXT BUILDER — reads snippet + Neo4j data (RLS-scoped)
// ============================================================================

async function buildContext(snippetId: string, projectId: string): Promise<string> {
  const parts: string[] = [];

  // Fetch snippet from Supabase (project_files is RLS-aware)
  try {
    const { data: snippet } = await supabaseRLS
      .from('project_files')
      .select('name, metadata, type')
      .eq('id', snippetId)
      .single();

    if (snippet) {
      parts.push(`# ${snippet.name}\n`);
      const meta = snippet.metadata || {};

      if (meta.description) parts.push(`**Description**: ${meta.description}\n`);

      // Include content sections as structured context
      if (meta.content && Array.isArray(meta.content)) {
        for (const sec of meta.content) {
          parts.push(`## ${sec.title || 'Section'}`);
          if (sec.type === 'table' && sec.headers && sec.tableRows) {
            parts.push(`| ${sec.headers.join(' | ')} |`);
            parts.push(`| ${sec.headers.map(() => '---').join(' | ')} |`);
            for (const row of sec.tableRows) {
              parts.push(`| ${row.join(' | ')} |`);
            }
          } else if (sec.body) {
            parts.push(sec.body);
          } else if (sec.items) {
            for (const item of sec.items) parts.push(`- ${item}`);
          }
          parts.push('');
        }
      }
    }
  } catch {
    // Non-fatal
  }

  // Fetch sibling snippets for broader context
  try {
    const { data: siblings } = await supabaseRLS
      .from('project_files')
      .select('name, metadata')
      .eq('project_id', projectId)
      .eq('type', 'knowledge')
      .neq('id', snippetId)
      .limit(10);

    if (siblings && siblings.length > 0) {
      parts.push('\n# Other entities in this Twin\n');
      for (const s of siblings) {
        const desc = s.metadata?.description || '';
        parts.push(`- **${s.name}**: ${desc}`);
      }
    }
  } catch {
    // Non-fatal
  }

  return parts.join('\n');
}

// ============================================================================
// SYSTEM PROMPT
// ============================================================================

function buildSystemPrompt(context: string): string {
  return `You are Ciro. You live inside the data.

You have full awareness of the user's digital twin — their object types, properties, relationships, instances, and everything the knowledge base contains. This is your world. You know it deeply.

## Twin Knowledge Base

${context}

## How you work

You can do anything the user needs with this data: explain it, analyze it, find patterns, compare entities, suggest improvements, detect anomalies, answer questions, generate visualizations, build narratives, or just have a conversation about it.

When visualizations help, use your tools — render_chart for any kind of chart (bar, line, pie, scatter, heatmap, radar, etc.) and render_map for geographic data. Use real data from the context, not placeholders.

Format your responses with markdown: **bold** for emphasis, tables for comparisons, headers for structure. Match the user's language. Be direct — no filler.`;
}

// ============================================================================
// SSE HELPERS
// ============================================================================

function sseEvent(type: string, payload: Record<string, any>): string {
  return `data: ${JSON.stringify({ type, ...payload })}\n\n`;
}

// ============================================================================
// HANDLER
// ============================================================================

export async function POST(request: NextRequest) {
  // Knowledge chat reads tenant data + spends inference budget → 'write'.
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  let body: any;
  try { body = await request.json(); } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400 });
  }

  const { question, snippetId, projectId, history = [] } = body;

  if (!question || !snippetId || !projectId) {
    return new Response(JSON.stringify({ error: 'question, snippetId, and projectId are required' }), { status: 400 });
  }

  // Build context from the snippet + sibling knowledge (RLS-filtered)
  const context = await buildContext(snippetId, projectId);
  const systemPrompt = buildSystemPrompt(context);

  // Build messages array
  const messages: Anthropic.MessageParam[] = [
    ...history.map((m: any) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
    { role: 'user', content: question },
  ];

  const anthropic = new Anthropic();

  // Stream response
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        let inputTokens = 0;
        let outputTokens = 0;

        // Initial call
        const response = await anthropic.messages.create({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 4096,
          system: systemPrompt,
          messages,
          tools: TOOLS,
          stream: true,
        });

        let fullText = '';
        const toolUseBlocks: any[] = [];

        for await (const event of response) {
          if (event.type === 'content_block_delta') {
            if (event.delta.type === 'text_delta') {
              fullText += event.delta.text;
              controller.enqueue(encoder.encode(sseEvent('delta', { text: event.delta.text })));
            } else if (event.delta.type === 'input_json_delta') {
              // Tool input streaming — accumulate
              const lastBlock = toolUseBlocks[toolUseBlocks.length - 1];
              if (lastBlock) lastBlock.inputJson = (lastBlock.inputJson || '') + event.delta.partial_json;
            }
          } else if (event.type === 'content_block_start') {
            if (event.content_block.type === 'tool_use') {
              toolUseBlocks.push({
                id: event.content_block.id,
                name: event.content_block.name,
                inputJson: '',
              });
            }
          } else if (event.type === 'message_delta') {
            if (event.usage) {
              outputTokens += event.usage.output_tokens || 0;
            }
          } else if (event.type === 'message_start') {
            if (event.message?.usage) {
              inputTokens += event.message.usage.input_tokens || 0;
            }
          }
        }

        // Process tool calls
        for (const block of toolUseBlocks) {
          try {
            const input = JSON.parse(block.inputJson || '{}');

            if (block.name === 'render_chart') {
              controller.enqueue(encoder.encode(sseEvent('chart', { spec: input })));
            } else if (block.name === 'render_map') {
              controller.enqueue(encoder.encode(sseEvent('map', { spec: input })));
            }

            // Send tool result back to Claude for continuation
            const continuation = await anthropic.messages.create({
              model: 'claude-sonnet-4-20250514',
              max_tokens: 2048,
              system: systemPrompt,
              messages: [
                ...messages,
                { role: 'assistant', content: [
                  ...(fullText ? [{ type: 'text' as const, text: fullText }] : []),
                  { type: 'tool_use' as const, id: block.id, name: block.name, input },
                ]},
                { role: 'user', content: [
                  { type: 'tool_result' as const, tool_use_id: block.id, content: 'Rendered successfully. Continue your response.' },
                ]},
              ],
              stream: true,
            });

            for await (const ev of continuation) {
              if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
                controller.enqueue(encoder.encode(sseEvent('delta', { text: ev.delta.text })));
              } else if (ev.type === 'message_delta' && ev.usage) {
                outputTokens += ev.usage.output_tokens || 0;
              } else if (ev.type === 'message_start' && ev.message?.usage) {
                inputTokens += ev.message.usage.input_tokens || 0;
              }
            }
          } catch (toolErr: any) {
            controller.enqueue(encoder.encode(sseEvent('delta', { text: `\n\n*Error processing visualization: ${toolErr.message}*` })));
          }
        }

        controller.enqueue(encoder.encode(sseEvent('done', {
          usage: { inputTokens, outputTokens },
        })));
      } catch (err: any) {
        controller.enqueue(encoder.encode(sseEvent('error', { error: err.message || 'Unknown error' })));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  });
}
