// app/api/integrations/calendar/connect/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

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

        console.log("Redirect URI (Calendar):", process.env.GOOGLE_CALENDAR_REDIRECT_URI);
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

        // Store status in database - CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().upsert()`
        await supabaseAdmin
            .from('api_connections') // Tu tabla de conexiones API
            .upsert(
                {
                    user_id: userId,
                    service_type: 'calendar', // Asegúrate de que esta columna sea 'service_type' en tu DB
                    connection_status: 'pending',
                    updated_at: new Date().toISOString(), // Actualiza la fecha de actualización
                    created_at: new Date().toISOString(), // Para nuevas inserciones
                },
                {
                    onConflict: 'user_id,service_type', // Columnas para detectar conflicto
                }
            )
            .select(); // Opcional: para obtener el registro insertado/actualizado

        return NextResponse.json({ authUrl });
    } catch (error) {
        console.error('Google Calendar OAuth initiation error:', error);
        return NextResponse.json(
            { message: 'Failed to initiate Calendar OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
            { status: 500 }
        );
    }
}