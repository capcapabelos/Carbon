import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/logger/token-db';
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken';
import { SupabaseClient } from '@supabase/supabase-js';

// --- CONFIGURACIÓN Y CONSTANTES ---
const GRAPH_SUBSCRIPTION_URL = 'https://graph.microsoft.com/v1.0/subscriptions/';
const RENEWAL_PERIOD_MS = 48 * 60 * 60 * 1000;
const SIX_DAYS_MS = 6 * 24 * 60 * 60 * 1000; // 6 días de margen para Gmail (7 días de expiración)

// Lista DEFINITIVA de servicios
const SERVICE_TYPES = [
    'shopify',
    'calendar',
    'outlook',
    'facebook',
    'gmail',
    'drive',
    'notion',
    'slack',
];
// ------------------------------------


// --- LÓGICA DE RENOVACIÓN DE WEBHOOKS ---

/**
 * Llama a Microsoft Graph para renovar una suscripción de webhook y actualiza la DB.
 */
async function renewOutlookSubscription(userId: string, subscription: any, accessToken: string) {
    const expiresAt = new Date(Date.now() + RENEWAL_PERIOD_MS);

    try {
        const response = await fetch(GRAPH_SUBSCRIPTION_URL + subscription.id, {
            method: 'PATCH',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                expirationDateTime: expiresAt.toISOString(),
            })
        });

        if (!response.ok) {
            const errorData = await response.json();
            if (errorData.error?.code === 'ResourceNotFound') {
                 console.warn(`[Cron - Outlook] Subscription ${subscription.id} not found in Graph, deleting from DB.`);
                 await supabase.from('outlook_subscriptions').delete().eq('id', subscription.id);
                 return { success: false, message: 'Subscription deleted from DB (Not found in Graph).' };
            }
            throw new Error(errorData.error?.message || `Failed to renew subscription ID: ${subscription.id}`);
        }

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
        return { success: false, message: error instanceof Error ? error.message : 'Unknown renewal error.' };
    }
}

// --- RUTA PRINCIPAL DE CRON JOB ---

export async function GET() {
    // Definimos la URL base aquí para la llamada interna a la ruta /watch
    const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';
    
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
                renewed: string[];
            };
        } = {};

        console.log(`[Cron Refresh] Iniciando proceso de refresco para ${users.length} usuarios.`);

        for (const userId of users) {
            refreshSummary[userId] = { refreshed: [], failed: [], renewed: [] };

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

                const requiresOAuthRefresh = (
                    serviceType === 'calendar' ||
                    serviceType === 'gmail' ||
                    serviceType === 'drive' ||
                    serviceType === 'outlook' ||
                    serviceType === 'facebook' ||
                    serviceType === 'slack'
                );

                if (!connection || !connection.refresh_token || !requiresOAuthRefresh) continue;

                let expires_at = connection.expires_at ? new Date(connection.expires_at) : null;
                const needsTokenRefresh = !expires_at || (expires_at.getTime() - Date.now() < 5 * 60 * 1000) || (expires_at.getTime() < Date.now());

                let currentAccessToken = connection.access_token;
                let tokenFailed = false;

                // 2.1) Lógica de Refresco de Access Token (si es necesario)
                if (needsTokenRefresh) {
                    try {
                        const { accessToken: newAccess, expiresAt: newExpires } = await refreshAccessToken(serviceType, connection.refresh_token);

                        if (newAccess && newExpires) {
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
                            // Actualizar DB con disconnected/error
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
                        // Actualizar DB con disconnected/error
                        const errorMessage = error instanceof Error ? error.message : String(error);
                        const { error: updateError } = await db.collection('api_connections')
                            .doc(`${userId}_${serviceType}`)
                            .update({
                                access_token: null, expires_at: null, connection_status: 'error', error: errorMessage, updated_at: new Date().toISOString(),
                            });
                        refreshSummary[userId].failed.push(serviceType);
                    }
                }

                if (!currentAccessToken || tokenFailed) continue;

                if (serviceType === 'outlook') {
                    outlookAccessToken = currentAccessToken;
                }
            }

            // --- LÓGICA DE RENOVACIÓN DE WEBHOOKS DE OUTLOOK ---
            if (connectionsMap.has('outlook') && outlookAccessToken) {
                const { data: subs, error: subsError } = await supabase.from('outlook_subscriptions')
                    .select('*')
                    .eq('user_id', userId);

                if (subsError) {
                    console.error(`[Cron - Outlook] Error fetching subscriptions for ${userId}:`, subsError);
                    continue;
                }

                for (const sub of subs) {
                    const subExpiresAt = new Date(sub.expiration_date);
                    const needsRenewal = subExpiresAt.getTime() - Date.now() < 24 * 60 * 60 * 1000;

                    if (needsRenewal) {
                        const result = await renewOutlookSubscription(userId, sub, outlookAccessToken);
                        if (result.success) {
                            refreshSummary[userId].renewed.push(sub.resource);
                        } else {
                            refreshSummary[userId].failed.push(`outlook-webhook:${sub.resource}`);
                        }
                    }
                }
            }
            
            // --- 🆕 LÓGICA DE RENOVACIÓN DE WEBHOOKS DE GMAIL (INTEGRADA) ---
            if (connectionsMap.has('gmail')) {
                // 1. Obtener la información del canal de watch
                const { data: watchChannel, error: channelError } = await supabase
                    .from('gmail_watch_channels')
                    .select('last_updated')
                    .eq('user_id', userId)
                    .maybeSingle();

                if (watchChannel && !channelError) {
                    const lastUpdated = new Date(watchChannel.last_updated);
                    // Renovamos si la última actualización fue hace más de 6 días.
                    const needsRenewal = (Date.now() - lastUpdated.getTime()) > SIX_DAYS_MS; 

                    if (needsRenewal) {
                        console.log(`[Cron - Gmail] Renovando watch channel para usuario ${userId}.`);
                        
                        // 2. Llama a la ruta /watch internamente
                        try {
                            const renewResponse = await fetch(`${BASE_URL}/api/integrations/gmail/webhooks/watch`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ userId: userId })
                            });

                            const responseData = await renewResponse.json();
                            
                            if (renewResponse.ok && responseData.success) {
                                refreshSummary[userId].renewed.push('gmail-watch');
                                console.log(`✅ Renovación de Gmail exitosa para ${userId}.`);
                            } else {
                                refreshSummary[userId].failed.push(`gmail-watch: ${responseData.message || 'API error'}`);
                                console.error(`❌ Fallo en la renovación de Gmail para ${userId}.`);
                            }
                        } catch (error) {
                             console.error(`❌ Error de red/fetch al renovar Gmail para ${userId}:`, error);
                             refreshSummary[userId].failed.push('gmail-watch-fetch-error');
                        }
                    }
                }
            }
            // -------------------------------------------------------------------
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