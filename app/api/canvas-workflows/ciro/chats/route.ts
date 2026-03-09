// app/api/canvas-workflows/ciro/chats/route.ts
// ═══════════════════════════════════════════════════════════════════
// Ciro Chats CRUD — Persistence for Knowledge Chat
// ═══════════════════════════════════════════════════════════════════
//
// GET  ?projectId=X&limit=20          → recent chats for sidebar
// GET  ?snippetId=X&limit=1           → latest chat for a snippet
// GET  ?chatId=X                      → single chat with full messages
// POST { chatId?, ... }               → create or update a chat
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const sp = req.nextUrl.searchParams;
  const projectId = sp.get('projectId');
  const snippetId = sp.get('snippetId');
  const chatId = sp.get('chatId');
  const limit = Math.min(parseInt(sp.get('limit') || '20', 10), 50);

  const supabaseAdmin = (await import('@/lib/db/client')).default;

  // ── Single chat by ID ──
  if (chatId) {
    const { data, error } = await supabaseAdmin
      .from('ciro_chats')
      .select('*')
      .eq('id', chatId)
      .eq('user_id', userId)
      .single();

    if (error || !data) {
      return NextResponse.json({ error: 'Chat not found' }, { status: 404 });
    }

    return NextResponse.json({
      chat: {
        id: data.id,
        snippetId: data.snippet_id,
        snippetName: data.snippet_name,
        folderName: data.folder_name,
        category: data.category,
        title: data.title,
        messages: data.messages,
        messageCount: data.message_count,
        totalInputTokens: data.total_input_tokens,
        totalOutputTokens: data.total_output_tokens,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
      },
    });
  }

  // ── Chats by snippet (latest first) ──
  if (snippetId) {
    const { data, error } = await supabaseAdmin
      .from('ciro_chats')
      .select('id, snippet_id, snippet_name, folder_name, category, title, messages, message_count, total_input_tokens, total_output_tokens, created_at, updated_at')
      .eq('user_id', userId)
      .eq('snippet_id', snippetId)
      .eq('status', 'active')
      .order('updated_at', { ascending: false })
      .limit(limit);

    return NextResponse.json({
      chats: (data || []).map(row => ({
        id: row.id,
        snippetId: row.snippet_id,
        snippetName: row.snippet_name,
        folderName: row.folder_name,
        category: row.category,
        title: row.title,
        messages: row.messages,
        messageCount: row.message_count,
        totalInputTokens: row.total_input_tokens,
        totalOutputTokens: row.total_output_tokens,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    });
  }

  // ── Recent chats for project (sidebar) ──
  if (projectId) {
    const { data, error } = await supabaseAdmin
      .from('ciro_chats')
      .select('id, snippet_id, snippet_name, folder_name, category, title, message_count, updated_at')
      .eq('user_id', userId)
      .eq('project_id', projectId)
      .eq('status', 'active')
      .order('updated_at', { ascending: false })
      .limit(limit);

    return NextResponse.json({
      chats: (data || []).map(row => ({
        id: row.id,
        snippetId: row.snippet_id,
        snippetName: row.snippet_name,
        folderName: row.folder_name,
        category: row.category,
        title: row.title,
        messageCount: row.message_count,
        updatedAt: row.updated_at,
      })),
    });
  }

  return NextResponse.json({ error: 'projectId, snippetId, or chatId required' }, { status: 400 });
}

export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const {
    chatId,
    projectId,
    snippetId,
    snippetName = '',
    folderName = '',
    category = 'general',
    title = '',
    messages = [],
    messageCount = 0,
    totalInputTokens = 0,
    totalOutputTokens = 0,
  } = body;

  if (!projectId || !snippetId) {
    return NextResponse.json({ error: 'projectId and snippetId required' }, { status: 400 });
  }

  const supabaseAdmin = (await import('@/lib/db/client')).default;

  // ── Update existing chat ──
  if (chatId) {
    const { data, error } = await supabaseAdmin
      .from('ciro_chats')
      .update({
        messages,
        message_count: messageCount,
        title,
        snippet_name: snippetName,
        folder_name: folderName,
        category,
        total_input_tokens: totalInputTokens,
        total_output_tokens: totalOutputTokens,
      })
      .eq('id', chatId)
      .eq('user_id', userId)
      .select('id')
      .single();

    if (error) {
      // Chat might have been deleted — fall through to create
      console.warn('[CiroChats] Update failed, creating new:', error.message);
    } else {
      return NextResponse.json({ chatId: data.id });
    }
  }

  // ── Create new chat ──
  const { data, error } = await supabaseAdmin
    .from('ciro_chats')
    .insert({
      user_id: userId,
      project_id: projectId,
      snippet_id: snippetId,
      snippet_name: snippetName,
      folder_name: folderName,
      category,
      title,
      messages,
      message_count: messageCount,
      total_input_tokens: totalInputTokens,
      total_output_tokens: totalOutputTokens,
      status: 'active',
    })
    .select('id')
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ chatId: data.id }, { status: 201 });
}