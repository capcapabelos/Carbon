// app/api/integrations/orquestador/github/listIssues/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) return NextResponse.json({ status: 'error', message: 'User ID missing' }, { status: 401 });

  const { data: creds } = await supabase.from('user_credentials').select('encrypted_data').eq('user_id', userId).eq('service_type', 'github').single();
  if (!creds?.encrypted_data?.accessToken) return NextResponse.json({ status: 'error', message: 'GitHub credentials not configured' }, { status: 401 });

  const { owner, repository, state, labels, limit } = await req.json();
  if (!owner || !repository) return NextResponse.json({ status: 'error', message: 'Missing: owner, repository' }, { status: 400 });

  const params = new URLSearchParams();
  if (state) params.set('state', state);
  if (labels) params.set('labels', labels);
  params.set('per_page', String(Math.min(limit || 30, 100)));

  const res = await fetch(`https://api.github.com/repos/${owner}/${repository}/issues?${params}`, {
    headers: { Authorization: `Bearer ${creds.encrypted_data.accessToken}`, Accept: 'application/vnd.github.v3+json' },
  });
  const data = await res.json();
  if (!res.ok) return NextResponse.json({ status: 'error', message: data.message }, { status: 500 });

  const issues = data.filter((i: any) => !i.pull_request);
  return NextResponse.json({ status: 'success', message: `Found ${issues.length} issues`, data: issues.map((i: any) => ({ number: i.number, title: i.title, state: i.state, html_url: i.html_url })) });
}