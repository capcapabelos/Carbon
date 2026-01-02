import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { getAccessTokenForService } from '@/lib/oauth/tokenService';
import { google } from 'googleapis';

// Configuración básica
const GCP_PROJECT_ID = process.env.GCP_PROJECT_ID;
const GMAIL_PUBSUB_TOPIC = process.env.GMAIL_PUBSUB_TOPIC;

export async function POST(request: Request) {
    // 🛡️ 1. Seguridad (Igual que en Outlook)
    const authHeader = request.headers.get('authorization');
    // Asegúrate de definir esta variable en tu .env
    const expectedToken = `Bearer ${process.env.CRON_SECRET_GMAIL}`; 

    if (!process.env.CRON_SECRET_GMAIL || authHeader !== expectedToken) {
        console.error('[Gmail Cron] Unauthorized attempt or missing CRON_SECRET_GMAIL');
        return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    try {
        // 2. Buscar usuarios conectados a Gmail
        // No necesitamos filtrar por fecha de expiración porque Gmail no nos da la fecha exacta fácilmente.
        // Como el cron corre diario y el watch dura 7 días, renovamos a todos los 'connected'.
        const { data: activeConnections, error: dbError } = await supabaseAdmin
            .from('api_connections')
            .select('user_id, profile_email')
            .eq('service_type', 'gmail')
            .eq('connection_status', 'connected');

        if (dbError) throw dbError;

        if (!activeConnections || activeConnections.length === 0) {
            return NextResponse.json({ message: 'No active Gmail connections found.' }, { status: 200 });
        }

        const report = {
            total_found: activeConnections.length,
            renewed: 0,
            failed: 0,
            errors: [] as string[]
        };

        const topicName = `projects/${GCP_PROJECT_ID}/topics/${GMAIL_PUBSUB_TOPIC}`;

        // 3. Procesar renovaciones
        // Usamos un bucle for...of para procesar secuencialmente y no saturar, 
        // o Promise.all si prefieres velocidad (aquí secuencial para mejor logging).
        for (const conn of activeConnections) {
            try {
                // A. Obtener token fresco
                const { accessToken, error: tokenError } = await getAccessTokenForService(conn.user_id, 'gmail');

                if (tokenError || !accessToken) {
                    // Si falla el refresh token (ej. usuario revocó acceso), marcamos error en DB
                    await supabaseAdmin
                        .from('api_connections')
                        .update({ connection_status: 'error', error: 'Auto-renewal failed: Token revoked or expired' })
                        .eq('user_id', conn.user_id)
                        .eq('service_type', 'gmail');
                        
                    throw new Error(`Token refresh failed for user ${conn.user_id}`);
                }

                // B. Configurar cliente de Google
                const authClient = new google.auth.OAuth2();
                authClient.setCredentials({ access_token: accessToken });
                const gmail = google.gmail({ version: 'v1', auth: authClient });

                // C. Llamar a WATCH (Esto renueva la suscripción por 7 días más)
                const response = await gmail.users.watch({
                    userId: 'me',
                    requestBody: {
                        topicName: topicName,
                        labelIds: ['INBOX'], // O los labels que uses
                    },
                });

                const newHistoryId = response.data.historyId;

                // D. Actualizar la tabla de tracking de Gmail
                // Es importante guardar el nuevo historyId y la fecha de renovación
                const { error: updateError } = await supabaseAdmin
                    .from('gmail_watch_channels')
                    .upsert({
                        user_id: conn.user_id,
                        email_address: conn.profile_email, // Asegúrate de tener este dato
                        history_id: newHistoryId,
                        last_updated: new Date().toISOString(),
                        watch_status: 'active'
                    }, { onConflict: 'user_id' });

                if (updateError) throw updateError;

                report.renewed++;
                console.log(`[Gmail Cron] Renewed watch for user ${conn.user_id} (${conn.profile_email})`);

            } catch (error: any) {
                report.failed++;
                report.errors.push(`User ${conn.user_id}: ${error.message}`);
                console.error(`[Gmail Cron] Failed for user ${conn.user_id}:`, error.message);
            }
        }

        return NextResponse.json({
            success: true,
            report
        });

    } catch (globalError: any) {
        console.error('[Gmail Cron] Global Failure:', globalError.message);
        return NextResponse.json({ error: globalError.message }, { status: 500 });
    }
}

// Bloqueo de otros métodos
export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }