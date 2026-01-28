// app/api/integrations/orquestador/discord/sendMessage/route.ts
// Endpoint para enviar mensajes a Discord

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

async function getUserDiscordCredentials(userId: string, credentialType: string = 'bot_token') {
  const { data, error } = await supabase
    .from('user_credentials')
    .select('encrypted_data')
    .eq('user_id', userId)
    .eq('service_type', 'discord')
    .eq('credential_type', credentialType)
    .single();

  if (error || !data) {
    return null;
  }

  // En producción, deberías descifrar esto
  // Por ahora asumimos que está en texto plano o ligeramente ofuscado
  return data.encrypted_data;
}

// ============================================================================
// POST: Enviar mensaje
// ============================================================================

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID required' },
        { status: 401 }
      );
    }

    const body = await req.json();
    const { 
      channelId, 
      content, 
      botToken, // Puede venir directo (para test) o buscarlo en DB
      options = {} 
    } = body;

    // Validar campos requeridos
    if (!channelId) {
      return NextResponse.json(
        { success: false, error: 'channelId is required' },
        { status: 400 }
      );
    }

    if (!content && !options.embeds) {
      return NextResponse.json(
        { success: false, error: 'content or embeds is required' },
        { status: 400 }
      );
    }

    // Obtener token: del body o de las credenciales guardadas
    let token = botToken;
    if (!token) {
      const credentials = await getUserDiscordCredentials(userId, 'bot_token');
      token = credentials?.botToken;
    }

    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Discord Bot Token not configured. Please add your credentials.' },
        { status: 401 }
      );
    }

    // Construir payload
    const payload: Record<string, any> = {};
    
    if (content) {
      payload.content = content;
    }
    
    if (options.tts) {
      payload.tts = true;
    }
    
    if (options.embeds && Array.isArray(options.embeds.embedValues)) {
      payload.embeds = options.embeds.embedValues.map((embed: any) => ({
        title: embed.title,
        description: embed.description,
        url: embed.url,
        color: embed.color ? parseInt(embed.color.replace('#', ''), 16) : undefined,
        thumbnail: embed.thumbnailUrl ? { url: embed.thumbnailUrl } : undefined,
        image: embed.imageUrl ? { url: embed.imageUrl } : undefined,
        footer: embed.footerText ? { text: embed.footerText } : undefined,
      }));
    }

    // Llamar a Discord API
    const response = await fetch(`${DISCORD_API_BASE}/channels/${channelId}/messages`, {
      method: 'POST',
      headers: {
        'Authorization': `Bot ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json();

    if (!response.ok) {
      return NextResponse.json(
        { 
          success: false, 
          error: data.message || 'Discord API error',
          code: data.code,
        },
        { status: response.status }
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        id: data.id,
        channelId: data.channel_id,
        content: data.content,
        timestamp: data.timestamp,
        author: {
          id: data.author?.id,
          username: data.author?.username,
        },
      },
    });

  } catch (error: any) {
    console.error('[Discord sendMessage] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}