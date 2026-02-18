// app/api/integrations/box/preview/route.ts
/**
 * Box Live Preview API
 * 
 * GET → Fetches file info + extracted text DIRECTLY from Box API
 *       Works before any sync — Foundry behavior
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

const BOX_API = 'https://api.box.com/2.0';
const MAX_CONTENT_LENGTH = 10_000;
const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'json', 'csv', 'xml', 'html', 'htm',
  'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf',
  'js', 'ts', 'py', 'rb', 'java', 'go', 'rs',
  'css', 'scss', 'less', 'sql', 'sh', 'bash',
  'log', 'env', 'gitignore', 'dockerfile',
]);

async function getValidBoxToken(userId: string) {
  const { data: conn, error } = await supabaseAdmin
    .from('api_connections')
    .select('access_token, refresh_token, expires_at')
    .eq('user_id', userId)
    .eq('service_type', 'box')
    .eq('connection_status', 'connected')
    .single();

  if (error || !conn?.access_token) return null;

  const isExpired = conn.expires_at && new Date(conn.expires_at) < new Date();
  if (!isExpired) return conn.access_token;

  // Try refresh
  if (conn.refresh_token && process.env.BOX_CLIENT_ID && process.env.BOX_CLIENT_SECRET) {
    try {
      const res = await fetch('https://api.box.com/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: conn.refresh_token,
          client_id: process.env.BOX_CLIENT_ID,
          client_secret: process.env.BOX_CLIENT_SECRET,
        }).toString(),
      });
      if (res.ok) {
        const tokens = await res.json();
        await supabaseAdmin.from('api_connections').update({
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token,
          expires_at: new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString(),
          updated_at: new Date().toISOString(),
        }).eq('user_id', userId).eq('service_type', 'box');
        return tokens.access_token;
      }
    } catch { /* fall through */ }
  }
  return null;
}

export async function GET(request: NextRequest) {
  const userId = request.nextUrl.searchParams.get('userId');
  const resourceId = request.nextUrl.searchParams.get('resourceId');
  const tableName = request.nextUrl.searchParams.get('table') || 'Untitled';

  if (!userId || !resourceId) {
    return NextResponse.json({ error: 'userId and resourceId are required' }, { status: 400 });
  }

  const accessToken = await getValidBoxToken(userId);
  if (!accessToken) {
    return NextResponse.json({ error: 'Box not connected' }, { status: 401 });
  }

  try {
    // Get file info
    const infoResp = await fetch(
      `${BOX_API}/files/${resourceId}?fields=name,size,extension,modified_at,created_at,description,representations`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'x-rep-hints': '[extracted_text]',
        },
      }
    );

    if (!infoResp.ok) throw new Error(`Box API ${infoResp.status}`);
    const fileInfo = await infoResp.json();

    const ext = (fileInfo.extension || '').toLowerCase();
    const isText = TEXT_EXTENSIONS.has(ext);
    let content = '';

    // Try direct download for text files
    if (isText && fileInfo.size < 1024 * 1024) {
      try {
        const dlResp = await fetch(`${BOX_API}/files/${resourceId}/content`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          redirect: 'manual',
        });
        if (dlResp.status === 302 || dlResp.status === 301) {
          const url = dlResp.headers.get('location');
          if (url) {
            const textResp = await fetch(url);
            if (textResp.ok) content = (await textResp.text()).substring(0, MAX_CONTENT_LENGTH);
          }
        }
      } catch { /* fallback to representations */ }
    }

    // Try representations API for documents
    if (!content) {
      const textRep = (fileInfo.representations?.entries || [])
        .find((r: any) => r.representation === 'extracted_text' && r.status?.state === 'success');
      if (textRep?.content?.url_template) {
        try {
          const textUrl = textRep.content.url_template.replace('{+asset_path}', '');
          const textResp = await fetch(textUrl, {
            headers: { Authorization: `Bearer ${accessToken}` },
            redirect: 'manual',
          });
          let extracted = '';
          if (textResp.status === 302 || textResp.status === 301) {
            const url = textResp.headers.get('location');
            if (url) { const r = await fetch(url); if (r.ok) extracted = await r.text(); }
          } else if (textResp.ok) {
            extracted = await textResp.text();
          }
          if (extracted) content = extracted.substring(0, MAX_CONTENT_LENGTH);
        } catch { /* no content */ }
      }
    }

    const wordCount = content ? content.split(/\s+/).filter(Boolean).length : 0;

    return NextResponse.json({
      previewType: 'content',
      title: fileInfo.name || tableName,
      content,
      metadata: {
        size: fileInfo.size,
        extension: ext,
        modifiedAt: fileInfo.modified_at,
        createdAt: fileInfo.created_at,
        description: fileInfo.description,
        wordCount,
      },
    });
  } catch (err: any) {
    console.error('[Box Preview] Error:', err.message);
    return NextResponse.json({
      previewType: 'content',
      title: tableName,
      content: '',
      metadata: {},
      error: err.message,
    }, { status: 200 });
  }
}