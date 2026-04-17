// app/api/integrations/orquestador/gitlab/createIssue/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

import { requirePermission } from '@/lib/graphs/auth';
const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;


  const { data: creds } = await supabase.from('user_credentials').select('encrypted_data').eq('created_by', userId).eq('service_type', 'gitlab').single();
  if (!creds?.encrypted_data?.accessToken) return NextResponse.json({ status: 'error', message: 'GitLab credentials not configured' }, { status: 401 });

  const { owner, repository, title, description, labels } = await req.json();
  if (!owner || !repository || !title) return NextResponse.json({ status: 'error', message: 'Missing: owner, repository, title' }, { status: 400 });

  const server = creds.encrypted_data.server || 'https://gitlab.com';
  const projectPath = encodeURIComponent(`${owner}/${repository}`);
  const payload: any = { title };
  if (description) payload.description = description;
  if (labels) payload.labels = labels;

  const res = await fetch(`${server}/api/v4/projects/${projectPath}/issues`, {
    method: 'POST',
    headers: { 'PRIVATE-TOKEN': creds.encrypted_data.accessToken, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) return NextResponse.json({ status: 'error', message: data.message || data.error }, { status: 500 });

  return NextResponse.json({ status: 'success', message: `Issue #${data.iid} created`, data: { iid: data.iid, title: data.title, web_url: data.web_url } });
}
