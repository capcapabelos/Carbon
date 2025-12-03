// app/api/integrations/outlook/webhooks/renew-outlook/route.ts

import { NextResponse } from 'next/server';
import { supabase } from '@/lib/token-db'; // Usa tu cliente Supabase

// Constante para el máximo de días que Outlook permite en una renovación (max 3 días)
const RENEWAL_DAYS = 3;
const MS_IN_DAY = 24 * 60 * 60 * 1000;

// Importa tu función para obtener el token y la función de la Graph API (necesitas crear esta)
import { getAccessTokenForService } from '@/lib/oauth/tokenService'; 
// import { renewSubscriptionInGraph } from '@/lib/outlook/graph-api'; // Necesitas esta función

/**
 * Función que realiza la renovación de la suscripción
 */
async function renewSubscriptionInGraph(subscriptionId: string, accessToken: string) {
    const newExpirationDate = new Date(Date.now() + RENEWAL_DAYS * MS_IN_DAY).toISOString();
    
    // Aquí va la llamada PATCH a: 
    // https://graph.microsoft.com/v1.0/subscriptions/{subscriptionId}
    const response = await fetch(
        `https://graph.microsoft.com/v1.0/subscriptions/${subscriptionId}`,
        {
            method: 'PATCH',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                // La propiedad para extender es 'expirationDateTime'
                expirationDateTime: newExpirationDate,
            }),
        }
    );
    
    if (!response.ok) {
        throw new Error(`Graph API renewal failed for ${subscriptionId}: ${response.statusText}`);
    }
    
    return newExpirationDate;
}

export async function POST(request: Request) {
    // 1. Verificación de Seguridad (CRUCIAL)
    const secret = request.headers.get('X-Cron-Secret');
    if (secret !== process.env.CRON_SECRET_TOKEN) {
        return new NextResponse('Unauthorized: Invalid secret token', { status: 401 });
    }

    try {
        // 2. Definir el umbral de expiración
        // Buscamos suscripciones que expiren en menos de 24 horas (para renovarlas por 3 días más)
        const expirationThreshold = new Date(Date.now() + 1 * MS_IN_DAY).toISOString();

        // 3. Consultar la DB por suscripciones a renovar
        const { data: subscriptions, error } = await supabase
            .from('outlook_subscriptions')
            .select('id, user_id, subscription_id') // Asegúrate de tener estas columnas
            .lt('expiration_date', expirationThreshold); // Filtra las que expiran pronto

        if (error) {
            console.error('Database query error:', error);
            throw new Error('Database query failed');
        }

        if (!subscriptions || subscriptions.length === 0) {
            console.log('No subscriptions found for renewal.');
            return NextResponse.json({ message: 'No subscriptions to renew', renewedCount: 0 });
        }
        
        const renewalPromises = subscriptions.map(async (sub) => {
            const { user_id, subscription_id: outlookSubscriptionId, id: dbRecordId } = sub;
            try {
                // Obtener un Access Token fresco
                const { accessToken, error: tokenError } = await getAccessTokenForService(user_id, 'outlook');
                if (tokenError || !accessToken) {
                    throw new Error(`Failed to get token for user ${user_id}: ${tokenError}`);
                }
                
                // Renovar en Microsoft Graph
                const newDate = await renewSubscriptionInGraph(outlookSubscriptionId, accessToken);
                
                // Actualizar la fecha de expiración en tu DB (Supabase)
                await supabase
                    .from('outlook_subscriptions')
                    .update({ expiration_date: newDate })
                    .eq('id', dbRecordId);
                
                return { success: true, subscriptionId: outlookSubscriptionId };
            } catch (e: any) {
                console.error(`Renewal failed for ${outlookSubscriptionId}: ${e.message}`);
                // Podrías añadir lógica aquí para notificar al usuario que su suscripción falló.
                return { success: false, subscriptionId: outlookSubscriptionId, error: e.message };
            }
        });

        const results = await Promise.all(renewalPromises);
        const renewedCount = results.filter(r => r.success).length;

        return NextResponse.json({
            message: `Renewal process completed. Renewed ${renewedCount} of ${subscriptions.length} subscriptions.`,
            renewedCount,
            results,
        });

    } catch (error) {
        console.error('Fatal error during cron job:', error);
        return new NextResponse('Internal Server Error', { status: 500 });
    }
}