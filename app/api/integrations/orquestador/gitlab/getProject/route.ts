// app/api/integrations/orquestador/gitlab/getProject/route.ts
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

  const { owner, repository } = await req.json();
  if (!owner || !repository) return NextResponse.json({ status: 'error', message: 'Missing: owner, repository' }, { status: 400 });

  const server = creds.encrypted_data.server || 'https://gitlab.com';
  const projectPath = encodeURIComponent(`${owner}/${repository}`);

  const res = await fetch(`${server}/api/v4/projects/${projectPath}`, {
    headers: { 'PRIVATE-TOKEN': creds.encrypted_data.accessToken },
  });
  const data = await res.json();
  if (!res.ok) return NextResponse.json({ status: 'error', message: data.message || data.error }, { status: 500 });

  return NextResponse.json({ status: 'success', message: `Project: ${owner}/${repository}`, data: { name: data.name, path_with_namespace: data.path_with_namespace, description: data.description, web_url: data.web_url, default_branch: data.default_branch, star_count: data.star_count, forks_count: data.forks_count } });
}
