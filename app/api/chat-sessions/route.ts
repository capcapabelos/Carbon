// app/api/chat-sessions/route.ts

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');
  // Se obtiene el nombre del asistente de los parámetros de búsqueda de la URL
  const assistantName = searchParams.get('assistantName');

  // Ahora se requiere el userId Y el assistantName para obtener el historial
  if (!userId || !assistantName) {
    return NextResponse.json({ error: 'User ID and Assistant Name are required.' }, { status: 400 });
  }

  try {
    // CLAVE: Seleccionar la nueva columna 'is_pinned' de la base de datos
    const { data: rawData, error } = await supabaseAdmin
      .from('chat_sessions')
      .select('id, summary, created_at, is_pinned') // <-- ¡CORREGIDO: Incluye is_pinned!
      .eq('user_id', userId)
      .eq('assistant_name', assistantName) // CLAVE: Filtrar las sesiones por el nombre del asistente
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching chat sessions from Supabase:', error);
      return NextResponse.json({ error: 'Failed to fetch chat sessions', details: error.message }, { status: 500 });
    }
    
    // CLAVE: Mapear los datos para convertir 'is_pinned' (snake_case) a 'isPinned' (camelCase)
    // Esto asegura que el frontend reciba la propiedad que espera para ordenar las conversaciones.
    const formattedData = rawData.map(session => ({
        id: session.id,
        summary: session.summary,
        created_at: session.created_at,
        isPinned: session.is_pinned, // <-- Mapeo
    }));

    return NextResponse.json({ data: formattedData }); // <-- Se envían los datos mapeados
    
  } catch (err) {
    console.error('Unexpected error in chat sessions GET API:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}



export async function POST(req: NextRequest) {
  // CLAVE: Recibir 'isPinned' para la lógica de guardado/creación
  const { userId, assistantName, messages, summary, sessionId, isPinned } = await req.json();

  if (!userId || !assistantName) {
    return NextResponse.json({ error: 'User ID and Assistant Name are required.' }, { status: 400 });
  }

  try {
    if (sessionId) {
      // Si el sessionId existe, actualiza la sesión
      const updateData: any = { messages, summary };
      if (typeof isPinned === 'boolean') {
          // Asegura que la columna de la base de datos (is_pinned) se actualice si se pasa el estado
          updateData.is_pinned = isPinned; 
      }
      
      const { data, error } = await supabaseAdmin
        .from('chat_sessions')
        // Usa el objeto de actualización que puede o no incluir is_pinned
        .update(updateData) 
        .eq('id', sessionId)
        .eq('user_id', userId)
        .eq('assistant_name', assistantName) 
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
          assistant_name: assistantName, // Incluir el nombre del asistente en la inserción
          messages: messages,
          summary: summary,
          is_pinned: isPinned || false, // CLAVE: Establecer is_pinned en la inserción (por defecto false)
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
