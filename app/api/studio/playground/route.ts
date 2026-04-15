// app/api/studio/playground/route.ts — v2 (workspace migration)
//
// v2: Clerk Organizations — auth via requirePermission('write'). No DB
// writes; only Redis reads for cached API keys. The permission gate
// ensures only authenticated workspace members can invoke completions.

import { NextRequest, NextResponse } from 'next/server';
import { getRedisConnection } from '@/lib/queues/redis';
import { requirePermission } from '@/lib/graphs/auth';
import crypto from 'crypto';

// ─── Types ────────────────────────────────────────────────────────────────────

interface PlaygroundRequest {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  modelId: string;         // fine-tuned model ID (or base model API string)
  provider: 'openai' | 'google' | 'together';
  trainingRunId?: string;  // used to retrieve cached API key from Redis
  apiKey?: string;         // optional — if not provided, resolved from Redis
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
}

// ─── Provider Endpoints ───────────────────────────────────────────────────────

const PROVIDER_ENDPOINTS: Record<string, string> = {
  openai: 'https://api.openai.com/v1/chat/completions',
  together: 'https://api.together.xyz/v1/chat/completions',
  // Vertex uses a dynamic URL based on project/location/endpoint
};

function buildVertexUrl(modelId: string): string {
  // Vertex fine-tuned model IDs: projects/X/locations/Y/endpoints/Z
  // For Gemini models, use the generateContent endpoint
  if (modelId.startsWith('projects/')) {
    return `https://us-central1-aiplatform.googleapis.com/v1/${modelId}:generateContent`;
  }
  // Base Gemini models
  return `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`;
}

// ─── Transform messages for Vertex/Gemini format ─────────────────────────────

function toGeminiFormat(messages: PlaygroundRequest['messages']) {
  const systemInstruction = messages.find(m => m.role === 'system');
  const conversationMessages = messages.filter(m => m.role !== 'system');

  return {
    ...(systemInstruction
      ? { systemInstruction: { parts: [{ text: systemInstruction.content }] } }
      : {}),
    contents: conversationMessages.map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    })),
  };
}

// ─── Stream helpers ───────────────────────────────────────────────────────────

