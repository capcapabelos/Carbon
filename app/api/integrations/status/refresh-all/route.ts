// api/integrations/status/refresh-all/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db'; 
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; 
import { SupabaseClient } from '@supabase/supabase-js';

// --- CONFIGURACIÓN Y CONSTANTES ---
// URL base para renovar suscripciones de Microsoft Graph
const GRAPH_SUBSCRIPTION_URL = 'https://graph.microsoft.com/v1.0/subscriptions/';
// Renovaremos la suscripción para que expire en 48 horas (48 * 60 * 60 * 1000 ms)
const RENEWAL_PERIOD_MS = 48 * 60 * 60 * 1000; 

// Lista DEFINITIVA de servicios (incluye outlook)
const SERVICE_TYPES = [
    'shopify',
    'calendar',
    'outlook', // ¡NUEVO SERVICIO!
    'facebook',
    'instagram',
    'gmail',
    'drive',
    'notion',
];
// ------------------------------------


// --- LÓGICA DE RENOVACIÓN DE WEBHOOKS ---

/**
 * Llama a Microsoft Graph para renovar una suscripción de webhook y actualiza la DB.
 */
async function renewOutlookSubscription(userId: string, subscription: any, accessToken: string) {
    // La nueva expiración será la fecha actual más el periodo de renovación
    const expiresAt = new Date(Date.now() + RENEWAL_PERIOD_MS);
    
    try {
        const response = await fetch(GRAPH_SUBSCRIPTION_URL + subscription.id, {
            method: 'PATCH',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                // La API de Graph solo necesita la nueva fecha de expiración para renovar
                expirationDateTime: expiresAt.toISOString(), 
            })
        });

        if (!response.ok) {
            const errorData = await response.json();
            // Si el error es 'Recurso no encontrado' o el ID de suscripción es inválido, eliminamos la suscripción de nuestra DB.
            if (errorData.error?.code === 'ResourceNotFound') {
                 console.warn(`[Cron - Outlook] Subscription ${subscription.id} not found in Graph, deleting from DB.`);
                 await supabase.from('outlook_subscriptions').delete().eq('id', subscription.id);
                 return { success: false, message: 'Subscription deleted from DB (Not found in Graph).' };
            }
            throw new Error(errorData.error?.message || `Failed to renew subscription ID: ${subscription.id}`);
        }

        // Suscripción renovada con éxito, ahora actualizamos la tabla de suscripciones en Supabase.
        const { error: updateError } = await supabase.from('outlook_subscriptions')
            .update({ expiration_date: expiresAt.toISOString() })
            .eq('id', subscription.id);

        if (updateError) {
            console.error(`[Cron - Outlook] Error updating DB after renewal for ${subscription.id}:`, updateError);
            return { success: false, message: 'DB update failed.' };
        }

        return { success: true, message: 'Subscription renewed successfully.' };

    } catch (error) {
        console.log(`[Cron - Outlook] Critical error renewing subscription ${subscription.id} for user ${userId}.`);
        // No borramos la suscripción aquí, solo si Graph explícitamente dice que no existe.
        return { success: false, message: error instanceof Error ? error.message : 'Unknown renewal error.' };
    }
}

// --- RUTA PRINCIPAL DE CRON JOB ---

export async function GET() {
    try {
        // 1) Obtener todos los user_id únicos con integraciones activas desde Supabase
        const { data: allConnectionsRaw, error: allConnectionsError } = await supabase
            .from('api_connections')
            .select('user_id');

        if (allConnectionsError) {
            console.error('Error fetching user_ids from Supabase:', allConnectionsError);
            throw new Error('Failed to fetch users for refresh.');
        }
        
        const uniqueUserIdsSet = new Set<string>();
        allConnectionsRaw.forEach((row: any) => {
            if (row.user_id) {
                uniqueUserIdsSet.add(row.user_id);
            }
        });
        const users = Array.from(uniqueUserIdsSet);

        const refreshSummary: {
            [userId: string]: {
                refreshed: string[];
                failed: string[];
                renewed: string[]; // Añadir para rastrear la renovación de webhooks
            };
        } = {};

        console.log(`[Cron Refresh] Iniciando proceso de refresco para ${users.length} usuarios.`);

        for (const userId of users) {
            refreshSummary[userId] = { refreshed: [], failed: [], renewed: [] };

            // 2) Para cada usuario, obtener sus conexiones
            const { data: userConnections, error: userConnectionsError } = await supabase.from('api_connections')
                .select('*')
                .eq('user_id', userId)
                .in('service_type', SERVICE_TYPES);

            if (userConnectionsError) continue;

            const connectionsMap = new Map<string, any>();
            userConnections.forEach((row: any) => { connectionsMap.set(row.service_type, row); });

            let outlookAccessToken: string | null = null; // Guardamos el token de Outlook aquí
            
            for (const serviceType of SERVICE_TYPES) {
                const connection = connectionsMap.get(serviceType);

                // Define qué servicios requieren refresco de tokens (todos los OAuth).
                const requiresOAuthRefresh = (
                    serviceType === 'calendar' || 
                    serviceType === 'gmail' || 
                    serviceType === 'drive' || 
                    serviceType === 'outlook' || 
                    serviceType === 'facebook' || 
                    serviceType === 'instagram'
                );
                
                if (!connection || !connection.refresh_token || !requiresOAuthRefresh) continue;

                let expires_at = connection.expires_at ? new Date(connection.expires_at) : null;
                // Refrescar si expira en menos de 5 minutos O si ya ha expirado
                const needsTokenRefresh = !expires_at || (expires_at.getTime() - Date.now() < 5 * 60 * 1000) || (expires_at.getTime() < Date.now());
                
                let currentAccessToken = connection.access_token;
                let tokenFailed = false;

                // 2.1) Lógica de Refresco de Access Token (si es necesario)
                if (needsTokenRefresh) {
                    try {
                        const { accessToken: newAccess, expiresAt: newExpires } = await refreshAccessToken(serviceType, connection.refresh_token);

                        if (newAccess && newExpires) {
                            // Actualizar token en DB y variables locales
                            const { error: updateError } = await db.collection('api_connections')
                                .doc(`${userId}_${serviceType}`)
                                .update({
                                    access_token: newAccess,
                                    expires_at: newExpires.toISOString(), 
                                    connection_status: 'connected',
                                    updated_at: new Date().toISOString(),
                                });

                            if (updateError) {
                                console.error(`[Cron Refresh - ${userId}] Error al actualizar Supabase para ${serviceType}:`, updateError);
                                refreshSummary[userId].failed.push(serviceType);
                            } else {
                                currentAccessToken = newAccess;
                                expires_at = newExpires;
                                refreshSummary[userId].refreshed.push(serviceType);
                            }
                        } else {
                            tokenFailed = true;
                            // Lógica de fallo de token para actualizar DB con disconnected/error
                            const { error: updateError } = await db.collection('api_connections')
                                .doc(`${userId}_${serviceType}`)
                                .update({
                                    access_token: null, expires_at: null, connection_status: 'disconnected',
                                    error: 'Refresh failed: no new access token received', updated_at: new Date().toISOString(),
                                });
                            refreshSummary[userId].failed.push(serviceType);
                        }
                    } catch (error) {
                        tokenFailed = true;
                        // Lógica de error para actualizar DB con disconnected/error
                        const errorMessage = error instanceof Error ? error.message : String(error);
                        const { error: updateError } = await db.collection('api_connections')
                            .doc(`${userId}_${serviceType}`)
                            .update({
                                access_token: null, expires_at: null, connection_status: 'error', error: errorMessage, updated_at: new Date().toISOString(),
                            });
                        refreshSummary[userId].failed.push(serviceType);
                    }
                }
                
                // Si el token falló o no existe, no continuamos con la renovación de webhooks
                if (!currentAccessToken || tokenFailed) continue;

                // Si es Outlook, guardamos el access token para el webhook
                if (serviceType === 'outlook') {
                    outlookAccessToken = currentAccessToken;
                }
            }
            
            // --- LÓGICA DE RENOVACIÓN DE WEBHOOKS DE OUTLOOK (SEPARADA) ---
            if (connectionsMap.has('outlook') && outlookAccessToken) {
                // 1. Buscar suscripciones activas del usuario en la tabla 'outlook_subscriptions'
                const { data: subs, error: subsError } = await supabase.from('outlook_subscriptions')
                    .select('*')
                    .eq('user_id', userId);
                
                if (subsError) {
                    console.error(`[Cron - Outlook] Error fetching subscriptions for ${userId}:`, subsError);
                    continue;
                }

                // 2. Revisar y renovar cada suscripción
                for (const sub of subs) {
                    const subExpiresAt = new Date(sub.expiration_date);
                    // Renovamos si expira en menos de 24 horas (buffer de seguridad)
                    const needsRenewal = subExpiresAt.getTime() - Date.now() < 24 * 60 * 60 * 1000; 

                    if (needsRenewal) {
                        const result = await renewOutlookSubscription(userId, sub, outlookAccessToken);
                        if (result.success) {
                            refreshSummary[userId].renewed.push(sub.resource);
                        } else {
                            // Si falla la renovación, se marca como fallo para este usuario
                            refreshSummary[userId].failed.push(`outlook-webhook:${sub.resource}`);
                        }
                    }
                }
            }
        }

        console.log(`[Cron Refresh] Proceso completado.`);
        return NextResponse.json({
            status: 'success',
            message: 'Token and Webhook refresh completed',
            summary: refreshSummary,
        });

    } catch (error) {
        console.error('Error general en el API /api/integrations/status/refresh-all:', error);
        return NextResponse.json(
            { status: 'error', message: 'Failed to complete Cron job', error: error instanceof Error ? error.message : String(error) },
            { status: 500 }
        );
    }
}

// Bloquea otros métodos para seguridad
export async function POST() {
    return NextResponse.json(
        { message: 'Method not allowed' },
        { status: 405 }
    );
}