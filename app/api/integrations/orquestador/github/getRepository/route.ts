// app/api/integrations/orquestador/github/getRepository/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) return NextResponse.json({ status: 'error', message: 'User ID missing' }, { status: 401 });

  const { data: creds } = await supabase.from('user_credentials').select('encrypted_data').eq('user_id', userId).eq('service_type', 'github').single();
  if (!creds?.encrypted_data?.accessToken) return NextResponse.json({ status: 'error', message: 'GitHub credentials not configured' }, { status: 401 });

  const { owner, repository } = await req.json();
  if (!owner || !repository) return NextResponse.json({ status: 'error', message: 'Missing: owner, repository' }, { status: 400 });

  const res = await fetch(`https://api.github.com/repos/${owner}/${repository}`, {
    headers: { Authorization: `Bearer ${creds.encrypted_data.accessToken}`, Accept: 'application/vnd.github.v3+json' },
  });
  const data = await res.json();
  if (!res.ok) return NextResponse.json({ status: 'error', message: data.message }, { status: 500 });

  return NextResponse.json({ status: 'success', message: `Repo: ${owner}/${repository}`, data: { name: data.name, full_name: data.full_name, description: data.description, html_url: data.html_url, default_branch: data.default_branch, stargazers_count: data.stargazers_count, forks_count: data.forks_count, open_issues_count: data.open_issues_count } });
}