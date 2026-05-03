import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';
import { auth } from '@clerk/nextjs/server';

export async function GET(req: Request) {
  try {
    const { userId, orgId } = await auth();
    if (!userId || !orgId) return new Response('Unauthorized', { status: 401 });

    const url = new URL(req.url);
    const pageId = url.searchParams.get('pageId');
    if (!pageId) return new Response('Missing pageId', { status: 400 });

    // Ensure the user has at least view access to the workspace
    const authCtx = await requirePermission('view');
    if (!authCtx.ok) return authCtx.response;

    // Fetch shares for this page
    const { data, error } = await supabaseAdmin
      .from('page_shares')
      .select('*')
      .eq('page_id', pageId)
      .eq('workspace_id', authCtx.workspaceId);

    if (error) {
      console.error('Supabase error fetching shares:', error);
      return new Response('Database error', { status: 500 });
    }

    return NextResponse.json(data || []);
  } catch (err: any) {
    console.error('GET /api/pages/share Error:', err);
    return new Response(err.message || 'Internal Server Error', { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const { userId, orgId } = await auth();
    if (!userId || !orgId) return new Response('Unauthorized', { status: 401 });

    // Only editors/admins can modify shares
    const authCtx = await requirePermission('write');
    if (!authCtx.ok) return authCtx.response;

    const body = await req.json();
    const { pageId, sharedWithUserId, permission } = body;

    if (!pageId || !permission) {
      return new Response('Missing required fields', { status: 400 });
    }

    const VALID_PERMISSIONS = ['view', 'comment', 'edit'];
    if (!VALID_PERMISSIONS.includes(permission)) {
      return new Response(`Invalid permission. Must be one of: ${VALID_PERMISSIONS.join(', ')}`, { status: 400 });
    }

    const { data, error } = await supabaseAdmin
      .from('page_shares')
      .upsert({
        page_id: pageId,
        workspace_id: authCtx.workspaceId,
        shared_with_user_id: sharedWithUserId || null,
        permission: permission,
        shared_by: userId,
      }, { onConflict: 'page_id, shared_with_user_id' })
      .select()
      .single();

    if (error) {
      console.error('Supabase error upserting share:', error);
      return new Response('Database error', { status: 500 });
    }

    return NextResponse.json(data);
  } catch (err: any) {
    console.error('POST /api/pages/share Error:', err);
    return new Response(err.message || 'Internal Server Error', { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const { userId, orgId } = await auth();
    if (!userId || !orgId) return new Response('Unauthorized', { status: 401 });

    // Only editors/admins can modify shares
    const authCtx = await requirePermission('write');
    if (!authCtx.ok) return authCtx.response;

    const body = await req.json();
    const { shareId } = body;

    if (!shareId) {
      return new Response('Missing shareId', { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from('page_shares')
      .delete()
      .eq('id', shareId)
      .eq('workspace_id', authCtx.workspaceId);

    if (error) {
      console.error('Supabase error deleting share:', error);
      return new Response('Database error', { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('DELETE /api/pages/share Error:', err);
    return new Response(err.message || 'Internal Server Error', { status: 500 });
  }
}
