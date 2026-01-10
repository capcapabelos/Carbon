import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; // Importamos tu cliente de Supabase

/**
 * COMPONENTE DE INICIACIÓN DE OAUTH - MICROSOFT CONNECT (OUTLOOK + TEAMS + TASKS)
 * Este componente maneja la integración unificada para la automatización empresarial.
 */

// --- Validación de Variables de Entorno ---
if (!process.env.NEXT_PUBLIC_BASE_URL) {
    throw new Error('Missing NEXT_PUBLIC_BASE_URL environment variable.');
}
if (!process.env.OUTLOOK_CLIENT_ID) {
    throw new Error('Missing OUTLOOK_CLIENT_ID environment variable.');
}

// Redirect URI configurada en Azure/Entra ID
const OUTLOOK_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/microsoft/callback`;

/**
 * LISTA INTEGRADA DE SCOPES PARA AUTOMATIZACIÓN
 * Incluye Outlook, Teams, OneDrive, Tasks y Presencia.
 */
const SCOPES = [
    // --- Identidad y Conexión ---
    'User.Read',
    'User.ReadBasic.All',
    'offline_access', // Indispensable para refresh_token (automatización 24/7)

    // --- Correo y Calendario (Outlook) ---
    'Mail.ReadWrite',
    'Mail.Send',
    'Calendars.ReadWrite',

    // --- Comunicación y Colaboración (Teams) ---
    'Chat.Create',
    'Chat.ReadWrite',
    'ChatMessage.Send',
    'ChannelMessage.Send',
    'TeamsActivity.Send',
    'OnlineMeetings.ReadWrite',

    // --- Gestión de Tareas y Archivos ---
    'Tasks.ReadWrite',
    'Files.ReadWrite.All'
];

export async function POST(request: Request) {
    try {
        const { userId } = await request.json();

        if (!userId) {
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }

        /**
         * Construcción de la URL de autorización de Microsoft Graph.
         * Se utiliza el 'common' endpoint para permitir cuentas multi-tenant (empresariales y personales).
         * El 'state' lleva el userId para recuperar el contexto en el callback.
         */
        const authUrl = `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?` +
            `client_id=${process.env.OUTLOOK_CLIENT_ID}&` +
            `response_type=code&` +
            `redirect_uri=${encodeURIComponent(OUTLOOK_REDIRECT_URI)}&` +
            `scope=${encodeURIComponent(SCOPES.join(' '))}&` +
            `state=${userId}&` + 
            `prompt=select_account`; // Permite al usuario elegir la cuenta correcta

        /**
         * Registro preventivo en Supabase.
         * Marcamos la conexión como 'pending' antes de redirigir al flujo de Microsoft.
         */
        const { error: upsertError } = await supabaseAdmin
            .from('api_connections')
            .upsert(
                {
                    user_id: userId,
                    service_type: 'outlook', // Mantengo 'outlook' como identificador, aunque ahora es un conector total de MS Graph
                    connection_status: 'pending',
                    updated_at: new Date().toISOString(),
                    created_at: new Date().toISOString(),
                },
                { onConflict: 'user_id,service_type' }
            );

        if (upsertError) {
            console.error('Error recording pending connection in Supabase:', upsertError);
            // Continuamos de todos modos ya que el flujo de OAuth es prioritario
        }

        return NextResponse.json({ authUrl });

    } catch (error) {
        console.error('Microsoft OAuth initiation error:', error);
        return NextResponse.json(
            { 
                message: 'Failed to initiate Microsoft OAuth', 
                error: error instanceof Error ? error.message : 'Unknown error' 
            },
            { status: 500 }
        );
    }
}

// Bloqueo de métodos no permitidos
export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }