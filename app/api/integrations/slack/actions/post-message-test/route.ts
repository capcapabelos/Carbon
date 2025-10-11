// app/api/slack/actions/post-message/route.ts

import { NextResponse } from 'next/server';
import { getBotTokenForWorkspace } from '@/lib/oauth/tokenService'; 

// Asumimos que NEXT_PUBLIC_BASE_URL está definido
// const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL; // Ya no es necesario

// Endpoint de Slack para enviar un mensaje
const SLACK_API_POST_MESSAGE = 'https://slack.com/api/chat.postMessage';

/**
 * Endpoint para enviar un mensaje a un canal/usuario de Slack como el Bot.
 * Espera { workspaceId: string, channel: string, text: string, thread_ts?: string } en el cuerpo.
 * Ahora se basa en el workspaceId proporcionado por la herramienta.
 */
export async function POST(request: Request) {
    // 🔑 NOTA: Ya no necesitamos el userId aquí, pero lo mantenemos para logs.
    const userId = request.headers.get('X-User-Id'); 
    
    // 🚨 CAMBIO: Incluimos workspaceId en la desestructuración del cuerpo
    const { workspaceId, channel, text, thread_ts } = await request.json();

    // 🚨 CAMBIO: El chequeo de parámetros ahora incluye workspaceId
    if (!workspaceId || !channel || !text) {
        return NextResponse.json(
            { success: false, message: 'Faltan parámetros: workspaceId, channel y/o text.' },
            { status: 400 }
        );
    }

    try {
        // 1. (PASO ELIMINADO: Obtener Workspace ID del endpoint interno)
        // 2. Obtener el Bot Token (xoxb) usando el workspaceId que se pasó en el cuerpo
        const { accessToken: botToken, error: tokenError } = await getBotTokenForWorkspace(workspaceId, 'slack');

        if (tokenError || !botToken) {
            console.error(`🚨 Error al obtener Bot Token para Workspace ${workspaceId}: ${tokenError}`);
            return NextResponse.json(
                { success: false, message: `Token de Slack no disponible. Reinstale la aplicación. Razón: ${tokenError}` },
                { status: 401 }
            );
        }
        
        // 3. Llamar a la API de chat.postMessage de Slack
        const slackResponse = await fetch(SLACK_API_POST_MESSAGE, {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${botToken}` 
            },
            body: JSON.stringify({
                channel: channel,
                text: text,
                thread_ts: thread_ts, 
            }),
        });

        const slackData = await slackResponse.json();

        if (!slackData.ok) {
            console.error('🚨 Error de Slack (chat.postMessage):', slackData.error);
            return NextResponse.json(
                { success: false, message: `Fallo al enviar el mensaje: ${slackData.error}` },
                { status: 400 }
            );
        }

        // 4. Éxito
        return NextResponse.json(
            { success: true, message: 'Mensaje enviado correctamente.', ts: slackData.ts, workspaceId: workspaceId },
            { status: 200 }
        );

    } catch (e: any) {
        console.error('Error FATAL en post-message:', e.message);
        return NextResponse.json(
            { success: false, message: `Error interno del servidor: ${e.message}` },
            { status: 500 }
        );
    }
}

export async function GET() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}