
// app/api/integrations/slack/connect/route.ts

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; // Importamos tu cliente de Supabase

// --- Variables de Entorno de Slack ---
if (!process.env.NEXT_PUBLIC_BASE_URL) {
    throw new Error('Missing NEXT_PUBLIC_BASE_URL environment variable.');
}
if (!process.env.SLACK_CLIENT_ID) {
    throw new Error('Missing SLACK_CLIENT_ID environment variable.');
}
if (!process.env.SLACK_CLIENT_SECRET) {
    // Es bueno verificar también el secreto, aunque el error actual es sobre el ID.
    throw new Error('Missing SLACK_CLIENT_SECRET environment variable.');
}
// ------------------------------------

const SLACK_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/slack/callback`;
const SLACK_AUTH_URL = 'https://slack.com/oauth/v2/authorize';

// Los SCOPES esenciales para la orquestación y el envío de mensajes (Bot Scopes).
const SLACK_SCOPES = [
    'chat:write',       // Para que el bot pueda enviar mensajes
    'channels:read',    // Para que el bot pueda listar canales
    'groups:read',      // Para canales privados
    'users:read',       // Para leer información básica del usuario
    'commands',         // Si usas comandos slash
    'channels:join',    // Para que el bot se una a canales
];
// --- Fin Variables de Entorno ---


export async function POST(request: Request) {
    try {
        const { userId } = await request.json(); // user_id vendrá aquí.

        if (!userId) {
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }
        
        // 🚨 DEBUG CRÍTICO: Loguea el Client ID antes de usarlo
        // Esto confirmará si la variable de entorno se está cargando correctamente.
        console.log('--- SLACK DEBUG INFO ---');
        console.log(`SLACK_CLIENT_ID usado: ${process.env.SLACK_CLIENT_ID}`);
        console.log(`SLACK_REDIRECT_URI: ${SLACK_REDIRECT_URI}`);
        console.log('------------------------');
        // ----------------------------------------


        // Construir la URL de autorización de Slack
        const authUrl = `${SLACK_AUTH_URL}?` +
            `client_id=${process.env.SLACK_CLIENT_ID}&` +
            `scope=${encodeURIComponent(SLACK_SCOPES.join(','))}&` +
            `redirect_uri=${encodeURIComponent(SLACK_REDIRECT_URI)}&` +
            `state=${userId}`; // Usamos el userId como state

        // Guardar el estado 'pending' en tu tabla api_connections
        await supabaseAdmin
            .from('api_connections')
            .upsert(
                {
                    user_id: userId,
                    service_type: 'slack', // <--- NUEVO TIPO DE SERVICIO
                    connection_status: 'pending',
                    updated_at: new Date().toISOString(),
                    created_at: new Date().toISOString(),
                },
                { onConflict: 'user_id,service_type' }
            );

        return NextResponse.json({ authUrl });
    } catch (error) {
        console.error('Slack OAuth initiation error:', error);
        return NextResponse.json(
            { message: 'Failed to initiate Slack OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
            { status: 500 }
        );
    }
}

// Bloquea otros métodos (se mantiene)
export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }