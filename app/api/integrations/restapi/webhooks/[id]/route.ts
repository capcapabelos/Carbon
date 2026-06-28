// app/api/integrations/restapi/webhooks/[id]/route.ts
// REST API source — single webhook. DELETE removes it (RLS-scoped; cascade drops
// its executions). PATCH updates editable fields.

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { supabaseRLS } from '@/lib/db/supabase-rls';

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'TRACE', 'PATCH']);

export async function DELETE(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { id } = await context.params;

  const { error } = await supabaseRLS.from('restapi_webhooks').delete().eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { id } = await context.params;

  const body = await request.json().catch(() => ({}));
  const patch: Record<string, any> = {};
  if (typeof body.name === 'string') patch.name = body.name.trim();
  if (typeof body.method === 'string') { const m = body.method.toUpperCase(); if (METHODS.has(m)) patch.method = m; }
  if (typeof body.domainUrl === 'string') patch.domain_url = body.domainUrl.trim();
  if (typeof body.path === 'string') patch.path = body.path.trim();
  if (body.headers && typeof body.headers === 'object' && !Array.isArray(body.headers)) patch.headers = body.headers;
  if ('body' in body) patch.body = body.body ? String(body.body) : null;

  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });

  const { data, error } = await supabaseRLS.from('restapi_webhooks').update(patch).eq('id', id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ webhook: data });
}
