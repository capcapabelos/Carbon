// app/api/slack/webhooks/route.ts

import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { getBotTokenForWorkspace } from '@/lib/oauth/tokenService'; 

// --- CONFIGURACIÓN PARA EVITAR 404 ---
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// ------------------------------------

if (!process.env.SLACK_SIGNING_SECRET) { 
    throw new Error('Missing SLACK_SIGNING_SECRET environment variable.'); 
}
const SLACK_SIGNING_SECRET = process.env.SLACK_SIGNING_SECRET;


function verifySlackSignature(request: Request, body: string): boolean {
    const signature = request.headers.get('x-slack-signature');
    const timestamp = request.headers.get('x-slack-request-timestamp');

    // ... (El resto de la lógica de verificación se mantiene) ...

    if (!signature || !timestamp) {
        console.error('Slack security check failed: Missing signature or timestamp.');
        return false;
    }

    const fiveMinutesAgo = Math.floor(Date.now() / 1000) - (60 * 5);
    if (parseInt(timestamp, 10) < fiveMinutesAgo) {
        console.error('Slack security check failed: Timestamp too old.');
        return false;
    }

    const base = `v0:${timestamp}:${body}`;
    const hmac = crypto.createHmac('sha256', SLACK_SIGNING_SECRET);
    hmac.update(base);
    const expectedSignature = `v0=${hmac.digest('hex')}`;

    try {
        const received = Buffer.from(signature);
        const expected = Buffer.from(expectedSignature);
        
        if (crypto.timingSafeEqual(received, expected)) {
            return true;
        } else {
            console.error('🔴 SLACK SECURITY FAILED: Signatures do not match. Check SLACK_SIGNING_SECRET.');
            return false;
        }
    } catch (e) {
        console.error('🔴 SLACK SECURITY FAILED: Signature comparison error or invalid format.', e);
        return false;
    }
}

async function routeMessage(event: any, workspaceId: string) {
    const { type, subtype, channel, user, text, ts } = event;
    
    if (subtype === 'bot_message' || user === undefined) { 
        return; 
    }

    // El primer log de este camino
    console.log(`💬 Mensaje de ${user} en ${channel} (${type}). Contenido: "${text ? text.substring(0, 50) + '...' : ''}"`);
    
    try {
        const { accessToken: botToken, error: tokenError } = await getBotTokenForWorkspace(workspaceId, 'slack');

        if (tokenError || !botToken) {
            console.error(`❌ No se pudo obtener el Bot Token para el Workspace ${workspaceId}: ${tokenError}`);
            return;
        }

        if ((channel.startsWith('D') || channel.startsWith('M')) && text && text.toLowerCase().includes('ayuda')) {
            console.log('🤖 Respondiendo solicitud de ayuda en DM.');
            
            await fetch('https://slack.com/api/chat.postMessage', {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${botToken}` 
                },
                body: JSON.stringify({
                    channel: channel,
                    text: `Hola <@${user}>! Veo que necesitas *ayuda*. ¿Podrías ser más específico?`,
                    thread_ts: ts
                }),
            });
        }
    } catch (e: any) {
        console.error('❌ Error en el enrutamiento y procesamiento del mensaje:', e.message);
    }
}

function processSlackEventAsync(data: any) {
    const { event, team_id, type } = data;

    if (type === 'event_callback') {
        const eventType = event.type;
        const workspaceId = team_id;
        
        console.log(`🚀 Evento recibido: ${eventType} en Workspace: ${workspaceId}`);

        switch (eventType) {
            case 'message':
            case 'app_mention':
                routeMessage(event, workspaceId);
                break;
                
            case 'reaction_added':
                console.log(`⭐ Reacción detectada: ${event.reaction} en el canal ${event.item.channel}`);
                break;
                
            default:
                console.log(`ℹ️ Evento no manejado: ${eventType}`);
        }
    }
}


export async function POST(request: Request) {
    const requestCloneForSecurity = request.clone();
    const bodyText = await requestCloneForSecurity.text();
    
    try {
        if (!verifySlackSignature(request, bodyText)) {
            console.warn('❌ Solicitud rechazada por firma de Slack inválida.');
            return new NextResponse(null, { status: 403 });
        }

        const data = JSON.parse(bodyText);
        
        // 🔑 LOG DE DIAGNÓSTICO CRUCIAL
        console.log(`[SLACK INGRESS] Payload Type: ${data.type}`);
        // ---------------------------------


        if (data.type === 'url_verification') {
            console.log('🤝 Manejando url_verification challenge.');
            return NextResponse.json({ challenge: data.challenge }, { status: 200 });
        }
        
        processSlackEventAsync(data); 

        return new NextResponse(null, { status: 200 });
        

    } catch (error) {
        console.error('FATAL ERROR during Slack webhook listener:', error);
        return new NextResponse(null, { status: 200 }); 
    }
}

export async function GET() { return NextResponse.json({ message: 'Method not allowed (Use POST)' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }