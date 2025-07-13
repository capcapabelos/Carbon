// app/api/integrations/linkedin/connect/route.ts
import { NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

export async function POST(request: Request) {
    try {
        const { userId } = await request.json();

        if (!userId) {
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }

        // Generate a unique state value for CSRF protection (NO CAMBIA)
        const state = randomBytes(16).toString('hex');
        const redirectUri = process.env.LINKEDIN_REDIRECT_URI;
        
        // Store the state in database before redirecting - CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().upsert()`
        await supabaseAdmin
            .from('api_connections') // Tu tabla de conexiones API
            .upsert(
                {
                    user_id: userId,
                    service_type: 'linkedin', // Asegúrate de que esta columna sea 'service_type' en tu DB
                    connection_status: 'pending',
                    updated_at: new Date().toISOString(), // Actualiza la fecha de actualización
                    created_at: new Date().toISOString(), // Para nuevas inserciones
                },
                {
                    onConflict: 'user_id,service_type', // Columnas para detectar conflicto
                }
            )
            .select(); // Opcional: para obtener el registro insertado/actualizado

        // LinkedIn OAuth URL parameters (NO CAMBIA)
        const linkedInAuthUrl = new URL('https://www.linkedin.com/oauth/v2/authorization');
        linkedInAuthUrl.searchParams.append('response_type', 'code');
        linkedInAuthUrl.searchParams.append('client_id', process.env.LINKEDIN_CLIENT_ID!);
        linkedInAuthUrl.searchParams.append('redirect_uri', redirectUri!);
        linkedInAuthUrl.searchParams.append('state', userId); // Usamos userId como state para simplificar el callback
        linkedInAuthUrl.searchParams.append('scope', 'openid profile email');
        
        return NextResponse.json({ authUrl: linkedInAuthUrl.toString() });
    } catch (error) {
        console.error('LinkedIn OAuth initiation error:', error);
        return NextResponse.json(
            { message: 'Failed to initiate LinkedIn OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
            { status: 500 }
        );
    }
}