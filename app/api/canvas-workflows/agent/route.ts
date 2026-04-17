// app/api/canvas-workflows/agent/route.ts
// ═══════════════════════════════════════════════════════════════════════════════
// Canvas Agent API — Inference endpoint for fine-tuned canvas agents.
//
// Accepts conversation messages + canvas state, injects agent system prompt,
// calls the provider, and returns the structured AgentResponse.
//
// Reuses the same key resolution + provider routing from /api/studio/playground.
// ═══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { getRedisConnection } from '@/lib/queues/redis';
import crypto from 'crypto';
import { requirePermission } from '@/lib/graphs/auth';
import type { AgentRequest, AgentCanvasState } from '@/lib/canvas/agent/agent-protocol.types';

// ─── Provider Endpoints ───────────────────────────────────────────────────────

const PROVIDER_ENDPOINTS: Record<string, string> = {
  openai: 'https://api.openai.com/v1/chat/completions',
  together: 'https://api.together.xyz/v1/chat/completions',
};

function buildVertexUrl(modelId: string): string {
  if (modelId.startsWith('projects/')) {
    return `https://us-central1-aiplatform.googleapis.com/v1/${modelId}:generateContent`;
  }
  return `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`;
}

// ─── Model Display Name Resolution (v4 compat) ──────────────────────────────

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

// ─── Redis API Key Resolution (same as playground) ───────────────────────────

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

async function resolveApiKey(body: AgentRequest): Promise<string | null> {
  if (body.apiKey) return body.apiKey;
  if (body.trainingRunId) {
    try {
      const redis = getRedisConnection();
      const encrypted = await redis.get(`${API_KEY_PREFIX}${body.trainingRunId}`);
      if (encrypted) return decryptApiKey(encrypted);
    } catch { /* fallthrough */ }
  }
  return null;
}

// ─── Canvas State → Context Message ──────────────────────────────────────────
// Converts the current canvas state into a context block that the model receives
// so it knows what already exists on the canvas before making decisions.

function buildCanvasContext(canvasState: AgentCanvasState): string {
  const lines: string[] = [
    '=== CURRENT CANVAS STATE ===',
    '',
    `Active Sheet: ${canvasState.activeSheetId}`,
    `Nodes on active sheet: ${canvasState.nodes.length}`,
    '',
  ];

  // Summarize existing nodes
  if (canvasState.nodes.length > 0) {
    lines.push('Existing nodes:');
    for (const node of canvasState.nodes) {
      const params = node.data.parameters
        ? ` | params: ${JSON.stringify(node.data.parameters).slice(0, 120)}`
        : '';
      lines.push(
        `  - [${node.id}] ${node.data.label} (${node.data.nodeName}) at (${node.position.x}, ${node.position.y})${params}`
      );
    }
    lines.push('');
  }

  // Summarize connections
  const connectionEntries = Object.entries(canvasState.connections);
  if (connectionEntries.length > 0) {
    lines.push('Existing connections:');
    for (const [sourceId, outputs] of connectionEntries) {
      for (const [outputType, targets] of Object.entries(outputs)) {
        for (const targetGroup of targets) {
          for (const target of targetGroup) {
            lines.push(`  ${sourceId} —[${outputType}]→ ${target.node}`);
          }
        }
      }
    }
    lines.push('');
  }

  // Summarize project sheets
  if (canvasState.projectSheets.length > 0) {
    lines.push('Project sheets:');
    for (const sheet of canvasState.projectSheets) {
      const desc = sheet.description ? ` — ${sheet.description}` : '';
      const active = sheet.id === canvasState.activeSheetId ? ' (ACTIVE)' : '';
      lines.push(`  - [${sheet.id}] "${sheet.name}" (${sheet.nodeCount} nodes)${desc}${active}`);
    }
    lines.push('');
  }

  lines.push('=== END CANVAS STATE ===');
  return lines.join('\n');
}

// ─── Response Format Directive ───────────────────────────────────────────────
// Appended to the system prompt to enforce structured JSON output.

