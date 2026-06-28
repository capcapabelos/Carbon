// app/api/integrations/restapi/webhooks/[id]/run/route.ts
// REST API source — execute a webhook NOW (synchronous), so the UI gets the HTTP
// status back immediately. Loads the webhook + the source credential, fires the
// request through the shared restapi adapter (auth + SSRF guard), and records the
// run in `restapi_webhook_executions`. The async/triggered path uses the
// restapi-webhooks worker against the same adapter.

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { executeWebhook } from '@/lib/workers/adapters/restapi-adapter';

export async function POST(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;
  const { id } = await context.params;

  // Webhook (RLS guarantees it's in the caller's workspace).
  const { data: webhook, error: whErr } = await supabaseRLS
    .from('restapi_webhooks')
    .select('*')
    .eq('id', id)
    .single();
  if (whErr || !webhook) return NextResponse.json({ error: 'Webhook not found' }, { status: 404 });

  // Pre-create the execution row (running). We keep its id to finalise below.
  const { data: exec } = await supabaseRLS
    .from('restapi_webhook_executions')
    .insert({
      webhook_id: id,
      workspace_id: workspaceId,
      status: 'running',
      request_method: webhook.method,
      triggered_by: userId,
      started_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  const execId = exec?.id as string | undefined;

  const finalise = async (patch: Record<string, any>) => {
    if (execId) await supabaseRLS.from('restapi_webhook_executions').update({ ...patch, finished_at: new Date().toISOString() }).eq('id', execId);
  };

  // Decrypt the source credential (domains + their auth).
  const credRes = await loadServiceCredentials(webhook.credential_id, 'restapi');
  if (!credRes.ok) {
    await finalise({ status: 'failed', error_message: credRes.error });
    return NextResponse.json({ error: credRes.error }, { status: credRes.status });
  }

  try {
    const result = await executeWebhook(credRes.credentials, webhook);
    await finalise({
      status: result.ok ? 'succeeded' : 'failed',
      response_status: result.status,
      response_body: result.body,
      duration_ms: result.durationMs,
      request_url: result.requestUrl,
      request_method: result.requestMethod,
      error_message: result.ok ? null : `HTTP ${result.status}`,
    });
    await supabaseRLS.from('restapi_webhooks').update({ last_status: result.status, last_run_at: new Date().toISOString() }).eq('id', id);

    return NextResponse.json({
      status: result.status,
      ok: result.ok,
      durationMs: result.durationMs,
      body: result.body.slice(0, 2000),
    });
  } catch (e: any) {
    const message = e?.message || 'Execution failed';
    await finalise({ status: 'failed', error_message: message });
    // 502 — the webhook target / config failed, not our API.
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
