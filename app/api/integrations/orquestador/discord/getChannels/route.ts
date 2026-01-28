// app/api/integrations/orquestador/discord/getChannels/route.ts
// Endpoint para obtener canales de un servidor Discord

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

  return data.encrypted_data;
}

// ============================================================================
// GET: Obtener canales de un guild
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
    const guildId = searchParams.get('guildId');

    if (!guildId) {
      return NextResponse.json(
        { success: false, error: 'guildId is required' },
        { status: 400 }
      );
    }

    // Obtener token
    const credentials = await getUserDiscordCredentials(userId, 'bot_token');
    const token = credentials?.botToken;

    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Discord Bot Token not configured' },
        { status: 401 }
      );
    }

    // Llamar a Discord API
    const response = await fetch(`${DISCORD_API_BASE}/guilds/${guildId}/channels`, {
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

    // Filtrar solo canales de texto
    const textChannels = data
      .filter((channel: any) => channel.type === 0) // 0 = GUILD_TEXT
      .map((channel: any) => ({
        id: channel.id,
        name: channel.name,
        type: 'text',
        position: channel.position,
        parentId: channel.parent_id,
      }));

    return NextResponse.json({
      success: true,
      data: textChannels,
    });

  } catch (error: any) {
    console.error('[Discord getChannels] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}

// ============================================================================
// POST: Crear un canal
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
    const { guildId, name, type = 0, topic, parentId } = body;

    if (!guildId || !name) {
      return NextResponse.json(
        { success: false, error: 'guildId and name are required' },
        { status: 400 }
      );
    }

    // Obtener token
    const credentials = await getUserDiscordCredentials(userId, 'bot_token');
    const token = credentials?.botToken;

    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Discord Bot Token not configured' },
        { status: 401 }
      );
    }

    // Payload
    const payload: Record<string, any> = {
      name,
      type,
    };

    if (topic) payload.topic = topic;
    if (parentId) payload.parent_id = parentId;

    // Llamar a Discord API
    const response = await fetch(`${DISCORD_API_BASE}/guilds/${guildId}/channels`, {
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
        { success: false, error: data.message || 'Discord API error' },
        { status: response.status }
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        id: data.id,
        name: data.name,
        type: data.type,
        guildId: data.guild_id,
      },
    });

  } catch (error: any) {
    console.error('[Discord createChannel] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}