const RESPONSE_FORMAT_DIRECTIVE = `

=== RESPONSE FORMAT ===
You MUST respond with valid JSON only. No markdown, no code fences, no extra text.

Schema:
{
  "thinking": "Your reasoning about what to do and why (shown to user in collaborative mode)",
  "actions": [
    {
      "action": "upsert_nodes",
      "params": {
        "sheetId": "optional-sheet-id-or-omit-for-active",
        "nodes": [
          {
            "id": "unique_node_id",
            "type": "n8nNode",
            "position": { "x": 100, "y": 200 },
            "data": {
              "label": "Human Readable Name",
              "nodeName": "technicalNodeName",
              "icon": "optional-icon-name",
              "description": "What this node does",
              "parameters": {},
              "inputs": [{ "type": "main", "index": 0 }],
              "outputs": [{ "type": "main", "index": 0 }]
            }
          }
        ],
        "connections": {
          "source_node_id": {
            "main": [[{ "node": "target_node_id", "type": "main", "index": 0 }]]
          }
        }
      }
    },
    {
      "action": "create_sheet",
      "params": {
        "name": "Sheet Name",
        "description": "What this sheet does",
        "nodes": [],
        "connections": {}
      }
    },
    {
      "action": "remove_nodes",
      "params": {
        "nodeIds": ["node_id_to_remove"]
      }
    },
    {
      "action": "message",
      "params": {
        "text": "A message to show the user"
      }
    }
  ]
}

Rules:
- Always include "thinking" to explain your reasoning
- Use "upsert_nodes" to add or modify nodes on the active (or specified) sheet
- Use "create_sheet" when a workflow logically belongs on a separate canvas
- Use "message" for questions, status updates, or explanations without canvas changes
- Node IDs must be unique strings (use descriptive snake_case like "sap_bseg_query")
- Position nodes with ~300px horizontal spacing and ~200px vertical spacing for readability
- All nodes must have type: "n8nNode"
- Connection output types: main, ai_agent, ai_chain, ai_document, ai_embedding, ai_languageModel, ai_memory, ai_outputParser, ai_retriever, ai_textSplitter, ai_tool, ai_vectorStore
- Handle IDs follow format: "inputs/{type}/{index}" and "outputs/{type}/{index}"
=== END RESPONSE FORMAT ===`;

// ─── Gemini Format Conversion ────────────────────────────────────────────────

