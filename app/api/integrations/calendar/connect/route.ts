// app/api/integrations/calendar/connect/route.ts // <--- ¡SUGERENCIA: Cambiar el nombre del archivo para que coincida con la API!
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { google } from 'googleapis';

// Asegúrate de que estas variables de entorno estén correctamente definidas
// y que GOOGLE_CALENDAR_REDIRECT_URI apunte a tu ruta de callback de Calendar.
const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CALENDAR_CLIENT_ID,
    process.env.GOOGLE_CALENDAR_CLIENT_SECRET,
    process.env.GOOGLE_CALENDAR_REDIRECT_URI
);

export async function POST(request: Request) {
    try {
        const { userId } = await request.json();

        if (!userId) {
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }

        console.log("Redirect URI (Calendar):", process.env.GOOGLE_CALENDAR_REDIRECT_URI); // Mensaje más específico
        const authUrl = oauth2Client.generateAuthUrl({
            access_type: 'offline',
            scope: [
                'https://www.googleapis.com/auth/calendar', // <--- ¡ESTE ES EL SCOPE CORRECTO PARA ACCESO COMPLETO!
                'email',
                'profile'
            ],
            state: userId,
            prompt: 'consent',
        });

        // Store status in database
        await query(
            `INSERT INTO api_connections (user_id, service_type, connection_status)
             VALUES ($1, 'calendar', $2)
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
        console.error('OAuth initiation error (Calendar):', error); // Mensaje más específico
        return NextResponse.json(
            { message: 'Failed to initiate Calendar OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
            { status: 500 }
        );
    }
}