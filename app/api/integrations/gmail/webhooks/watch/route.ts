// app/api/integrations/gmail/webhooks/watch/route.ts

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; 
import { getAccessTokenForService } from '@/lib/oauth/tokenService'; // Asume que esto obtiene el token de Gmail
import { google } from 'googleapis';

// --- CONSTANTES DE CONFIGURACIÓN ---
// El ID de tu proyecto de GCP y el ID del Topic de Pub/Sub
const GCP_PROJECT_ID = process.env.GCP_PROJECT_ID; 
const GMAIL_PUBSUB_TOPIC = process.env.GMAIL_PUBSUB_TOPIC;
// ------------------------------------

export async function POST(request: Request) {
    const { userId } = await request.json();

    if (!userId || !GCP_PROJECT_ID || !GMAIL_PUBSUB_TOPIC) {
        return NextResponse.json(
            { message: 'User ID or environment configuration (GCP_PROJECT_ID/GMAIL_PUBSUB_TOPIC) is missing' }, 
            { status: 400 }
        );
    }

    try {
        // 1. Obtener Access Token válido (JIT Refresh)
        const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'gmail');
        
        if (tokenError || !accessToken) {
            console.error(`[Gmail Watch] Failed to obtain token for user ${userId}. Error: ${tokenError}`);
            return NextResponse.json(
                { message: 'Failed to obtain Gmail access token', error: tokenError }, 
                { status: 401 }
            );
        }

        // 2. Inicializar el cliente de Gmail con el token
        const authClient = new google.auth.OAuth2();
        authClient.setCredentials({ access_token: accessToken });
        const gmail = google.gmail({ version: 'v1', auth: authClient });
        
        // 3. Llamada al método watch de Gmail
        const topicName = `projects/${GCP_PROJECT_ID}/topics/${GMAIL_PUBSUB_TOPIC}`;
        
        const response = await gmail.users.watch({
            userId: 'me', // Referencia al usuario autenticado por el token
            requestBody: {
                topicName: topicName,
                // 🛑 CORRECCIÓN: Se elimina 'clientToken: userId' para resolver el error de tipado (TypeScript).
                // La identificación del usuario se hará por el email en el listener.
                // Etiquetas a monitorear: INBOX para correos nuevos/modificados
                labelIds: ['INBOX'], 
            },
        });
        
        // El historyId es el punto de partida para la sincronización.
        const historyId = response.data.historyId; 
        
        if (!historyId) {
             throw new Error("Gmail watch response did not contain a historyId.");
        }

        // 4. Obtener el email del usuario desde la conexión guardada (CRÍTICO para el Listener)
        const { data: connectionData } = await supabaseAdmin
            .from('api_connections')
            .select('profile_email')
            .eq('user_id', userId)
            .eq('service_type', 'gmail')
            .single();

        const userEmail = connectionData?.profile_email || null;


        // 5. Guardar el canal de watch en Supabase (tabla gmail_watch_channels)
        const { error: dbError } = await supabaseAdmin
            .from('gmail_watch_channels') 
            .upsert(
                {
                    user_id: userId,
                    email_address: userEmail, // Guardamos el email para buscar en el Listener
                    history_id: historyId,
                    last_updated: new Date().toISOString(),
                    // Mantenemos client_token aquí ya que es campo de la DB
                    client_token: userId, 
                    watch_status: 'active'
                },
                { onConflict: 'user_id' }
            );

        if (dbError) {
            console.error(`[Gmail Watch] Error saving watch channel to DB for ${userId}:`, dbError);
            throw new Error('Failed to save watch data to database.');
        }

        return NextResponse.json({ 
            success: true, 
            message: 'Gmail watch subscription successful.',
            historyId: historyId
        });

    } catch (error) {
        console.error(`[Gmail Watch] Critical error establishing watch for user ${userId}:`, error);
        return NextResponse.json(
            { success: false, message: 'Failed to subscribe to Gmail watch.', error: error instanceof Error ? error.message : 'Unknown error' }, 
            { status: 500 }
        );
    }
}

// Bloquea otros métodos
export async function GET() { 
    return NextResponse.json({ message: 'Method not allowed (Use POST)' }, { status: 405 }); 
}

export async function PUT() { 
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); 
}

export async function DELETE() { 
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); 
}