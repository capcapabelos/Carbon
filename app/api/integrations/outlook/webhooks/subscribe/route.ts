import { NextResponse } from 'next/server';
import { supabase } from '@/lib/token-db';
import { getAccessTokenForService } from '@/lib/oauth/tokenService';

const GRAPH_SUBSCRIPTION_URL = 'https://graph.microsoft.com/v1.0/subscriptions';
// Usamos 2800 minutos (aprox 46 horas) para estar seguros dentro del límite de 4230 min
const MAX_SUBSCRIPTION_MINUTES = 2800;

const OUTLOOK_RESOURCES = ['/me/messages', '/me/events'];

export async function POST(request: Request) {
    const { userId } = await request.json();

    if (!userId) {
        return NextResponse.json({ message: 'User ID is required' }, { status: 400 });
    }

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

    // --- MEJORA DE SEGURIDAD PARA LA URL (EVITA TEMPORARY REDIRECT) ---
    // Limpiamos cualquier slash final de la base URL para evitar dobles slashes //
    const cleanBaseUrl = process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "");
    // Definimos la ruta del listener. IMPORTANTE: Sin slash final para evitar redirecciones 307 de Next.js
    const notificationUrl = `${cleanBaseUrl}/api/integrations/outlook/webhooks/listener`;
    // -----------------------------------------------------------------

    // 2. Crear suscripciones
    for (const resource of OUTLOOK_RESOURCES) {
        try {
            const clientState = `${userId}-${Math.random().toString(36).substring(2)}`;
            // Calculamos la fecha de expiración
            const expirationDateTime = new Date(Date.now() + MAX_SUBSCRIPTION_MINUTES * 60 * 1000).toISOString();

            const subscriptionPayload = {
                changeType: 'created,updated,deleted',
                notificationUrl: notificationUrl,
                resource: resource,
                expirationDateTime: expirationDateTime,
                clientState: clientState
            };

            // Log de depuración para verificar la URL exacta en los logs de Vercel
            console.log(`Subscribing resource ${resource} to URL: ${notificationUrl}`);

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
                console.error(`Graph Error for ${resource}:`, subscriptionData);
                throw new Error(subscriptionData.error?.message || `Graph API failed for resource ${resource}.`);
            }

            // ============================================================
            // 3. GUARDAR EN SUPABASE
            // ============================================================
            const { error: dbError } = await supabase.from('outlook_subscriptions')
                .insert({
                    user_id: userId,
                    subscription_id: subscriptionData.id,        // ID que devuelve Microsoft
                    resource: resource,
                    change_type: 'created,updated,deleted',      // Requerido por la tabla
                    notification_url: notificationUrl,
                    expiration_datetime: subscriptionData.expirationDateTime, 
                    client_state: clientState,
                    subscription_data: subscriptionData           
                });

            if (dbError) {
                console.error(`Error saving subscription to DB for ${resource}:`, dbError);
                failureMessages.push(`DB_FAIL:${resource} - ${dbError.message}`);
            } else {
                successCount++;
                console.log(`Successfully created and saved subscription for ${resource}`);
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