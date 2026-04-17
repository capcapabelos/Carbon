import { NextResponse } from 'next/server';
import { supabase } from '@/lib/logger/token-db';
import { getAccessTokenForService } from '@/lib/oauth/tokenService';
import { requirePermission } from '@/lib/graphs/auth';

const GRAPH_SUBSCRIPTION_URL = 'https://graph.microsoft.com/v1.0/subscriptions';
// Usamos 2800 minutos (aprox 46 horas) para estar seguros dentro del límite de 4230 min
const MAX_SUBSCRIPTION_MINUTES = 2800;

const OUTLOOK_RESOURCES = ['/me/messages', '/me/events'];

export async function POST(_request: Request) {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    let successCount = 0;
    let failureMessages = [];

    // 1. Obtener Access Token
    const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'outlook');
    
    if (tokenError || !accessToken) {
        return NextResponse.json(
            { message: 'Failed to obtain Outlook access token', error: tokenError },
            { status: 401 }
        );
    }

    // 2. Crear suscripciones
    for (const resource of OUTLOOK_RESOURCES) {
        try {
            const clientState = `${userId}-${Math.random().toString(36).substring(2)}`;
            // Calculamos la fecha de expiración
            const expirationDateTime = new Date(Date.now() + MAX_SUBSCRIPTION_MINUTES * 60 * 1000).toISOString();
            const base = process.env.NEXT_PUBLIC_BASE_URL;
            if (!base) throw new Error('NEXT_PUBLIC_BASE_URL is not set — cannot register Microsoft webhooks');
            const notificationUrl = `${base.replace(/\/+$/, '')}/api/integrations/microsoft/webhooks/listener`;

            const subscriptionPayload = {
                changeType: 'created,updated,deleted',
                notificationUrl: notificationUrl,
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
                console.error('Graph Error:', subscriptionData);
                throw new Error(subscriptionData.error?.message || `Graph API failed for resource ${resource}.`);
            }

            // ============================================================
            // 3. GUARDAR EN SUPABASE (CORREGIDO)
            // ============================================================
            // Aquí mapeamos los datos EXACTAMENTE como los definimos en el SQL
            
            const { error: dbError } = await supabase.from('outlook_subscriptions')
                .insert({
                    user_id: userId,
                    subscription_id: subscriptionData.id,        // ID que devuelve Microsoft
                    resource: resource,
                    change_type: 'created,updated,deleted',      // Requerido por la tabla
                    notification_url: notificationUrl,
                    expiration_datetime: subscriptionData.expirationDateTime, // Nombre de columna correcto
                    client_state: clientState,
                    subscription_data: subscriptionData           // Guardamos todo el JSON por si acaso (incluye tenantId)
                });
                // NOTA: Cambié .upsert por .insert para simplificar la prueba.
                // Si quieres evitar duplicados, asegúrate de borrar suscripciones viejas antes
                // o manejar la lógica de borrado de Graph antes de crear una nueva.

            if (dbError) {
                console.error(`Error saving subscription to DB for ${resource}:`, dbError);
                failureMessages.push(`DB_FAIL:${resource} - ${dbError.message}`);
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
