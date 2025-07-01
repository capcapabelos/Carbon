// app/api/connections/gmail/connect/route.ts
import { NextResponse } from 'next/server';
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

        // CAMBIO CLAVE: Inicializa el cliente OAuth usando getGmailOAuthClient()
        const client = getGmailOAuthClient();

        const authUrl = client.generateAuthUrl({
            access_type: 'offline',
            scope: [
                'https://www.googleapis.com/auth/gmail.send',
                'https://www.googleapis.com/auth/gmail.readonly',
                'https://www.googleapis.com/auth/gmail.modify',
                'email',
                'profile'
            ],
            state: userId,
            prompt: 'consent',
        });

        // Store status in database
        await query(
            `INSERT INTO api_connections (user_id, service_type, connection_status)
             VALUES ($1, 'gmail', $2)
             ON CONFLICT (user_id, service_type)
             DO UPDATE SET
               connection_status = EXCLUDED.connection_status,
               updated_at = NOW()`,
            [
                userId,
                'pending',
            ]
        );

        return NextResponse.json({ authUrl });
    } catch (error) {
        console.error('Gmail OAuth initiation error:', error); // Mensaje más específico
        return NextResponse.json(
            { message: 'Failed to initiate Gmail OAuth', error: error instanceof Error ? error.message : 'Unknown error' }, // Mensaje más específico
            { status: 500 }
        );
    }
}