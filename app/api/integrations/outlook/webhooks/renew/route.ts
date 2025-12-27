import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; 
import { getAccessTokenForService } from '@/lib/oauth/tokenService';

/**
 * CONFIGURACIÓN PARA ALTO VOLUMEN
 */
const GRAPH_BASE_URL = 'https://graph.microsoft.com/v1.0/subscriptions';
const MAX_SUBSCRIPTION_MINUTES = 2800; // ~46 horas

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const cronKey = searchParams.get('cron_key');

    // 1. Verificación de Seguridad (CRON_SECRET_TOKEN)
    if (!cronKey || cronKey !== process.env.CRON_SECRET_TOKEN) {
        console.error('[CRON] Intento de acceso no autorizado');
        return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    try {
        const now = new Date();
        // Buscamos suscripciones que expiren en las próximas 12 horas
        const expirationWindow = new Date(now.getTime() + 12 * 60 * 60 * 1000).toISOString();
        const currentEnv = process.env.NODE_ENV === 'production' ? 'prod' : 'dev';

        // 2. Obtener lote de 500 suscripciones filtrando por entorno
        // El límite de 500 asegura que la función no muera por timeout en Vercel
        const { data: subscriptions, error: dbError } = await supabaseAdmin
            .from('outlook_subscriptions')
            .select('*')
            .eq('environment', currentEnv)
            .lt('expiration_datetime', expirationWindow)
            .order('expiration_datetime', { ascending: true })
            .limit(500);

        if (dbError) throw dbError;

        if (!subscriptions || subscriptions.length === 0) {
            return NextResponse.json({ 
                message: 'No hay suscripciones pendientes de renovación.',
                env: currentEnv 
            });
        }

        console.info(`[CRON] Procesando ${subscriptions.length} suscripciones para ${currentEnv}`);

        // 3. PROCESAMIENTO EN PARALELO (Optimización para miles de usuarios)
        const renewalPromises = subscriptions.map(async (sub) => {
            try {
                // Obtener token específico para cada usuario
                const { accessToken, error: tokenError } = await getAccessTokenForService(sub.user_id, 'outlook');
                
                if (tokenError || !accessToken) {
                    throw new Error(`Token fallido para usuario ${sub.user_id}`);
                }

                const newExpiry = new Date(now.getTime() + MAX_SUBSCRIPTION_MINUTES * 60 * 1000).toISOString();

                // Petición PATCH a Microsoft Graph
                const response = await fetch(`${GRAPH_BASE_URL}/${sub.subscription_id}`, {
                    method: 'PATCH',
                    headers: {
                        'Authorization': `Bearer ${accessToken}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ expirationDateTime: newExpiry })
                });

                if (!response.ok) {
                    const errorJson = await response.json();
                    // Si Microsoft dice que la sub no existe (404), la borramos de nuestra DB
                    if (response.status === 404) {
                        await supabaseAdmin.from('outlook_subscriptions').delete().eq('id', sub.id);
                        throw new Error('Suscripción inexistente en Microsoft (eliminada de DB)');
                    }
                    throw new Error(errorJson.error?.message || 'Fallo en PATCH de Graph');
                }

                // 4. Actualizar base de datos con la nueva fecha de expiración
                const { error: updateError } = await supabaseAdmin
                    .from('outlook_subscriptions')
                    .update({ 
                        expiration_datetime: newExpiry,
                        updated_at: new Date().toISOString()
                    })
                    .eq('subscription_id', sub.subscription_id);

                if (updateError) throw updateError;

                return { id: sub.subscription_id, status: 'success' };

            } catch (err: any) {
                return { id: sub.subscription_id, status: 'failed', error: err.message };
            }
        });

        // Ejecutar todas las renovaciones del lote simultáneamente
        const results = await Promise.allSettled(renewalPromises);

        const summary = {
            processed: results.length,
            success: results.filter(r => r.status === 'fulfilled' && (r.value as any).status === 'success').length,
            failed: results.filter(r => r.status === 'rejected' || (r.value as any).status === 'failed').length,
            env: currentEnv
        };

        return NextResponse.json(summary);

    } catch (error: any) {
        console.error('[CRON ERROR]:', error.message);
        return NextResponse.json({ error: 'Internal Server Error', details: error.message }, { status: 500 });
    }
}

// Bloqueo de métodos no permitidos
export async function POST() { return NextResponse.json({ message: 'Use GET' }, { status: 405 }); }