// app/api/integrations/orquestador/discord/messages/route.ts
// Endpoint para operaciones de mensajes: GET, DELETE

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const DISCORD_API_BASE = 'https://discord.com/api/v10';

// ============================================================================
// HELPER: Obtener credenciales del usuario
// ============================================================================

async function getUserDiscordCredentials(userId: string) {
  const { data, error } = await supabase
    .from('user_credentials')
    .select('encrypted_data')
    .eq('user_id', userId)
    .eq('service_type', 'discord')
    .eq('credential_type', 'bot_token')
    .single();

  if (error || !data) {
    return null;
  }

  return data.encrypted_data;
}

// ============================================================================
// GET: Obtener mensajes de un canal
// ============================================================================

export async function GET(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID required' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const channelId = searchParams.get('channelId');
    const limit = searchParams.get('limit') || '50';
    const messageId = searchParams.get('messageId'); // Para obtener un mensaje específico

    if (!channelId) {
      return NextResponse.json(
        { success: false, error: 'channelId is required' },
        { status: 400 }
      );
    }

    const credentials = await getUserDiscordCredentials(userId);
    const token = credentials?.botToken;

    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Discord Bot Token not configured' },
        { status: 401 }
      );
    }

    // Si hay messageId, obtener mensaje específico
    const url = messageId
      ? `${DISCORD_API_BASE}/channels/${channelId}/messages/${messageId}`
      : `${DISCORD_API_BASE}/channels/${channelId}/messages?limit=${limit}`;

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Authorization': `Bot ${token}`,
      },
    });

    const data = await response.json();

    if (!response.ok) {
      return NextResponse.json(
        { success: false, error: data.message || 'Discord API error' },
        { status: response.status }
      );
    }

    // Formatear respuesta
    const formatMessage = (msg: any) => ({
      id: msg.id,
      content: msg.content,
      author: {
        id: msg.author?.id,
        username: msg.author?.username,
        avatar: msg.author?.avatar,
      },
      timestamp: msg.timestamp,
      editedTimestamp: msg.edited_timestamp,
      attachments: msg.attachments?.length || 0,
      embeds: msg.embeds?.length || 0,
    });

    return NextResponse.json({
      success: true,
      data: messageId ? formatMessage(data) : data.map(formatMessage),
    });

  } catch (error: any) {
    console.error('[Discord getMessages] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}

// ============================================================================
// DELETE: Eliminar un mensaje
// ============================================================================

export async function DELETE(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID required' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const channelId = searchParams.get('channelId');
    const messageId = searchParams.get('messageId');

    if (!channelId || !messageId) {
      return NextResponse.json(
        { success: false, error: 'channelId and messageId are required' },
        { status: 400 }
      );
    }

    const credentials = await getUserDiscordCredentials(userId);
    const token = credentials?.botToken;

    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Discord Bot Token not configured' },
        { status: 401 }
      );
    }

    const response = await fetch(
      `${DISCORD_API_BASE}/channels/${channelId}/messages/${messageId}`,
      {
        method: 'DELETE',
        headers: {
          'Authorization': `Bot ${token}`,
        },
      }
    );

    if (!response.ok && response.status !== 204) {
      const data = await response.json().catch(() => ({}));
      return NextResponse.json(
        { success: false, error: data.message || 'Discord API error' },
        { status: response.status }
      );
    }

    return NextResponse.json({
      success: true,
      data: { deleted: true, messageId, channelId },
    });

  } catch (error: any) {
    console.error('[Discord deleteMessage] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}