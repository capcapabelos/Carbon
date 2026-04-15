// app/api/studio/export/route.ts — v2.0 (workspace migration)
/**
 * Training Export API — Generate and save artifacts to the run's output folder
 *
 * POST /api/studio/export
 *   Body: { trainingRunId, artifactType, language? }
 *   artifactType: 'jsonl' | 'metrics' | 'prompt' | 'snippet'
 *   language: 'curl' | 'python' | 'node' (only for snippet)
 *
 * Flow:
 *   1. Read the training run's metadata from project_files (RLS-scoped)
 *   2. Read the output_folder (projectId + folderId) from metadata
 *   3. Generate the artifact content based on artifactType
 *   4. Save as a new project_file inside the output folder
 *   5. Return the saved file record
 *
 * v2.0: Clerk Organizations + RLS
 *   - Auth via requirePermission; userId/workspaceId come from the Clerk session.
 *   - project_files + training_pairs accessed through supabaseRLS.
 *   - INSERTs on project_files stamp workspace_id + created_by.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// ─── Types ────────────────────────────────────────────────────────────────────

type ArtifactType = 'jsonl' | 'metrics' | 'prompt' | 'snippet';
type SnippetLang = 'curl' | 'python' | 'node';

interface ExportRequest {
  trainingRunId: string;
  artifactType: ArtifactType;
  language?: SnippetLang;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getModelId(meta: any): string {
  return (
    meta?.training_job?.fineTunedModelId ||
    meta?.metrics?.fine_tuned_model_id ||
    'unknown-model'
  );
}

function getSystemPrompt(meta: any): string {
  if (meta?.purposes?.length) {
    for (const p of meta.purposes) {
      if (p.system_prompt || p.systemPrompt) return p.system_prompt || p.systemPrompt;
    }
    for (const p of meta.purposes) {
      if (p.description) return p.description;
    }
  }
  return 'You are a helpful assistant.';
}

function getProviderEndpoint(provider?: string): string {
  switch (provider) {
    case 'openai': return 'https://api.openai.com/v1/chat/completions';
    case 'together': return 'https://api.together.xyz/v1/chat/completions';
    case 'google': return 'https://generativelanguage.googleapis.com/v1beta/models';
    default: return 'https://api.openai.com/v1/chat/completions';
  }
}

function getEnvVarName(provider?: string): string {
  switch (provider) {
    case 'openai': return 'OPENAI_API_KEY';
    case 'together': return 'TOGETHER_API_KEY';
    case 'google': return 'GOOGLE_API_KEY';
    default: return 'API_KEY';
  }
}

// ─── Artifact generators ──────────────────────────────────────────────────────

async function generateJsonlContent(trainingRunId: string): Promise<string> {
  const { data, error } = await supabaseRLS
    .from('training_pairs')
    .select('messages')
    .eq('training_run_id', trainingRunId)
    .eq('status', 'active')
    .order('pair_index');

  if (error) throw new Error(`Failed to fetch pairs: ${error.message}`);

  return (data || [])
    .map(row => JSON.stringify({ messages: row.messages }))
    .join('\n');
}

function generateMetricsContent(meta: any, runName: string): string {
  return JSON.stringify({
    model_id: getModelId(meta),
    run_name: runName,
    base_model: meta.base_model,
    provider: meta.provider,
    training_loss: meta.metrics?.training_loss || meta.training_job?.metrics?.trainingLoss,
    validation_loss: meta.metrics?.validation_loss || meta.training_job?.metrics?.validationLoss,
    total_pairs: meta.metrics?.total_pairs || meta.training_job?.pairCount,
    total_tokens: meta.metrics?.total_tokens || meta.training_job?.estimatedTokens,
    avg_quality: meta.metrics?.avg_quality,
    epochs: meta.config?.epochs,
    learning_rate: meta.config?.learning_rate,
    batch_size: meta.config?.batch_size,
    cost_usd: meta.training_job?.costEstimate,
    started_at: meta.training_job?.startedAt || meta.started_at,
    completed_at: meta.training_job?.completedAt || meta.completed_at,
    external_job_id: meta.training_job?.externalJobId,
    exported_at: new Date().toISOString(),
  }, null, 2);
}

function generateSnippetContent(meta: any, lang: SnippetLang): string {
  const modelId = getModelId(meta);
  const sysPrompt = getSystemPrompt(meta);
  const endpoint = getProviderEndpoint(meta.provider);
  const envVar = getEnvVarName(meta.provider);

  if (lang === 'curl') {
    return `#!/bin/bash
# Fine-tuned model inference — ${modelId}
# Provider: ${meta.provider || 'openai'}

curl ${endpoint} \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer \$${envVar}" \\
  -d '{
    "model": "${modelId}",
    "messages": [
      {"role": "system", "content": "${sysPrompt.slice(0, 200).replace(/"/g, '\\"')}"},
      {"role": "user", "content": "Your prompt here"}
    ],
    "temperature": 0.7,
    "max_tokens": 2048
  }'
`;
  }

  if (lang === 'python') {
    return `"""
Fine-tuned model inference — ${modelId}
Provider: ${meta.provider || 'openai'}
"""

import os
from openai import OpenAI

client = OpenAI(
    api_key=os.environ["${envVar}"],${meta.provider === 'together' ? '\n    base_url="https://api.together.xyz/v1",' : ''}
)

response = client.chat.completions.create(
    model="${modelId}",
    messages=[
        {"role": "system", "content": """${sysPrompt.slice(0, 300)}"""},
        {"role": "user", "content": "Your prompt here"},
    ],
    temperature=0.7,
    max_tokens=2048,
)

print(response.choices[0].message.content)
`;
  }

  // node
  return `/**
 * Fine-tuned model inference — ${modelId}
 * Provider: ${meta.provider || 'openai'}
 */

