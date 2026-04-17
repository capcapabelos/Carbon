// app/api/integrations/orquestador/github/getFile/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

import { requirePermission } from '@/lib/graphs/auth';
const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;


  const { data: creds } = await supabase.from('user_credentials').select('encrypted_data').eq('created_by', userId).eq('service_type', 'github').single();
  if (!creds?.encrypted_data?.accessToken) return NextResponse.json({ status: 'error', message: 'GitHub credentials not configured' }, { status: 401 });

  const { owner, repository, path, ref } = await req.json();
  if (!owner || !repository || !path) return NextResponse.json({ status: 'error', message: 'Missing: owner, repository, path' }, { status: 400 });

  const url = `https://api.github.com/repos/${owner}/${repository}/contents/${path}${ref ? `?ref=${ref}` : ''}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${creds.encrypted_data.accessToken}`, Accept: 'application/vnd.github.v3+json' } });
  const data = await res.json();
  if (!res.ok) return NextResponse.json({ status: 'error', message: data.message }, { status: 500 });

  const content = data.content ? Buffer.from(data.content, 'base64').toString('utf-8') : '';
  return NextResponse.json({ status: 'success', message: `File: ${path}`, data: { name: data.name, path: data.path, sha: data.sha, content, html_url: data.html_url } });
}
