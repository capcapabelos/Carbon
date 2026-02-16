// app/api/connections/gmail/connect/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

// Importa getGmailOAuthClient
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

        // Inicializa el cliente OAuth usando getGmailOAuthClient()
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

        // CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().upsert()`
        // Store status in database
        const { error: upsertError } = await supabaseAdmin
            .from('api_connections') // Tu tabla de conexiones API
            .upsert(
                {
                    user_id: userId,
                    service_type: 'gmail', // Asegúrate de que esta columna sea 'service_type' en tu DB
                    connection_status: 'pending',
                    updated_at: new Date().toISOString(), // Actualiza la fecha de actualización
                    created_at: new Date().toISOString(), // Para nuevas inserciones
                },
                {
                    onConflict: 'user_id,service_type', // Columnas para detectar conflicto
                }
            )
            .select(); // Opcional: para obtener el registro insertado/actualizado

        if (upsertError) {
            console.error('Error upserting Gmail connection status to Supabase DB:', upsertError);
            // Decide si quieres lanzar el error o solo loguear
            throw new Error(`Failed to update connection status: ${upsertError.message}`);
        }

        return NextResponse.json({ authUrl });
    } catch (error) {
        console.error('Gmail OAuth initiation error:', error);
        return NextResponse.json(
            { message: 'Failed to initiate Gmail OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
            { status: 500 }
        );
    }
}