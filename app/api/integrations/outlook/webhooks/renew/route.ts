// app/api/integrations/outlook/webhooks/renew/route.ts
import { NextResponse } from 'next/server';
import { db } from '@/lib/token-db';
import { getAccessTokenForService } from '@/lib/oauth/tokenService';

const GRAPH_API_BASE_URL = 'https://graph.microsoft.com/v1.0';
// Las suscripciones tienen una duración máxima de 4230 minutos (2.9 días), 
// renovaremos a 48 horas para seguridad.
const RENEWAL_MINUTES = 48 * 60; 

/**
 * Endpoint para renovar todas las suscripciones de Outlook activas.
 * Debe ser llamado por un Cron Job (ej. Vercel Cron, GitHub Actions, etc.).
 */
export async function POST() {
    console.log("--- INICIANDO RENOVACIÓN DE SUSCRIPCIONES OUTLOOK ---");
    let renewals = 0;
    let failures = 0;
    
    try {
        // 1. Obtener TODAS las suscripciones activas de la base de datos
        // Usamos .select('*') para obtener toda la información, incluyendo subscription_id y user_id.
        const { data: subscriptions, error: dbError } = await db
            .from('outlook_subscriptions')
            .select('*');

        if (dbError) {
            console.error('Error al obtener suscripciones de la DB:', dbError);
            return NextResponse.json({ message: 'Error de DB', success: false }, { status: 500 });
        }
        
        // 2. Iterar sobre cada suscripción y renovarla
        for (const sub of subscriptions) {
            const userId = sub.user_id;
            const subscriptionId = sub.subscription_id;

            if (!subscriptionId || !userId) {
                console.warn(`Suscripción incompleta para userId ${userId}. Saltando.`);
                failures++;
                continue;
            }

            try {
                // Obtener el Access Token (requerido para renovar la suscripción de ese usuario)
                const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'outlook');
                if (tokenError || !accessToken) {
                    console.error(`❌ Renovación fallida para ${userId}: No se pudo obtener el token. Error: ${tokenError}`);
                    failures++;
                    continue;
                }

                // Calcular la nueva fecha de expiración (2 días a partir de ahora)
                const newExpirationDate = new Date();
                newExpirationDate.setMinutes(newExpirationDate.getMinutes() + RENEWAL_MINUTES);

                const renewPayload = {
                    expirationDateTime: newExpirationDate.toISOString()
                };

                // Llamada a la API de Microsoft Graph para renovar
                const renewUrl = `${GRAPH_API_BASE_URL}/subscriptions/${subscriptionId}`;
                const renewResponse = await fetch(renewUrl, {
                    method: 'PATCH', // Usamos PATCH para modificar la expiración
                    headers: {
                        'Authorization': `Bearer ${accessToken}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(renewPayload)
                });
                
                if (renewResponse.ok) {
                    console.log(`✅ Suscripción ${subscriptionId} renovada para userId: ${userId}`);
                    renewals++;
                    
                    // Opcional: Actualizar la DB con la nueva expiración si Graph no lo hace
                    // await db.from('outlook_subscriptions').update({ expires_at: newExpirationDate }).eq('subscription_id', subscriptionId);

                } else {
                    const errorDetails = await renewResponse.json();
                    // IMPORTANTE: Si Graph devuelve 404 (Not Found), la suscripción expiró o fue eliminada
                    if (renewResponse.status === 404 || renewResponse.status === 410) {
                        console.warn(`⚠️ Suscripción ${subscriptionId} expirada/eliminada en Graph. Eliminando de DB.`);
                        await db.from('outlook_subscriptions').delete().eq('subscription_id', subscriptionId);
                    }
                    console.error(`❌ Error en PATCH para ${userId} (ID: ${subscriptionId}). Status: ${renewResponse.status}. Error: ${JSON.stringify(errorDetails)}`);
                    failures++;
                }

            } catch (error) {
                console.error(`FATAL ERROR procesando renovación para userId ${userId}:`, error);
                failures++;
            }
        }
    } catch (globalError) {
        console.error('Error fatal al iniciar el proceso de renovación:', globalError);
        failures++;
    }

    console.log("--- RENOVACIÓN FINALIZADA ---");
    return NextResponse.json({ 
        message: 'Proceso de renovación masiva completado.', 
        renewals_count: renewals, 
        failures_count: failures 
    });
}