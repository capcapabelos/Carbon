// app/api/integrations/orquestador/gitlab/getFile/route.ts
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

  const { owner, repository, path, ref } = await req.json();
  if (!owner || !repository || !path) return NextResponse.json({ status: 'error', message: 'Missing: owner, repository, path' }, { status: 400 });

  const server = creds.encrypted_data.server || 'https://gitlab.com';
  const projectPath = encodeURIComponent(`${owner}/${repository}`);
  const filePath = encodeURIComponent(path);
  const url = `${server}/api/v4/projects/${projectPath}/repository/files/${filePath}${ref ? `?ref=${ref}` : ''}`;

  const res = await fetch(url, { headers: { 'PRIVATE-TOKEN': creds.encrypted_data.accessToken } });
  const data = await res.json();
  if (!res.ok) return NextResponse.json({ status: 'error', message: data.message || data.error }, { status: 500 });

  const content = data.content ? Buffer.from(data.content, 'base64').toString('utf-8') : '';
  return NextResponse.json({ status: 'success', message: `File: ${path}`, data: { file_name: data.file_name, file_path: data.file_path, content, ref: data.ref } });
}
