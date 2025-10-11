import { NextResponse } from 'next/server';
import { getBotTokenForWorkspace } from '@/lib/oauth/tokenService'; 

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL;

// Endpoint de Slack para unirse a un canal
const SLACK_API_JOIN_CHANNEL = 'https://slack.com/api/conversations.join';

/**
 * Endpoint para que el Bot se una a un canal de Slack.
 * Espera { channelId: string } en el cuerpo.
 */
export async function POST(request: Request) {
    const userId = request.headers.get('X-User-Id');
    const { channelId } = await request.json();

    if (!userId || !channelId) {
        return NextResponse.json(
            { success: false, message: 'Faltan parámetros: X-User-Id y/o channelId.' },
            { status: 400 }
        );
    }

    try {
        // 1. Obtener Workspace ID y Bot Token (lógica reutilizada)
        const workspaceIdResponse = await fetch(`${BASE_URL}/api/integrations/slack/getWorkspaceId`, {
            method: 'GET',
            headers: { 'X-User-Id': userId },
        });

        if (!workspaceIdResponse.ok) {
             return NextResponse.json(
                { success: false, message: 'Conexión de Slack no encontrada o inválida.' },
                { status: 404 }
            );
        }

        const { workspaceId } = await workspaceIdResponse.json();
        
        const { accessToken: botToken, error: tokenError } = await getBotTokenForWorkspace(workspaceId, 'slack');

        if (tokenError || !botToken) {
            return NextResponse.json(
                { success: false, message: `Token de Slack no disponible. ${tokenError}` },
                { status: 401 }
            );
        }
        
        // 2. Llamar a la API de conversations.join de Slack
        const slackResponse = await fetch(SLACK_API_JOIN_CHANNEL, {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${botToken}` 
            },
            body: JSON.stringify({
                channel: channelId,
            }),
        });

        const slackData = await slackResponse.json();

        if (!slackData.ok) {
            // Manejo especial para el caso en que el bot ya está en el canal
            if (slackData.error === 'in_channel') {
                return NextResponse.json(
                    { success: true, message: 'El Bot ya está en el canal.', already_in_channel: true },
                    { status: 200 }
                );
            }
            
            console.error('🚨 Error de Slack (conversations.join):', slackData.error);
            return NextResponse.json(
                { success: false, message: `Fallo al unirse al canal: ${slackData.error}` },
                { status: 400 }
            );
        }

        // 3. Éxito
        return NextResponse.json(
            { success: true, message: 'Bot se ha unido al canal correctamente.', channel: slackData.channel },
            { status: 200 }
        );

    } catch (e: any) {
        console.error('Error FATAL en join-channel:', e.message);
        return NextResponse.json(
            { success: false, message: `Error interno del servidor: ${e.message}` },
            { status: 500 }
        );
    }
}

export async function GET() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}