function toGeminiFormat(messages: Array<{ role: string; content: string }>) {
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

// ─── Parse Agent Response ────────────────────────────────────────────────────

function parseAgentResponse(raw: string): {
  parsed: import('@/lib/canvas/agent/agent-protocol.types').AgentResponse | null;
  error?: string;
} {
  // Try direct JSON parse first
  let cleaned = raw.trim();

  // Strip markdown code fences if the model wraps in ```json ... ```
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '');
  }

  try {
    const parsed = JSON.parse(cleaned);

    // Validate basic structure
    if (!parsed.actions || !Array.isArray(parsed.actions)) {
      return { parsed: null, error: 'Response missing "actions" array' };
    }

    // Validate each action
    for (const action of parsed.actions) {
      if (!action.action || !action.params) {
        return { parsed: null, error: `Invalid action: missing "action" or "params" field` };
      }
      if (!['upsert_nodes', 'create_sheet', 'remove_nodes', 'message'].includes(action.action)) {
        return { parsed: null, error: `Unknown action type: ${action.action}` };
      }
    }

    return { parsed };
  } catch (e) {
    return { parsed: null, error: `Failed to parse JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// ─── SSE Stream → Full Text Accumulator ──────────────────────────────────────
// Since we apply actions AFTER the response completes, we accumulate the full
// response from the SSE stream and return it.

async function accumulateSSEResponse(upstreamResponse: Response): Promise<string> {
  const decoder = new TextDecoder();
  const reader = upstreamResponse.body?.getReader();
  if (!reader) throw new Error('No response body');

  let buffer = '';
  let accumulated = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (line.startsWith('data: ')) {
        const data = line.slice(6).trim();
        if (data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data);
          const token = parsed.choices?.[0]?.delta?.content || '';
          accumulated += token;
        } catch { /* skip malformed chunks */ }
      }
    }
  }

  return accumulated;
}

// ─── POST Handler ─────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  // Workspace-gate the agent — it spends customer API credits and must
  // not be callable anonymously. 'write' because it produces canvas
  // actions the user is expected to apply.
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  try {
    const body: AgentRequest = await req.json();
    const {
      messages,
      modelId,
      provider,
      systemPrompt,
      canvasState,
      temperature = 0.4,       // Lower temp for structured output
      maxTokens = 8192,        // Larger — agent generates full workflows
    } = body;

    // ── Resolve API key ─────────────────────────────────────────────────────
    const apiKey = await resolveApiKey(body);

    console.log('[Canvas Agent POST]', {
      modelId,
      provider,
      mode: body.mode,
      hasCanvasState: !!canvasState,
      activeNodes: canvasState?.nodes.length ?? 0,
      projectSheets: canvasState?.projectSheets.length ?? 0,
      messageCount: messages?.length,
      resolvedKey: apiKey ? 'yes' : 'NO',
    });

    // ── Validation ──────────────────────────────────────────────────────────
    if (!messages?.length) {
      return NextResponse.json({ error: 'Messages array is required' }, { status: 400 });
    }
    if (!modelId) {
      return NextResponse.json({ error: 'Model ID is required' }, { status: 400 });
    }
    if (!apiKey) {
      return NextResponse.json(
        { error: 'No API key available. The training run key may have expired. Please reconfigure.' },
        { status: 400 }
      );
    }
    if (!['openai', 'google', 'together'].includes(provider)) {
      return NextResponse.json({ error: `Unsupported provider: ${provider}` }, { status: 400 });
    }

    const resolvedModelId = MODEL_DISPLAY_TO_API[modelId] || modelId;

    // ── Build message array for the model ───────────────────────────────────
    // 1. System prompt (from purpose, with response format appended)
    // 2. Canvas context (current state of the canvas)
    // 3. Conversation history (user + assistant messages)

    const fullSystemPrompt = systemPrompt + RESPONSE_FORMAT_DIRECTIVE;

    const modelMessages: Array<{ role: string; content: string }> = [
      { role: 'system', content: fullSystemPrompt },
    ];

    // Inject canvas state as a system-level context message
    if (canvasState) {
      const canvasContext = buildCanvasContext(canvasState);
      modelMessages.push({
        role: 'system',
        content: canvasContext,
      });
    }

    // Add conversation history
    for (const msg of messages) {
      modelMessages.push({ role: msg.role, content: msg.content });
    }

    // ── Route to provider ───────────────────────────────────────────────────

    let rawResponse: string;

    if (provider === 'google') {
      // Vertex / Gemini — JSON response (no streaming)
      const url = buildVertexUrl(resolvedModelId);
      const geminiBody = {
        ...toGeminiFormat(modelMessages),
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
          // Encourage JSON output
          responseMimeType: 'application/json',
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
      rawResponse = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';

    } else {
      // OpenAI / Together — use SSE streaming, accumulate full response
      const endpoint = PROVIDER_ENDPOINTS[provider];
      const requestBody = {
        model: resolvedModelId,
        messages: modelMessages,
        temperature,
        max_tokens: maxTokens,
        stream: true,
        // For OpenAI: request JSON mode if supported
        ...(provider === 'openai' ? { response_format: { type: 'json_object' } } : {}),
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

      rawResponse = await accumulateSSEResponse(res);
    }

    // ── Parse structured response ───────────────────────────────────────────

    console.log('[Canvas Agent] Raw response length:', rawResponse.length);

    const { parsed, error: parseError } = parseAgentResponse(rawResponse);

    if (!parsed) {
      console.error('[Canvas Agent] Parse error:', parseError);
      console.error('[Canvas Agent] Raw response (first 500 chars):', rawResponse.slice(0, 500));

      // Return the raw text as a message action so the user still sees something
      return NextResponse.json({
        success: true,
        response: {
          thinking: 'I generated a response but it was not in the expected structured format.',
          actions: [{
            action: 'message' as const,
            params: { text: rawResponse || 'No response generated.' },
          }],
        },
        raw: rawResponse,
        parseError,
      });
    }

    return NextResponse.json({
      success: true,
      response: parsed,
    });

  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[Canvas Agent API]', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
