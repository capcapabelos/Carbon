// app/api/integrations/restapi/webhooks/route.ts
// REST API source — webhook collection. GET lists the webhooks for a credential;
// POST creates one. Both run under the caller's RLS (workspace-scoped).

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { supabaseRLS } from '@/lib/db/supabase-rls';

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'TRACE', 'PATCH']);

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId = new URL(request.url).searchParams.get('credentialId');
  if (!credentialId) return NextResponse.json({ webhooks: [] });

  const { data, error } = await supabaseRLS
    .from('restapi_webhooks')
    .select('*')
    .eq('credential_id', credentialId)
    .order('created_at', { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ webhooks: data || [] });
}

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const body = await request.json().catch(() => ({}));
  const { credentialId, name, description, method, domainUrl, path, headers, config } = body;
  const reqBody = body.body;

  if (!credentialId || !String(name || '').trim() || !String(domainUrl || '').trim()) {
    return NextResponse.json({ error: 'credentialId, name and domain are required' }, { status: 400 });
  }
  const m = String(method || 'POST').toUpperCase();

  const { data, error } = await supabaseRLS
    .from('restapi_webhooks')
    .insert({
      workspace_id: workspaceId,
      credential_id: credentialId,
      created_by: userId,
      name: String(name).trim(),
      description: description ? String(description).trim() : null,
      method: METHODS.has(m) ? m : 'POST',
      domain_url: String(domainUrl).trim(),
      path: String(path || '').trim(),
      headers: headers && typeof headers === 'object' && !Array.isArray(headers) ? headers : {},
      body: reqBody ? String(reqBody) : null,
      config: config && typeof config === 'object' && !Array.isArray(config) ? config : {},
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ webhook: data });
}
