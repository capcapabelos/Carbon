// app/api/integrations/orquestador/discord/guilds/route.ts
// Endpoint para obtener los servidores donde está el bot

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
// GET: Obtener guilds del bot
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

    const credentials = await getUserDiscordCredentials(userId);
    const token = credentials?.botToken;

    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Discord Bot Token not configured' },
        { status: 401 }
      );
    }

    // Obtener guilds donde está el bot
    const response = await fetch(`${DISCORD_API_BASE}/users/@me/guilds`, {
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
    const guilds = data.map((guild: any) => ({
      id: guild.id,
      name: guild.name,
      icon: guild.icon,
      iconUrl: guild.icon 
        ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png`
        : null,
      owner: guild.owner,
      permissions: guild.permissions,
    }));

    return NextResponse.json({
      success: true,
      data: guilds,
    });

  } catch (error: any) {
    console.error('[Discord getGuilds] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}