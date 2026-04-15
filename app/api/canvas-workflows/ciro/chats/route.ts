// app/api/canvas-workflows/ciro/chats/route.ts
// Ciro conversation persistence — CRUD against ciro_conversations table
// v2.0 — workspace paradigm (Clerk org + RLS). Columns renamed: the legacy
// `user_id` column is now `created_by`, and every row carries `workspace_id`.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export const dynamic = 'force-dynamic';

// ============================================================================
// GET — List recent chats OR load a specific chat
// ============================================================================

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = new URL(request.url);
  const chatId = searchParams.get('chatId');
  const projectId = searchParams.get('projectId');
  const limit = parseInt(searchParams.get('limit') || '20', 10);

  // Load a specific chat by ID — RLS filters by workspace.
  if (chatId) {
    const { data, error } = await supabaseRLS
      .from('ciro_conversations')
      .select('*')
      .eq('id', chatId)
      .single();

    if (error || !data) {
      return NextResponse.json({ chat: null });
    }

    return NextResponse.json({
      chat: {
        id: data.id,
        snippetId: data.snippet_id,
        snippetName: data.snippet_name,
        folderName: data.folder_name,
        category: data.category,
        title: data.title,
        messages: data.messages || [],
        messageCount: data.message_count || 0,
        totalInputTokens: data.total_input_tokens || 0,
        totalOutputTokens: data.total_output_tokens || 0,
        updatedAt: data.updated_at,
      },
    });
  }

  // List recent chats for a project
  if (!projectId) {
    return NextResponse.json({ error: 'projectId required' }, { status: 400 });
  }

  const { data, error } = await supabaseRLS
    .from('ciro_conversations')
    .select('id, snippet_id, snippet_name, folder_name, category, title, message_count, updated_at')
    .eq('project_id', projectId)
    .order('updated_at', { ascending: false })
    .limit(limit);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const chats = (data || []).map((row: any) => ({
    id: row.id,
    snippetId: row.snippet_id,
    snippetName: row.snippet_name,
    folderName: row.folder_name,
    category: row.category,
    title: row.title,
    messageCount: row.message_count || 0,
    updatedAt: row.updated_at,
  }));

  return NextResponse.json({ chats });
}

// ============================================================================
// POST — Create or update a chat
// ============================================================================

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const {
    chatId,
    projectId,
    snippetId,
    snippetName,
    folderName,
    category,
    title,
    messages,
    messageCount,
    totalInputTokens,
    totalOutputTokens,
  } = body;

  if (!projectId || !snippetId) {
    return NextResponse.json({ error: 'projectId and snippetId required' }, { status: 400 });
  }

  // Update existing chat — RLS gates access to own-workspace rows.
  if (chatId) {
    const { error } = await supabaseRLS
      .from('ciro_conversations')
      .update({
        title,
        messages,
        message_count: messageCount,
        total_input_tokens: totalInputTokens || 0,
        total_output_tokens: totalOutputTokens || 0,
        updated_at: new Date().toISOString(),
      })
      .eq('id', chatId);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ chatId });
  }

  // Create new chat — must include workspace_id + created_by for RLS.
  const { data, error } = await supabaseRLS
    .from('ciro_conversations')
    .insert({
      workspace_id: workspaceId,
      created_by: userId,
      project_id: projectId,
      snippet_id: snippetId,
      snippet_name: snippetName || '',
      folder_name: folderName || '',
      category: category || 'general',
      title: title || '',
      messages: messages || [],
      message_count: messageCount || 0,
      total_input_tokens: totalInputTokens || 0,
      total_output_tokens: totalOutputTokens || 0,
    })
    .select('id')
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ chatId: data?.id || null });
}
