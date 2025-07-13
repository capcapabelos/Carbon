// app/api/integrations/drive/test/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

import { google } from 'googleapis';

// --- NUEVO: Validar CLIENT_ID y SECRET para Drive antes de usarlos ---
if (!process.env.GOOGLE_DRIVE_CLIENT_ID) { // Asegúrate de que usas GOOGLE_DRIVE_CLIENT_ID aquí
    throw new Error('Missing GOOGLE_DRIVE_CLIENT_ID environment variable.');
}
if (!process.env.GOOGLE_DRIVE_CLIENT_SECRET) { // Asegúrate de que usas GOOGLE_DRIVE_CLIENT_SECRET aquí
    throw new Error('Missing GOOGLE_DRIVE_CLIENT_SECRET environment variable.');
}
// Asumimos que no necesitas un redirect_uri para la inicialización del cliente de prueba
// si solo vas a setear credenciales. Si lo necesitas, deberás definirlo.
const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_DRIVE_CLIENT_ID,
    process.env.GOOGLE_DRIVE_CLIENT_SECRET,
    // process.env.GOOGLE_DRIVE_REDIRECT_URI // Puede que no sea necesario para este caso de uso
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

        // Get stored tokens from database - CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().select().eq().eq().single()`
        const { data: connectionData, error: dbError } = await supabaseAdmin
            .from('api_connections')
            .select('access_token, refresh_token, expires_at') // Selecciona expires_at para validación si es necesario
            .eq('user_id', userId)
            .eq('service_type', 'drive')
            .single();

        if (dbError && dbError.code !== 'PGRST116') { // PGRST116 = no rows found
            console.error('Error fetching Drive connection from Supabase DB:', dbError);
            return NextResponse.json({ message: dbError.message || 'Failed to fetch connection' }, { status: 500 });
        }

        if (!connectionData) {
            return NextResponse.json(
                { message: 'No Drive connection found' },
                { status: 404 }
            );
        }
        console.log(connectionData); // Loguea los datos obtenidos de Supabase

        const { access_token, refresh_token, expires_at } = connectionData;

        // Opcional: Verificar si el token está expirado antes de usarlo
        // const isExpired = expires_at && new Date(expires_at) < new Date();
        // if (isExpired && refresh_token) {
        //     // Aquí podrías intentar refrescar el token si tienes la lógica
        //     // o simplemente devolver que está expirado para que el frontend lo maneje.
        // }


        // Initialize OAuth client (NO CAMBIA)
        oauth2Client.setCredentials({
            access_token: access_token, // Ya es string
            refresh_token: refresh_token // Ya es string o null
        });

        // Test connection by listing a single file (NO CAMBIA)
        const drive = google.drive({ version: 'v3', auth: oauth2Client });
        const response = await drive.files.list({
            pageSize: 1,
            fields: 'files(id,name)'
        });

        return NextResponse.json({
            success: true,
            files: response.data.files,
            message: 'Connection test successful'
        });

    } catch (error) {
        console.error('Drive connection test failed:', error);
        return NextResponse.json(
            {
                success: false,
                message: 'Connection test failed',
                error: error instanceof Error ? error.message : 'Unknown error'
            },
            { status: 500 }
        );
    }
}