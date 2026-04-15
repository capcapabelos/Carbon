// app/api/studio/purpose/route.ts — v2.1 (workspace migration)
/**
 * Studio Purpose Engine — Capa 2
 *
 * POST /api/studio/purpose
 *   Body: { digest, baseModel, modelType, provider }
 *   → Calls LLM with the compact digest (~2-4KB)
 *   → Returns structured purpose suggestions as JSON
 *
 * GET /api/studio/purpose?trainingRunId=Y
 *   → Returns purposes for a training run from training_purposes table
 *
 * PUT /api/studio/purpose
 *   Body: { purposeId, updates: { title?, system_prompt?, input_template?, output_format?, task_type? } }
 *   → Update a single purpose (for human editing)
 *   → Persists to training_purposes table
 *   → Syncs changes back to project_files metadata
 *
 * POST /api/studio/purpose (action=persist)
 *   Body: { action: 'persist', trainingRunId, purposes: [...] }
 *   → Bulk insert purposes into training_purposes table
 *   → Called once when training run is created
 *
 * v2.1: Clerk Organizations + RLS
 *   - Auth via requirePermission('view'|'write'); no more `?userId=` / body.userId.
 *   - training_purposes + project_files accessed via supabaseRLS — tenancy
 *     enforced by Postgres RLS. Column `user_id` on training_purposes was
 *     renamed to `created_by`; INSERTs also set `workspace_id`.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// ============================================================================
// TYPES
// ============================================================================

interface PurposeSuggestion {
  id: string;
  title: string;
  description: string;
  taskType: 'classification' | 'extraction' | 'generation' | 'question-answering' | 'summarization' | 'regression' | 'anomaly-detection' | 'recommendation';
  systemPrompt: string;
  inputTemplate: string;
  outputFormat: string;
  relevantSources: string[];
  estimatedExamples: number;
  confidence: number;
  tags: string[];
}

interface PurposeResponse {
  purposes: PurposeSuggestion[];
  globalContext: string;
  suggestedEpochs: number;
  dataQualityNotes: string[];
}

// ============================================================================
// GET — Fetch purposes for a training run
// ============================================================================

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  const sp = request.nextUrl.searchParams;
  const trainingRunId = sp.get('trainingRunId');

  if (!trainingRunId) {
    return NextResponse.json({ error: 'trainingRunId required' }, { status: 400 });
  }

  // Try training_purposes table first — RLS scopes to the active workspace.
  const { data: tablePurposes, error } = await supabaseRLS
    .from('training_purposes')
    .select('*')
    .eq('training_run_id', trainingRunId)
    .order('sort_order', { ascending: true });

  if (!error && tablePurposes && tablePurposes.length > 0) {
    return NextResponse.json({ purposes: tablePurposes, source: 'table' });
  }

  // Fallback: read from project_files metadata (RLS enforces visibility).
  const { data: run } = await supabaseRLS
    .from('project_files')
    .select('metadata')
    .eq('id', trainingRunId)
    .single();

  const metaPurposes = run?.metadata?.purposes || [];

  return NextResponse.json({
    purposes: metaPurposes.map((p: any, i: number) => ({
      id: p.id || `purpose_${i}`,
      training_run_id: trainingRunId,
      created_by: userId,
      title: p.title || '',
      description: p.description || '',
      task_type: p.taskType || p.task_type || 'generation',
      system_prompt: p.systemPrompt || p.system_prompt || '',
      input_template: p.inputTemplate || p.input_template || '',
      output_format: p.outputFormat || p.output_format || '',
      relevant_sources: p.relevantSources || p.relevant_sources || [],
      estimated_examples: p.estimatedExamples || p.estimated_examples || 0,
      confidence: p.confidence || 0,
      tags: p.tags || [],
      source: p.source || 'auto',
      selected: true,
      sort_order: i,
    })),
    source: 'metadata_fallback',
  });
}

// ============================================================================
// PUT — Update a single purpose
// ============================================================================

export async function PUT(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { purposeId, trainingRunId, updates } = body;

  if (!purposeId || !updates) {
    return NextResponse.json({ error: 'purposeId and updates required' }, { status: 400 });
  }

  // Allowed fields for update
  const allowed = [
    'title', 'description', 'task_type', 'system_prompt',
    'input_template', 'output_format', 'relevant_sources',
    'estimated_examples', 'confidence', 'tags', 'selected', 'sort_order',
  ];

  const safe: Record<string, any> = {};
  for (const key of allowed) {
    if (updates[key] !== undefined) safe[key] = updates[key];
  }
  safe.updated_at = new Date().toISOString();

  if (Object.keys(safe).length <= 1) { // only updated_at
    return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
  }

  // Check if the purpose exists in training_purposes table (RLS-scoped).
  const { data: existing } = await supabaseRLS
    .from('training_purposes')
    .select('id')
    .eq('id', purposeId)
    .single();

  if (existing) {
    // Update in training_purposes table
    const { data, error } = await supabaseRLS
      .from('training_purposes')
      .update(safe)
      .eq('id', purposeId)
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Sync back to project_files metadata
    if (trainingRunId) {
      await syncPurposeToMetadata(trainingRunId, data);
    }

    return NextResponse.json({ purpose: data });
  }

  // Purpose not in table yet — update in project_files metadata directly
  if (!trainingRunId) {
    return NextResponse.json({ error: 'trainingRunId required when purpose not in table' }, { status: 400 });
  }

  const { data: run } = await supabaseRLS
    .from('project_files')
    .select('metadata')
    .eq('id', trainingRunId)
    .single();

  if (!run) {
    return NextResponse.json({ error: 'Training run not found' }, { status: 404 });
  }

  const meta = { ...run.metadata };
  const purposes = meta.purposes || [];
  const idx = purposes.findIndex((p: any) => p.id === purposeId);

  if (idx === -1) {
    return NextResponse.json({ error: 'Purpose not found' }, { status: 404 });
  }

  // Map snake_case updates back to camelCase for metadata
  const camelUpdates: Record<string, any> = {};
  if (safe.title !== undefined) camelUpdates.title = safe.title;
  if (safe.description !== undefined) camelUpdates.description = safe.description;
  if (safe.task_type !== undefined) camelUpdates.taskType = safe.task_type;
  if (safe.system_prompt !== undefined) camelUpdates.systemPrompt = safe.system_prompt;
  if (safe.input_template !== undefined) camelUpdates.inputTemplate = safe.input_template;
  if (safe.output_format !== undefined) camelUpdates.outputFormat = safe.output_format;

  purposes[idx] = { ...purposes[idx], ...camelUpdates };
  meta.purposes = purposes;

  const { error: updateErr } = await supabaseRLS
    .from('project_files')
    .update({ metadata: meta })
    .eq('id', trainingRunId);

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  return NextResponse.json({ purpose: purposes[idx], source: 'metadata' });
}

// ── Helper: sync a purpose record back to project_files metadata ──
async function syncPurposeToMetadata(trainingRunId: string, purpose: any) {
  try {
    const { data: run } = await supabaseRLS
      .from('project_files')
      .select('metadata')
      .eq('id', trainingRunId)
      .single();

    if (!run) return;

    const meta = { ...run.metadata };
    const purposes = meta.purposes || [];
    const idx = purposes.findIndex((p: any) => p.id === purpose.id);

    const synced = {
      id: purpose.id,
      title: purpose.title,
      taskType: purpose.task_type,
      systemPrompt: purpose.system_prompt,
      inputTemplate: purpose.input_template,
      outputFormat: purpose.output_format,
      source: purpose.source,
    };

    if (idx >= 0) {
      purposes[idx] = { ...purposes[idx], ...synced };
    } else {
      purposes.push(synced);
    }

    meta.purposes = purposes;

    await supabaseRLS
      .from('project_files')
      .update({ metadata: meta })
      .eq('id', trainingRunId);
  } catch (err) {
    console.error('[Purpose] Sync to metadata failed:', err);
  }
}

// ============================================================================
// POST — Generate purpose suggestions OR persist purposes to table
// ============================================================================

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // ── Persist mode: save purposes to training_purposes table ──
  if (body.action === 'persist') {
    const { trainingRunId, purposes } = body;

    if (!trainingRunId || !purposes || !Array.isArray(purposes)) {
      return NextResponse.json({ error: 'trainingRunId, purposes[] required' }, { status: 400 });
    }

    // Delete existing purposes for this run (replace all). RLS scopes this.
    await supabaseRLS
      .from('training_purposes')
      .delete()
      .eq('training_run_id', trainingRunId);

    // Insert new purposes — column renamed user_id → created_by, add workspace_id.
    const rows = purposes.map((p: any, i: number) => ({
      id: p.id || undefined, // Let DB generate if not provided
      training_run_id: trainingRunId,
      workspace_id: workspaceId,
      created_by: userId,
      title: p.title || '',
      description: p.description || '',
      task_type: p.taskType || p.task_type || 'generation',
      system_prompt: p.systemPrompt || p.system_prompt || '',
      input_template: p.inputTemplate || p.input_template || '',
      output_format: p.outputFormat || p.output_format || '',
      relevant_sources: p.relevantSources || p.relevant_sources || [],
      estimated_examples: p.estimatedExamples || p.estimated_examples || 0,
      confidence: p.confidence || 0,
      tags: p.tags || [],
      source: p.source || 'auto',
      selected: true,
      sort_order: i,
    }));

    const { data, error } = await supabaseRLS
      .from('training_purposes')
      .insert(rows)
      .select();

    if (error) {
      console.error('[Purpose] Persist error:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      persisted: data?.length || 0,
      purposes: data || [],
    }, { status: 201 });
  }

  // ── Generate mode: call LLM for suggestions ──
  const { digest, baseModel, modelType, provider } = body;

  if (!digest || typeof digest !== 'string') {
    return NextResponse.json({ error: 'digest (string) required' }, { status: 400 });
  }

  if (!baseModel || !modelType) {
    return NextResponse.json({ error: 'baseModel and modelType required' }, { status: 400 });
  }

  const startTime = Date.now();

  try {
    const prompt = buildPurposePrompt(digest, baseModel, modelType, provider || 'unknown');
    const rawResponse = await callLLM(prompt);
    const result = parsePurposeResponse(rawResponse);
    const durationMs = Date.now() - startTime;

    console.log(`[Purpose] Generated ${result.purposes.length} purposes in ${durationMs}ms`);

    return NextResponse.json({
      ...result,
      durationMs,
      generatedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('[Purpose] POST error:', err);
    return NextResponse.json({
      error: err.message,
      hint: 'Ensure ANTHROPIC_API_KEY is set in your environment variables.',
    }, { status: 500 });
  }
}

// ============================================================================
// LLM PROMPT
// ============================================================================

function buildPurposePrompt(
  digest: string,
  baseModel: string,
  modelType: string,
  provider: string,
): string {
  return `You are a senior ML architect designing fine-tuning strategies for production systems.

A user is preparing to fine-tune ${baseModel} (${provider}, ${modelType}) on their proprietary data. Your role is to analyze their data landscape and architect training purposes that unlock the highest value from what their data can teach a model.

Think about this as a data-to-capability mapping exercise. The data digest reveals what the user's domain looks like — its entities, relationships, distributions, quality signals, and semantic structure. Your job is to identify the latent capabilities that fine-tuning could surface.

Consider: what questions could this data answer that a base model cannot? What domain-specific reasoning patterns exist in the relationships between entities? Where do the data distributions suggest classification boundaries, generation opportunities, or extraction targets? What operational workflows could a fine-tuned model automate given this domain topology?

${digest}

Reason through the data topology, then produce a JSON response with this structure:

{
  "purposes": [
    {
      "id": "unique_identifier",
      "title": "operational name for this capability",
      "description": "what this fine-tuned capability does and the business value it creates",
      "taskType": "the ML task category that best describes this",
      "systemPrompt": "the instruction set that will govern this model in production — written as if briefing a domain expert",
      "inputTemplate": "the structure of what goes into each training example, referencing actual fields and entities from the digest",
      "outputFormat": "what the model produces — the shape and semantics of its output",
      "relevantSources": ["which data sources from the digest feed this purpose"],
      "estimatedExamples": approximate_training_pairs_derivable,
      "confidence": data_quality_and_coverage_score_0_to_1,
      "tags": ["domain", "capability", "task"]
    }
  ],
  "globalContext": "a synthesis of the user's data landscape — what domain this is, what the data reveals about their operations, and what makes this data suitable for fine-tuning",
  "suggestedEpochs": optimal_epoch_count_given_data_volume_and_task_complexity,
  "dataQualityNotes": ["observations about data completeness, distribution skews, or preparation recommendations"]
}

Ground every suggestion in the actual names, types, distributions, and relationships present in the digest. The user's data is the source of truth — your suggestions should feel like they were designed by someone who understands their specific domain.

Respond only with valid JSON.`;
}

// ============================================================================
// LLM CALL
// ============================================================================

async function callLLM(prompt: string): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is required for the Purpose Engine.');
  }

  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 4096,
      temperature: 0.7,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(`Anthropic API error (${resp.status}): ${err.error?.message || 'Unknown'}`);
  }

  const data = await resp.json();
  const text = data.content?.[0]?.text || '';

  if (!text) {
    throw new Error('Empty response from Anthropic API');
  }

  return text;
}

// ============================================================================
// PARSE RESPONSE
// ============================================================================

function parsePurposeResponse(raw: string): PurposeResponse {
  let cleaned = raw.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
  }

  try {
    const parsed = JSON.parse(cleaned);

    if (!parsed.purposes || !Array.isArray(parsed.purposes)) {
      throw new Error('Missing purposes array');
    }

    parsed.purposes = parsed.purposes.map((p: any, i: number) => ({
      id: p.id || `purpose_${i + 1}`,
      title: p.title || `Purpose ${i + 1}`,
      description: p.description || '',
      taskType: p.taskType || 'generation',
      systemPrompt: p.systemPrompt || '',
      inputTemplate: p.inputTemplate || '',
      outputFormat: p.outputFormat || '',
      relevantSources: p.relevantSources || [],
      estimatedExamples: p.estimatedExamples || 0,
      confidence: Math.min(1, Math.max(0, p.confidence || 0.5)),
      tags: p.tags || [],
    }));

    return {
      purposes: parsed.purposes,
      globalContext: parsed.globalContext || '',
      suggestedEpochs: parsed.suggestedEpochs || 3,
      dataQualityNotes: parsed.dataQualityNotes || [],
    };
  } catch (err: any) {
    console.error('[Purpose] Failed to parse LLM response:', err.message);

    return {
      purposes: [{
        id: 'purpose_fallback',
        title: 'General Fine-tune',
        description: 'Fine-tune the model on your data to improve domain-specific understanding.',
        taskType: 'generation',
        systemPrompt: 'You are a domain expert assistant trained on the user\'s proprietary data.',
        inputTemplate: 'Given the following data context, answer the user\'s question.',
        outputFormat: 'Provide a detailed, accurate response based on the training data.',
        relevantSources: [],
        estimatedExamples: 100,
        confidence: 0.3,
        tags: ['general', 'domain-adaptation'],
      }],
      globalContext: 'Unable to fully analyze data. Using general-purpose configuration.',
      suggestedEpochs: 3,
      dataQualityNotes: ['Purpose analysis encountered an error. Review configuration manually.'],
    };
  }
}
