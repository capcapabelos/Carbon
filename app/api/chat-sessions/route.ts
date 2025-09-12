import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');

  if (!userId) {
    return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('chat_sessions')
      .select('id, summary, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching chat sessions from Supabase:', error);
      return NextResponse.json({ error: 'Failed to fetch chat sessions', details: error.message }, { status: 500 });
    }

    return NextResponse.json({ data });
    
  } catch (err) {
    console.error('Unexpected error in chat sessions GET API:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// ----------------------------------------------------

export async function POST(req: NextRequest) {
  const { userId, assistantName, messages, summary, sessionId } = await req.json();

  if (!userId) {
    return NextResponse.json({ error: 'User ID is missing.' }, { status: 400 });
  }

  try {
    if (sessionId) {
      // Si el sessionId existe, actualiza la sesión
      const { data, error } = await supabaseAdmin
        .from('chat_sessions')
        .update({ messages, summary }) // CORRECCIÓN: Se eliminó 'updated_at' del payload
        .eq('id', sessionId)
        .eq('user_id', userId)
        .select();

      if (error) {
        console.error('Supabase update error:', error);
        return NextResponse.json({ error: 'Failed to update chat session.', details: error.message }, { status: 500 });
      }
      return NextResponse.json({ success: true, message: 'Chat session updated successfully.', data: data[0] }, { status: 200 });
    } else {
      // Si no hay sessionId, inserta una nueva sesión
      const { data, error } = await supabaseAdmin
        .from('chat_sessions')
        .insert({
          user_id: userId,
          assistant_name: assistantName,
          messages: messages,
          summary: summary,
        })
        .select();

      if (error) {
        console.error('Supabase insert error:', error);
        return NextResponse.json({ error: 'Failed to save chat session.', details: error.message }, { status: 500 });
      }
      return NextResponse.json({ success: true, message: 'Chat session saved successfully.', data: data[0] }, { status: 200 });
    }
  } catch (err) {
    console.error('Unexpected error saving chat session:', err);
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 });
  }
}