import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.${envVar},${meta.provider === 'together' ? '\n  baseURL: "https://api.together.xyz/v1",' : ''}
});

const response = await client.chat.completions.create({
  model: "${modelId}",
  messages: [
    { role: "system", content: \`${sysPrompt.slice(0, 300)}\` },
    { role: "user", content: "Your prompt here" },
  ],
  temperature: 0.7,
  max_tokens: 2048,
});

console.log(response.choices[0].message.content);
`;
}

// ─── File naming ──────────────────────────────────────────────────────────────

function getFileName(runName: string, artifactType: ArtifactType, lang?: SnippetLang): string {
  const safe = runName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50);
  switch (artifactType) {
    case 'jsonl': return `${safe}_training_data.jsonl`;
    case 'metrics': return `${safe}_metrics.json`;
    case 'prompt': return `${safe}_system_prompt.txt`;
    case 'snippet': {
      const ext = lang === 'curl' ? 'sh' : lang === 'python' ? 'py' : 'js';
      return `${safe}_snippet.${ext}`;
    }
  }
}

function getMimeType(artifactType: ArtifactType, lang?: SnippetLang): string {
  switch (artifactType) {
    case 'jsonl': return 'application/jsonl';
    case 'metrics': return 'application/json';
    case 'prompt': return 'text/plain';
    case 'snippet': {
      if (lang === 'python') return 'text/x-python';
      if (lang === 'node') return 'application/javascript';
      return 'text/x-shellscript';
    }
  }
}

// ─── POST handler ─────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  try {
    const body: ExportRequest = await req.json();
    const { trainingRunId, artifactType, language = 'curl' } = body;

    // ── Validation ──
    if (!trainingRunId || !artifactType) {
      return NextResponse.json(
        { error: 'trainingRunId and artifactType required' },
        { status: 400 }
      );
    }

    const validTypes: ArtifactType[] = ['jsonl', 'metrics', 'prompt', 'snippet'];
    if (!validTypes.includes(artifactType)) {
      return NextResponse.json(
        { error: `Invalid artifactType. Must be: ${validTypes.join(', ')}` },
        { status: 400 }
      );
    }

    // ── Fetch the training run (RLS-scoped) ──
    const { data: run, error: runErr } = await supabaseRLS
      .from('project_files')
      .select('id, name, metadata')
      .eq('id', trainingRunId)
      .eq('type', 'training_run')
      .single();

    if (runErr || !run) {
      return NextResponse.json({ error: 'Training run not found' }, { status: 404 });
    }

    const meta = run.metadata || {};
    const outputFolder = meta.output_folder;

    if (!outputFolder?.projectId || !outputFolder?.folderId) {
      return NextResponse.json(
        { error: 'Training run has no output folder configured' },
        { status: 400 }
      );
    }

    // ── Generate artifact content ──
    let content: string;
    switch (artifactType) {
      case 'jsonl':
        content = await generateJsonlContent(trainingRunId);
        break;
      case 'metrics':
        content = generateMetricsContent(meta, run.name);
        break;
      case 'prompt':
        content = getSystemPrompt(meta);
        break;
      case 'snippet':
        content = generateSnippetContent(meta, language);
        break;
    }

    // ── Check for existing artifact with same name (upsert logic) ──
    const fileName = getFileName(run.name, artifactType, language);

    const { data: existing } = await supabaseRLS
      .from('project_files')
      .select('id')
      .eq('parent_id', outputFolder.folderId)
      .eq('name', fileName)
      .eq('trash_status', 'active')
      .maybeSingle();

    if (existing) {
      // Update existing artifact
      const { data: updated, error: updateErr } = await supabaseRLS
        .from('project_files')
        .update({
          metadata: {
            artifact_type: artifactType,
            training_run_id: trainingRunId,
            content,
            language: artifactType === 'snippet' ? language : undefined,
            model_id: getModelId(meta),
            provider: meta.provider,
            generated_at: new Date().toISOString(),
          },
          mime_type: getMimeType(artifactType, language),
          size_bytes: Buffer.byteLength(content, 'utf8'),
        })
        .eq('id', existing.id)
        .select()
        .single();

      if (updateErr) {
        return NextResponse.json({ error: updateErr.message }, { status: 500 });
      }

      return NextResponse.json({
        file: updated,
        action: 'updated',
        fileName,
        folderPath: outputFolder.folderPath,
      });
    }

    // ── Create new artifact file ──
    const { data: file, error: fileErr } = await supabaseRLS
      .from('project_files')
      .insert({
        project_id: outputFolder.projectId,
        workspace_id: workspaceId,
        created_by: userId,
        parent_id: outputFolder.folderId,
        name: fileName,
        type: 'file',
        mime_type: getMimeType(artifactType, language),
        size_bytes: Buffer.byteLength(content, 'utf8'),
        metadata: {
          artifact_type: artifactType,
          training_run_id: trainingRunId,
          content,
          language: artifactType === 'snippet' ? language : undefined,
          model_id: getModelId(meta),
          provider: meta.provider,
          generated_at: new Date().toISOString(),
        },
      })
      .select()
      .single();

    if (fileErr) {
      return NextResponse.json({ error: fileErr.message }, { status: 500 });
    }

    return NextResponse.json({
      file,
      action: 'created',
      fileName,
      folderPath: outputFolder.folderPath,
    }, { status: 201 });

  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[Export API]', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
