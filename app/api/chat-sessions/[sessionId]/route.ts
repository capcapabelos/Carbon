// app/api/chat-sessions/[sessionId]/route.ts

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function GET(
  req: NextRequest, 
  context: { params: any }
) {
  // 🟢 CORRECCIÓN APLICADA: Usar await para resolver los parámetros de la ruta
  const { sessionId } = await context.params; 
  
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');

  if (!sessionId || !userId) {
    return NextResponse.json({ error: 'Session ID and User ID are required.' }, { status: 400 });
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('chat_sessions')
      .select('id, user_id, messages, summary, created_at')
      .eq('id', sessionId)
      .eq('user_id', userId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') { // PGRST116: No rows returned by the query
        return NextResponse.json({ error: 'Chat session not found.' }, { status: 404 });
      }
      console.error('Error fetching single chat session from Supabase:', error);
      return NextResponse.json({ error: 'Failed to fetch chat session.', details: error.message }, { status: 500 });
    }

    if (!data) {
      return NextResponse.json({ error: 'Chat session not found.' }, { status: 404 });
    }

    return NextResponse.json({ data });
  } catch (err) {
    console.error('Unexpected error fetching chat session:', err);
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: any }
) {
  // 🟢 CORRECCIÓN APLICADA: Usar await para resolver los parámetros de la ruta
  const { sessionId } = await context.params;
  
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');

  if (!sessionId || !userId) {
    return NextResponse.json({ error: 'Session ID and User ID are required.' }, { status: 400 });
  }

  try {
    const { error } = await supabaseAdmin
      .from('chat_sessions')
      .delete()
      .eq('id', sessionId)
      .eq('user_id', userId);

    if (error) {
      console.error('Error deleting chat session from Supabase:', error);
      return NextResponse.json({ error: 'Failed to delete chat session.', details: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: 'Chat session deleted successfully.' });
  } catch (err) {
    console.error('Unexpected error deleting chat session:', err);
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 });
  }
}