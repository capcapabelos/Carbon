// app/api/integrations/gmail/test/route.ts
import { NextResponse } from 'next/server';
import { google } from 'googleapis';
import { query } from '@/lib/db';
// CAMBIO CLAVE: Importa getGmailOAuthClient en lugar de getOAuthClient
import { getGmailOAuthClient } from '@/lib/google-auth'; // Asegúrate de que esta ruta sea correcta

export async function POST(request: Request) {
    try {
        const { userId } = await request.json();

        if (!userId) {
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }

        // Get stored tokens from database
        const result = await query(
            'SELECT access_token, refresh_token FROM api_connections WHERE user_id = $1 AND service_type = $2',
            [userId, 'gmail'] // Correcto: service_type es 'gmail'
        );

        if (result.rows.length === 0) {
            return NextResponse.json(
                { message: 'No Gmail connection found' },
                { status: 404 }
            );
        }

        const { access_token, refresh_token } = result.rows[0];

        // CAMBIO CLAVE: Inicializa el cliente OAuth usando getGmailOAuthClient()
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
        console.error('Gmail connection test failed:', error); // Mensaje más específico
        return NextResponse.json(
            {
                success: false,
                message: 'Gmail connection test failed', // Mensaje más específico
                error: error instanceof Error ? error.message : 'Unknown error'
            },
            { status: 500 }
        );
    }
}