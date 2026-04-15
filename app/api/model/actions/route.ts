// ═══════════════════════════════════════════════════════════════════
// app/api/model/actions/route.ts — v2.0 (workspace migration)
// ═══════════════════════════════════════════════════════════════════
// API endpoint for Action Type directives.
//
// v2.0: Clerk Organizations + RLS (Phase 1.3)
//   - `userId` is no longer read from the query string or body; it
//     comes from `requirePermission()` which validates the Clerk
//     session + workspace membership.
//   - Object type context (object_types, object_type_properties,
//     link_types, objects) is read via `supabaseRLS` — RLS filters
//     by workspace automatically, so explicit `user_id` / `created_by`
//     filters are dropped.
//   - `action_types` remains on `supabaseAdmin` because its tenancy
//     column (legacy `user_id TEXT`) has not been migrated to the
//     workspace model yet. Row isolation is enforced by explicit
//     `.eq('user_id', userId)` filters derived from the verified ctx.
//
// Actions:
//   GET  ?action=list&objectTypeId=...
//     → Returns saved action types for this object type
//
//   POST { action: 'chat', objectTypeId, messages }
//     → Sends conversation to Claude Sonnet 4.5 with full object type
//       context. AI helps user define operational directives.
//
//   POST { action: 'save-directive', objectTypeId, directive }
//     → Persists an accepted directive to action_types table
//
//   DELETE ?id=...
//     → Deletes a specific action type directive
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/db/client';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import Anthropic from '@anthropic-ai/sdk';

// ============================================================================
// CONFIG
// ============================================================================

const AI_MODEL = 'claude-sonnet-4-5-20250514';
const MAX_TOKENS = 4_096;

// ============================================================================
// GET — List action types
// ============================================================================

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  const { searchParams } = new URL(req.url);
  const objectTypeId = searchParams.get('objectTypeId');
  const action = searchParams.get('action') || 'list';

  if (!objectTypeId) {
    return NextResponse.json({ error: 'Missing objectTypeId' }, { status: 400 });
  }

  if (action === 'list') {
    try {
      // action_types: legacy user_id (TEXT) — not yet workspace-migrated.
      // Scope by the verified session userId; use supabaseAdmin because
      // RLS policies on this table are not enabled.
      const { data, error } = await supabaseAdmin
        .from('action_types')
        .select('id, name, intent, status, trigger_conditions, capabilities, data_scope, constraints, created_at, updated_at')
        .eq('user_id', userId)
        .eq('object_type_id', objectTypeId)
        .order('created_at', { ascending: false });

      if (error) {
        console.warn('[actions/route] List error:', error.message);
        return NextResponse.json({ directives: [] });
      }

      return NextResponse.json({
        directives: (data || []).map(d => ({
          id: d.id,
          name: d.name,
          intent: d.intent,
          status: d.status,
          triggerConditions: d.trigger_conditions,
          capabilities: d.capabilities,
          dataScope: d.data_scope,
          constraints: d.constraints,
          createdAt: d.created_at,
          updatedAt: d.updated_at,
        })),
      });
    } catch (err: any) {
      console.error('[actions/route] List error:', err.message);
      return NextResponse.json({ directives: [] });
    }
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}

