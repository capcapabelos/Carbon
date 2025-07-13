// app/api/integrations/notion/connect/route.ts
import { NextResponse } from 'next/server';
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

        const CLIENT_ID = process.env.NEXT_PUBLIC_NOTION_CLIENT_ID;
        const REDIRECT_URI = process.env.NEXT_PUBLIC_NOTION_REDIRECT_URI; // Lee el valor de la ENV

        if (!CLIENT_ID || !REDIRECT_URI) {
            console.error('ERROR: Notion client credentials or redirect URI not configured.');
            throw new Error('Notion client credentials or redirect URI missing');
        }

        // Construir la URL de autorización de Notion (NO CAMBIA)
        const authUrl = `https://api.notion.com/v1/oauth/authorize?client_id=${CLIENT_ID}&response_type=code&owner=user&redirect_uri=${REDIRECT_URI}&state=${userId}`;

        // Store status in database - CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().upsert()`
        await supabaseAdmin
            .from('api_connections') // Tu tabla de conexiones API
            .upsert(
                {
                    user_id: userId,
                    service_type: 'notion', // Asegúrate de que esta columna sea 'service_type' en tu DB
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
        console.error('Notion OAuth initiation error:', error);
        return NextResponse.json(
            { message: 'Failed to initiate Notion OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
            { status: 500 }
        );
    }
}

// Explicitly declare other unsupported methods (NO CAMBIAN)
export async function GET() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}