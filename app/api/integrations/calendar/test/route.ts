// app/api/integrations/calendar/test/route.ts
import { NextResponse } from 'next/server';
import { google } from 'googleapis';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

// CAMBIO CLAVE: Ahora importamos getCalendarOAuthClient
import { getCalendarOAuthClient } from '@/lib/google-auth'; // Asegúrate de que esta ruta sea correcta

export async function POST(request: Request) {
    try {
        const { userId } = await request.json();

        if (!userId) {
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }

        // Get stored tokens from database - CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().select().eq().eq().single()`
        const { data: connectionData, error: dbError } = await supabaseAdmin
            .from('api_connections')
            .select('access_token, refresh_token, expires_at') // Selecciona expires_at también
            .eq('user_id', userId)
            .eq('service_type', 'calendar')
            .single();

        if (dbError && dbError.code !== 'PGRST116') { // PGRST116 = no rows found
            console.error('Error fetching Calendar connection from Supabase DB:', dbError);
            return NextResponse.json({ message: dbError.message || 'Failed to fetch connection' }, { status: 500 });
        }

        if (!connectionData) {
            return NextResponse.json(
                { message: 'No Calendar connection found' },
                { status: 404 }
            );
        }

        const { access_token, refresh_token, expires_at } = connectionData;

        // CAMBIO IMPORTANTE: Usamos getCalendarOAuthClient()
        const client = getCalendarOAuthClient();

        client.setCredentials({
            access_token,
            refresh_token
        });

        // Test connection by making a simple Calendar API call (NO CAMBIA)
        const calendar = google.calendar({ version: 'v3', auth: client });
        const calendarList = await calendar.calendarList.list({ maxResults: 1 }); // Obtener una lista de calendarios

        return NextResponse.json({
            success: true,
            calendarCount: calendarList.data.items?.length || 0,
            message: 'Connection test successful'
        });

    } catch (error) {
        console.error('Calendar connection test failed:', error);
        return NextResponse.json(
            {
                success: false,
                message: 'Calendar connection test failed',
                error: error instanceof Error ? error.message : 'Unknown error'
            },
            { status: 500 }
        );
    }
}