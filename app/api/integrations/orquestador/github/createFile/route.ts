// app/api/integrations/orquestador/github/createFile/route.ts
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

  const { owner, repository, path, content, message, branch } = await req.json();
  if (!owner || !repository || !path || !content || !message) return NextResponse.json({ status: 'error', message: 'Missing: owner, repository, path, content, message' }, { status: 400 });

  const payload: any = { message, content: Buffer.from(content).toString('base64') };
  if (branch) payload.branch = branch;

  const res = await fetch(`https://api.github.com/repos/${owner}/${repository}/contents/${path}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${creds.encrypted_data.accessToken}`, Accept: 'application/vnd.github.v3+json', 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) return NextResponse.json({ status: 'error', message: data.message }, { status: 500 });

  return NextResponse.json({ status: 'success', message: `File created: ${path}`, data: { path: data.content?.path, sha: data.content?.sha, html_url: data.content?.html_url } });
}
