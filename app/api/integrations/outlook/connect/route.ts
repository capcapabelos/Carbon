// app/api/integrations/outlook/connect/route.ts

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; // Importamos tu cliente de Supabase

// --- Variables de Entorno de Outlook ---
if (!process.env.NEXT_PUBLIC_BASE_URL) {
    throw new Error('Missing NEXT_PUBLIC_BASE_URL environment variable.');
}
if (!process.env.OUTLOOK_CLIENT_ID) {
    throw new Error('Missing OUTLOOK_CLIENT_ID environment variable.');
}

// Usamos la variable de Vercel/local
const OUTLOOK_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/outlook/callback`;

// Los SCOPES configurados en Azure, separados por espacios.
const SCOPES = [
    'Mail.ReadWrite',
    'Calendars.ReadWrite',
    'User.Read',
    'Mail.Send',
    'offline_access' // CRUCIAL para el refresh_token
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

        // Construir la URL de autorización de Microsoft Graph
        const authUrl = `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?` +
            `client_id=${process.env.OUTLOOK_CLIENT_ID}&` +
            `response_type=code&` +
            `redirect_uri=${encodeURIComponent(OUTLOOK_REDIRECT_URI)}&` +
            `scope=${encodeURIComponent(SCOPES.join(' '))}&` +
            `state=${userId}&` + // Usamos el userId como state, como haces con Drive
            `prompt=select_account`; // Opcional: obliga al usuario a seleccionar o confirmar cuenta

        // Guardar el estado 'pending' en tu tabla api_connections
        await supabaseAdmin
            .from('api_connections')
            .upsert(
                {
                    user_id: userId,
                    service_type: 'outlook', // **NUEVO TIPO DE SERVICIO**
                    connection_status: 'pending',
                    updated_at: new Date().toISOString(),
                    created_at: new Date().toISOString(),
                },
                { onConflict: 'user_id,service_type' }
            );

        return NextResponse.json({ authUrl });
    } catch (error) {
        console.error('Outlook OAuth initiation error:', error);
        return NextResponse.json(
            { message: 'Failed to initiate Outlook OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
            { status: 500 }
        );
    }
}

// Bloquea otros métodos (como ya tienes)
export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }