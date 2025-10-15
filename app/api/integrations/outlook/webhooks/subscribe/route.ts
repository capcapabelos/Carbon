// app/api/integrations/outlook/webhooks/subscribe/route.ts

import { NextResponse } from 'next/server';
import { supabase } from '@/lib/token-db'; // Cliente Supabase para el lado del servidor
// Asumo que tienes una función para obtener un token de acceso válido (JIT Refresh)
import { getAccessTokenForService } from '@/lib/oauth/tokenService'; 

// URL base de la API de Microsoft Graph para suscripciones
const GRAPH_SUBSCRIPTION_URL = 'https://graph.microsoft.com/v1.0/subscriptions';
// Máximo de suscripción en Graph es 4230 minutos (72 horas menos 30 min)
// Usamos 48 horas (2 días) para un margen de seguridad antes de la renovación por Cron Job
const MAX_SUBSCRIPTION_MINUTES = 48 * 60; 

// Recursos de Outlook que queremos monitorear
// Se pueden añadir más recursos si es necesario (ej: /me/contacts)
const OUTLOOK_RESOURCES = ['/me/messages', '/me/events'];


export async function POST(request: Request) {
    const { userId } = await request.json();

    if (!userId) {
        return NextResponse.json({ message: 'User ID is required' }, { status: 400 });
    }

    let successCount = 0;
    let failureMessages = [];

    // 1. Obtener un Access Token válido
    const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'outlook');
    
    if (tokenError || !accessToken) {
        return NextResponse.json(
            { message: 'Failed to obtain Outlook access token', error: tokenError }, 
            { status: 401 }
        );
    }

    // 2. Crear suscripciones para cada recurso
    for (const resource of OUTLOOK_RESOURCES) {
        try {
            // El clientState es un secreto para verificar que la notificación proviene de Graph
            // Lo hacemos único y simple para este caso.
            const clientState = `${userId}-${Math.random().toString(36).substring(2)}`;
            const expirationDateTime = new Date(Date.now() + MAX_SUBSCRIPTION_MINUTES * 60 * 1000).toISOString();

            const subscriptionPayload = {
                changeType: 'created,updated,deleted',
                notificationUrl: `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/outlook/webhooks/listener`, // Tu URL Listener
                resource: resource, 
                expirationDateTime: expirationDateTime,
                clientState: clientState
            };

            const graphResponse = await fetch(GRAPH_SUBSCRIPTION_URL, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${accessToken}`, 
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(subscriptionPayload)
            });
            
            const subscriptionData = await graphResponse.json();

            if (!graphResponse.ok) {
                throw new Error(subscriptionData.error?.message || `Graph API failed for resource ${resource}.`);
            }

            // 3. Guardar la suscripción en Supabase (tabla outlook_subscriptions)
            const { data: dbData, error: dbError } = await supabase.from('outlook_subscriptions')
                .upsert({
                    id: subscriptionData.id,
                    user_id: userId,
                    expiration_date: subscriptionData.expirationDateTime,
                    resource: resource,
                    client_state: clientState,
                    tenant_id: subscriptionData.tenantId, // Guardar el tenantId por si acaso
                }, { onConflict: 'user_id,resource' });

            if (dbError) {
                console.error(`Error saving subscription to DB for ${resource}:`, dbError);
                failureMessages.push(`DB_FAIL:${resource}`);
            } else {
                successCount++;
            }

        } catch (error: any) {
            console.error(`Failed to subscribe to ${resource} for user ${userId}:`, error.message);
            failureMessages.push(`${resource} error: ${error.message}`);
        }
    }

    if (successCount > 0) {
        return NextResponse.json({ 
            success: true, 
            message: `Successfully subscribed to ${successCount} out of ${OUTLOOK_RESOURCES.length} resources.`,
            failures: failureMessages
        });
    } else {
        return NextResponse.json(
            { success: false, message: 'Failed to subscribe to any Outlook resource.', failures: failureMessages }, 
            { status: 500 }
        );
    }
}