// ============================================================================
// POST — Chat or save directive
// ============================================================================

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  try {
    const body = await req.json();
    const { action, objectTypeId } = body;

    if (!objectTypeId) {
      return NextResponse.json({ error: 'Missing objectTypeId' }, { status: 400 });
    }

    if (action === 'chat') {
      return handleChat({ userId, objectTypeId, messages: body.messages });
    }

    if (action === 'save-directive') {
      return handleSaveDirective({ userId, objectTypeId, directive: body.directive });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });

  } catch (err: any) {
    console.error('[actions/route] Error:', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// DELETE — Remove a directive
// ============================================================================

export async function DELETE(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');

  if (!id) {
    return NextResponse.json({ error: 'Missing id' }, { status: 400 });
  }

  try {
    const { error } = await supabaseAdmin
      .from('action_types')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) throw error;

    return NextResponse.json({ deleted: true });
  } catch (err: any) {
    console.error('[actions/route] Delete error:', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// CHAT HANDLER
// ============================================================================

async function handleChat(body: {
  userId: string;
  objectTypeId: string;
  messages: Array<{ role: string; content: string }>;
}) {
  const { userId, objectTypeId, messages } = body;

  // ── Load context ──
  const context = await loadObjectTypeContext(objectTypeId);

  if (!context) {
    return NextResponse.json({
      message: 'No pude encontrar este object type. Es posible que haya sido eliminado.',
    });
  }

  // Load existing action types for context
  let existingDirectives: any[] = [];
  try {
    const { data } = await supabaseAdmin
      .from('action_types')
      .select('name, intent, status, trigger_conditions, capabilities, constraints')
      .eq('user_id', userId)
      .eq('object_type_id', objectTypeId);
    existingDirectives = data || [];
  } catch {
    // Table might not exist yet
  }

  // ── Build system prompt ──
  const systemPrompt = buildDirectiveSystemPrompt(context, existingDirectives);

  // ── Call Claude ──
  const anthropic = new Anthropic();

  const aiMessages = messages.map((m: any) => ({
    role: m.role as 'user' | 'assistant',
    content: m.content,
  }));

  const response = await anthropic.messages.create({
    model: AI_MODEL,
    max_tokens: MAX_TOKENS,
    system: systemPrompt,
    messages: aiMessages,
  });

  const textBlock = response.content.find(b => b.type === 'text');
  if (!textBlock || textBlock.type !== 'text') {
    return NextResponse.json({
      message: 'No pude generar una respuesta. Inténtalo de nuevo.',
    });
  }

  const parsed = parseAIResponse(textBlock.text);
  return NextResponse.json(parsed);
}

// ============================================================================
// SAVE DIRECTIVE HANDLER
// ============================================================================

async function handleSaveDirective(body: {
  userId: string;
  objectTypeId: string;
  directive: {
    name: string;
    intent: string;
    triggerConditions: string;
    capabilities: string[];
    dataScope: string;
    constraints: string;
  };
}) {
  const { userId, objectTypeId, directive } = body;

  try {
    const { data, error } = await supabaseAdmin
      .from('action_types')
      .insert({
        user_id: userId,
        object_type_id: objectTypeId,
        name: directive.name,
        intent: directive.intent,
        trigger_conditions: {
          description: directive.triggerConditions || '',
        },
        capabilities: directive.capabilities || [],
        data_scope: {
          description: directive.dataScope || '',
        },
        constraints: {
          description: directive.constraints || '',
        },
        status: 'draft',
        created_via: 'conversation',
      })
      .select('id')
      .single();

    if (error) {
      console.error('[actions/route] Save error:', error.message, error.code);
      return NextResponse.json({
        saved: false,
        error: error.code === '42P01'
          ? 'La tabla action_types no existe todavía. Ejecuta la migración primero.'
          : error.message,
      }, { status: 500 });
    }

    return NextResponse.json({ saved: true, directiveId: data?.id });

  } catch (err: any) {
    console.error('[actions/route] Failed to save directive:', err.message);
    return NextResponse.json({ saved: false, error: err.message }, { status: 500 });
  }
}

// ============================================================================
// CONTEXT LOADING
// ============================================================================

interface ObjectTypeContext {
  name: string;
  pluralName: string;
  description: string;
  properties: Array<{
    columnName: string;
    displayName: string;
    dataType: string;
    role: string | null;
  }>;
  linkTypes: Array<{
    name: string;
    displayName: string;
    sourceTypeName: string;
    targetTypeName: string;
  }>;
  objectCount: number;
  sampleObjects: Array<{
    name: string;
    properties: Record<string, any>;
  }>;
}

async function loadObjectTypeContext(
  objectTypeId: string,
): Promise<ObjectTypeContext | null> {
  // Load object type — RLS scopes to caller's workspace.
  const { data: ot, error: otErr } = await supabaseRLS
    .from('object_types')
    .select('name, plural_name, description')
    .eq('id', objectTypeId)
    .single();

  if (otErr || !ot) return null;

  // Load properties — cascade tenancy via object_types RLS.
  const { data: props } = await supabaseRLS
    .from('object_type_properties')
    .select('column_name, display_name, data_type, role')
    .eq('object_type_id', objectTypeId)
    .order('sort_order', { ascending: true });

  // Load link types — RLS-scoped.
  const { data: linksRaw } = await supabaseRLS
    .from('link_types')
    .select('name, display_name, source_type_id, target_type_id')
    .or(`source_type_id.eq.${objectTypeId},target_type_id.eq.${objectTypeId}`);

  // Resolve type names for links
  const linkTypes: ObjectTypeContext['linkTypes'] = [];
  if (linksRaw && linksRaw.length > 0) {
    const typeIds = new Set<string>();
    for (const l of linksRaw) {
      typeIds.add(l.source_type_id);
      typeIds.add(l.target_type_id);
    }

    const { data: typeNames } = await supabaseRLS
      .from('object_types')
      .select('id, name')
      .in('id', Array.from(typeIds));

    const nameMap = new Map((typeNames || []).map((t: any) => [t.id, t.name]));

    for (const l of linksRaw) {
      linkTypes.push({
        name: l.name,
        displayName: l.display_name || l.name,
        sourceTypeName: nameMap.get(l.source_type_id) || '',
        targetTypeName: nameMap.get(l.target_type_id) || '',
      });
    }
  }

  // Count objects — RLS-scoped.
  const { count } = await supabaseRLS
    .from('objects')
    .select('id', { count: 'exact', head: true })
    .eq('object_type_id', objectTypeId)
    .eq('status', 'active');

  // Sample objects — RLS-scoped.
  const { data: samples } = await supabaseRLS
    .from('objects')
    .select('name, properties')
    .eq('object_type_id', objectTypeId)
    .eq('status', 'active')
    .limit(5);

  return {
    name: ot.name,
    pluralName: ot.plural_name || `${ot.name}s`,
    description: ot.description || '',
    properties: (props || []).map((p: any) => ({
      columnName: p.column_name,
      displayName: p.display_name,
      dataType: p.data_type,
      role: p.role,
    })),
    linkTypes,
    objectCount: count || 0,
    sampleObjects: (samples || []).map((s: any) => ({
      name: s.name,
      properties: s.properties || {},
    })),
  };
}

// ============================================================================
// SYSTEM PROMPT
// ============================================================================

function buildDirectiveSystemPrompt(
  context: ObjectTypeContext,
  existingDirectives: any[],
): string {
  const propList = context.properties
    .filter(p => p.role !== 'primary')
    .map(p => `  - ${p.displayName} (${p.dataType})${p.role === 'title' ? ' [title]' : ''}`)
    .join('\n');

  const linkList = context.linkTypes.length > 0
    ? context.linkTypes.map(l => `  - ${l.sourceTypeName} → ${l.displayName} → ${l.targetTypeName}`).join('\n')
    : '  (none defined)';

  const sampleList = context.sampleObjects.length > 0
    ? context.sampleObjects.map(s => `  - "${s.name}"`).join('\n')
    : '  (no objects yet)';

  const directiveList = existingDirectives.length > 0
    ? existingDirectives.map(d => `  - "${d.name}" (${d.status}): ${d.intent}`).join('\n')
    : '  (none yet — this is the first configuration)';

  return `You are an Action Types configuration assistant for a business intelligence platform.

Your role is to help the user define OPERATIONAL DIRECTIVES — rules that tell the system what to do with their data. You are configuring the "${context.name}" object type.

## Object Type Context

**${context.name}** (${context.pluralName})
${context.description || 'No description provided.'}

**Properties:**
${propList || '  (no properties)'}

**Relationships:**
${linkList}

**${context.objectCount} objects** in the system.
Sample objects:
${sampleList}

## Existing Action Types
${directiveList}

## Your Mission

Help the user define action type directives. Each directive describes:
1. **What** the system should do (intent)
2. **When** it should trigger (conditions on data)
3. **How** it should act (which capabilities to use)
4. **What limits** apply (constraints)

## Available Capabilities (categories)
- **Communication**: Send emails, Slack messages, SMS, push notifications
- **Task management**: Create tasks in Asana, Jira, Trello, Monday, Linear
- **Data operations**: Update objects, create new objects, modify properties, bulk updates
- **Alerts & monitoring**: Trigger alerts based on thresholds, anomalies, patterns, SLA breaches
- **Scheduling**: Set reminders, schedule follow-ups, recurring checks, calendar events
- **Analytics**: Generate reports, compute aggregations, trend detection, forecasting
- **External APIs**: Call any of 250+ integrated services (CRM, ERP, payment, shipping, etc.)
- **In-suite scripts**: Run custom logic, validate conditions, transform data, execute Python/JS
- **Document generation**: Create PDFs, spreadsheets, invoices, contracts from templates
- **Webhooks**: Trigger external webhooks with structured payloads

## Response Format

Respond conversationally. When the user describes something they want, help them refine it.
Match the user's language — if they write in Spanish, respond in Spanish. If English, in English.

When you have enough clarity to propose a concrete directive, include it in your response as a JSON block wrapped in <directive> tags:

<directive>
{
  "name": "Short descriptive name",
  "intent": "What this directive accomplishes",
  "triggerConditions": "When this should activate — be specific about conditions",
  "capabilities": ["Email", "Slack", "Update object"],
  "dataScope": "What objects, properties, and relationships it reads/uses",
  "constraints": "Limits, approval requirements, frequency caps, budgets"
}
</directive>

Guidelines:
- Be conversational and helpful, not robotic
- Ask clarifying questions when the user's intent is vague
- Suggest improvements or edge cases the user might not have considered
- Reference specific properties and relationships from the schema above
- One directive per proposal — don't bundle multiple behaviors
- Keep names short and action-oriented (e.g. "Follow up on stale leads")
- When proposing, explain WHY you structured it that way
- If the user accepts, confirm and move on. If they want changes, iterate.

Do NOT:
- Generate CRUD actions (create/modify/delete) — those are handled internally by the platform
- Propose anything without understanding what the user actually wants
- Be overly technical about implementation — focus on the WHAT and WHEN, not the HOW
- Repeat the full directive structure in conversational text — the card handles that`;
}

// ============================================================================
// RESPONSE PARSING
// ============================================================================

function parseAIResponse(text: string): {
  message: string;
  directive?: {
    name: string;
    intent: string;
    triggerConditions: string;
    capabilities: string[];
    dataScope: string;
    constraints: string;
    status: 'proposed';
  } | null;
} {
  const directiveMatch = text.match(/<directive>\s*([\s\S]*?)\s*<\/directive>/);

  let directive = null;
  let message = text;

  if (directiveMatch) {
    message = text
      .replace(/<directive>[\s\S]*?<\/directive>/, '')
      .trim();

    try {
      const parsed = JSON.parse(directiveMatch[1]);
      directive = {
        name: parsed.name || 'Unnamed directive',
        intent: parsed.intent || '',
        triggerConditions: parsed.triggerConditions || parsed.trigger_conditions || '',
        capabilities: Array.isArray(parsed.capabilities) ? parsed.capabilities : [],
        dataScope: parsed.dataScope || parsed.data_scope || '',
        constraints: parsed.constraints || '',
        status: 'proposed' as const,
      };
    } catch {
      message = text.replace(/<\/?directive>/g, '');
    }
  }

  return { message, directive };
}
