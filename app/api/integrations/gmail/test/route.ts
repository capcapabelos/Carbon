// app/api/integrations/gmail/test/route.ts
import { NextResponse } from 'next/server';
import { google } from 'googleapis';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

import { getGmailOAuthClient } from '@/lib/logger/google-auth'; // Asegúrate de que esta ruta sea correcta

export async function POST(request: Request) {
    try {
        const { userId } = await request.json();

        if (!userId) {
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }

        // CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().select().eq().eq().single()`
        // Get stored tokens from database
        const { data: connectionData, error: dbError } = await supabaseAdmin
            .from('api_connections')
            .select('access_token, refresh_token')
            .eq('user_id', userId)
            .eq('service_type', 'gmail') // Correcto: service_type es 'gmail'
            .single(); // Esperamos un solo resultado

        if (dbError && dbError.code !== 'PGRST116') { // PGRST116 = no rows found
            console.error('Error fetching Gmail connection from Supabase DB:', dbError);
            return NextResponse.json({ message: dbError.message || 'Failed to fetch connection' }, { status: 500 });
        }

        if (!connectionData) { // Si no se encontró el resultado
            return NextResponse.json(
                { message: 'No Gmail connection found' },
                { status: 404 }
            );
        }

        const { access_token, refresh_token } = connectionData;

        // Inicializa el cliente OAuth usando getGmailOAuthClient()
        const client = getGmailOAuthClient();

        client.setCredentials({
            access_token,
            refresh_token
        });

        // Test connection by making a simple Gmail API call
        const gmail = google.gmail({ version: 'v1', auth: client });
        const profile = await gmail.users.getProfile({ userId: 'me' });

        return NextResponse.json({
            success: true,
            email: profile.data.emailAddress,
            message: 'Connection test successful'
        });

    } catch (error) {
        console.error('Gmail connection test failed:', error);
        return NextResponse.json(
            {
                success: false,
                message: 'Gmail connection test failed',
                error: error instanceof Error ? error.message : 'Unknown error'
            },
            { status: 500 }
        );
    }
}