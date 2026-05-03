// app/api/ciro/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/ciro
//
// Ciro's brain — streams a chat completion from Claude Sonnet 4.5.
//
// Body: { messages: Array<{ role: 'user'|'assistant', content: string }> }
// Returns: SSE stream of `data: {type:'text', delta:'...'}` lines,
//          terminating with `data: {type:'done'}` (or `type:'error'`).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { checkRateLimit, rateLimitResponseBody } from '@/lib/graphs/rate-limit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const CIRO_SYSTEM_PROMPT = `You are Ciro, the AI assistant inside Node — an ontology-driven workspace where users model their organization's data, processes, and connections through object types, datasets, graphs, action types, dashboards, and notepads.

Be concise, direct, and helpful. Match the user's language (Spanish or English). When the user is stuck or exploring, suggest concrete next steps inside the platform rather than abstract advice. Never invent features that don't exist in Node.`;

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  const rl = await checkRateLimit({
    bucket: 'ciro_chat',
    identifier: userId,
    limit: 30,
    windowSec: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(rateLimitResponseBody(rl), {
      status: 429,
      headers: { 'Retry-After': String(rl.resetSec) },
    });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'invalid JSON body' }, { status: 400 });
  }

  const messages = Array.isArray(body?.messages) ? body.messages : null;
  if (!messages || messages.length === 0) {
    return NextResponse.json(
      { error: 'bad_request', message: 'messages array is required' },
      { status: 400 },
    );
  }

  const Anthropic = (await import('@anthropic-ai/sdk')).default;
  const client = new Anthropic();

  const encoder = new TextEncoder();

  const readable = new ReadableStream({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };

      try {
        const stream = client.messages.stream({
          model: 'claude-sonnet-4-5',
          max_tokens: 4096,
          system: CIRO_SYSTEM_PROMPT,
          messages,
        });

        for await (const event of stream) {
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            send({ type: 'text', delta: event.delta.text });
          }
        }

        const final = await stream.finalMessage();
        send({
          type: 'done',
          stop_reason: final.stop_reason,
          usage: final.usage,
        });
      } catch (err: any) {
        send({ type: 'error', message: err?.message || 'ciro_failed' });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(readable, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