function createSSEStream(
  upstreamResponse: Response,
  provider: string
): ReadableStream {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  return new ReadableStream({
    async start(controller) {
      const reader = upstreamResponse.body?.getReader();
      if (!reader) {
        controller.enqueue(encoder.encode(`data: {"error":"No response body"}\n\n`));
        controller.close();
        return;
      }

      let buffer = '';

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (provider === 'openai' || provider === 'together') {
              // OpenAI/Together SSE format — pass through
              if (line.startsWith('data: ')) {
                const data = line.slice(6).trim();
                if (data === '[DONE]') {
                  controller.enqueue(encoder.encode('data: [DONE]\n\n'));
                  continue;
                }
                try {
                  const parsed = JSON.parse(data);
                  const token = parsed.choices?.[0]?.delta?.content || '';
                  if (token) {
                    controller.enqueue(
                      encoder.encode(`data: ${JSON.stringify({ token })}\n\n`)
                    );
                  }
                } catch {
                  // Skip malformed chunks
                }
              }
            }
          }
        }
      } catch (err) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ error: String(err) })}\n\n`)
        );
      } finally {
        controller.close();
      }
    },
  });
}

// ─── Redis API Key Resolution ─────────────────────────────────────────────────

const API_KEY_PREFIX = 'training-key:';

function getEncryptionKey(): Buffer {
  const secret = process.env.TRAINING_KEY_SECRET || process.env.NEXTAUTH_SECRET || 'default-dev-key-change-in-prod';
  return crypto.createHash('sha256').update(secret).digest();
}

function decryptApiKey(encryptedStr: string): string {
  const key = getEncryptionKey();
  const parts = encryptedStr.split(':');
  if (parts.length !== 3) throw new Error('Invalid encrypted key format');
  const iv = Buffer.from(parts[0], 'base64');
  const authTag = Buffer.from(parts[1], 'base64');
  const encrypted = Buffer.from(parts[2], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

async function resolveApiKey(body: PlaygroundRequest): Promise<string | null> {
  // 1. Explicit key in body takes priority
  if (body.apiKey) return body.apiKey;
  // 2. Try to retrieve from Redis cache
  if (body.trainingRunId) {
    try {
      const redis = getRedisConnection();
      const encrypted = await redis.get(`${API_KEY_PREFIX}${body.trainingRunId}`);
      if (encrypted) return decryptApiKey(encrypted);
    } catch { /* fallthrough */ }
  }
  return null;
}

// ─── POST handler ─────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  try {
    const body: PlaygroundRequest = await req.json();
    const {
      messages,
      modelId,
      provider,
      temperature = 0.7,
      maxTokens = 2048,
      stream = true,
    } = body;

    // ── Resolve API key (body or Redis cache) ───────────────────────────────
    const apiKey = await resolveApiKey(body);

    console.log('[Playground POST]', {
      modelId,
      provider,
      hasApiKeyInBody: !!body.apiKey,
      hasTrainingRunId: !!body.trainingRunId,
      resolvedKey: apiKey ? 'yes' : 'NO',
      messageCount: messages?.length,
    });

    // ── Validation ──────────────────────────────────────────────────────────
    if (!messages?.length) {
      return NextResponse.json({ error: 'Messages array is required' }, { status: 400 });
    }
    if (!modelId) {
      return NextResponse.json({ error: 'Model ID is required' }, { status: 400 });
    }
    if (!apiKey) {
      return NextResponse.json({ error: 'No API key available. Please configure your API key.' }, { status: 400 });
    }
    if (!['openai', 'google', 'together'].includes(provider)) {
      return NextResponse.json({ error: `Unsupported provider: ${provider}` }, { status: 400 });
    }

    // ── Resolve display name → API string (v4 wizard stored display names) ──
    const MODEL_DISPLAY_TO_API: Record<string, string> = {
      'GPT-4.1 Nano': 'gpt-4.1-nano-2025-04-14',
      'GPT-4.1 Mini': 'gpt-4.1-mini-2025-04-14',
      'GPT-4.1': 'gpt-4.1-2025-04-14',
      'GPT-4o mini': 'gpt-4o-mini-2024-07-18',
      'GPT-4o Mini': 'gpt-4o-mini-2024-07-18',
      'GPT-4o': 'gpt-4o-2024-08-06',
      'Gemini 2.5 Flash Lite': 'gemini-2.5-flash-lite',
      'Gemini 2.5 Flash': 'gemini-2.5-flash',
      'Gemini 2.5 Pro': 'gemini-2.5-pro',
    };
    const resolvedModelId = MODEL_DISPLAY_TO_API[modelId] || modelId;

    // ── Route to provider ───────────────────────────────────────────────────

    if (provider === 'google') {
      // Vertex / Gemini — does NOT use SSE, returns JSON (or streamGenerateContent)
      const url = buildVertexUrl(resolvedModelId);
      const geminiBody = {
        ...toGeminiFormat(messages),
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
        },
      };

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(geminiBody),
      });

      if (!res.ok) {
        const errText = await res.text();
        return NextResponse.json(
          { error: `Vertex API error (${res.status}): ${errText}` },
          { status: res.status }
        );
      }

      const data = await res.json();
      const text =
        data?.candidates?.[0]?.content?.parts?.[0]?.text || '';

      return NextResponse.json({ content: text });
    }

    // OpenAI / Together — OpenAI-compatible API
    const endpoint = PROVIDER_ENDPOINTS[provider];
    const requestBody = {
      model: resolvedModelId,
      messages,
      temperature,
      max_tokens: maxTokens,
      stream,
    };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
    });

    if (!res.ok) {
      const errText = await res.text();
      return NextResponse.json(
        { error: `${provider} API error (${res.status}): ${errText}` },
        { status: res.status }
      );
    }

    if (stream) {
      const sseStream = createSSEStream(res, provider);
      return new Response(sseStream, {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        },
      });
    }

    // Non-streaming fallback
    const data = await res.json();
    const content = data.choices?.[0]?.message?.content || '';
    return NextResponse.json({ content });

  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[Playground API]', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
