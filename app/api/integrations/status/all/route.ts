// app/api/integrations/status/all/route.ts
// Este endpoint obtiene el estado de todas las integraciones para un usuario.
// Implementa la lógica de refresco "Just-In-Time" (JIT) para tokens que expiran pronto.

import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db'; 
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; 

// --- MODIFICACIÓN 1: Lista DEFINITIVA de servicios (incluye outlook, excluye linkedin) ---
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
// -----------------------------------------------------------------------------------------

export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const userId = searchParams.get('userId');

        if (!userId) {
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }

        // Objeto para almacenar los estados de todas las integraciones, inicializado para garantizar todas las claves.
        const allIntegrationStatuses: { [key: string]: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string } } = {};

        // Inicializa todos los estados como 'disconnected' por defecto.
        for (const serviceType of SERVICE_TYPES) {
            allIntegrationStatuses[serviceType] = {
                connected: 'disconnected',
                lastUsed: null,
                expiresAt: null
            };
        }

        // Itera sobre cada tipo de servicio para obtener su estado desde Supabase.
        for (const serviceType of SERVICE_TYPES) {
            
            const { data, error } = await supabase
                .from('api_connections')
                .select('*')
                .eq('user_id', userId)
                .eq('service_type', serviceType)
                .maybeSingle();

            // Si hubo un error en la base de datos, lo registramos y pasamos al siguiente.
            if (error) {
                console.error(`Error fetching connection status for ${serviceType}:`, error);
                allIntegrationStatuses[serviceType].connected = 'error';
                allIntegrationStatuses[serviceType].error = error.message;
                continue;
            }

            // Si no se encontraron datos, la conexión no existe (mantiene 'disconnected').
            if (!data) {
                continue;
            }

            const connectionData = data; 
            let expires_at = connectionData.expires_at ? new Date(connectionData.expires_at) : null;
            let connection_status = connectionData.connection_status;

            // --- MODIFICACIÓN 2: Lógica de refresco de OAuth (Outlook incluido) ---
            // Define qué servicios requieren refresco de tokens (todos los OAuth).
            const requiresOAuthRefresh = (
                serviceType === 'calendar' || 
                serviceType === 'gmail' || 
                serviceType === 'drive' || 
                serviceType === 'outlook' || // ¡AÑADIDO OUTLOOK!
                serviceType === 'facebook' || 
                serviceType === 'instagram'
            ); 

            // Un token necesita refrescarse si: 
            // 1. Es un servicio OAuth.
            // 2. Tiene un refresh_token guardado.
            // 3. O bien no tiene fecha de expiración O expira en menos de 5 minutos O ya expiró.
            const needsRefresh = requiresOAuthRefresh && connectionData.refresh_token &&
                (!expires_at || (expires_at.getTime() - Date.now() < 5 * 60 * 1000) || (expires_at.getTime() < Date.now()));
            // ----------------------------------------------------------------------

            // Intenta refrescar si es necesario
            if (needsRefresh) {
                console.log(`[JIT Refresh] Intentando refrescar token de ${serviceType} para usuario ${userId}. Expira en: ${expires_at ? expires_at.toISOString() : 'N/A'}`);
                try {
                    const { accessToken, expiresAt } = await refreshAccessToken(serviceType, connectionData.refresh_token);

                    if (accessToken && expiresAt) {
                        // Refresco exitoso: actualizar Supabase
                        const { error: updateError } = await db.collection('api_connections') 
                            .doc(`${userId}_${serviceType}`)
                            .update({
                                access_token: accessToken,
                                expires_at: expiresAt.toISOString(), 
                                connection_status: 'connected',
                                updated_at: new Date().toISOString(), 
                            });

                        if (updateError) { 
                            console.error(`[JIT Refresh] Error al actualizar Supabase para ${serviceType}:`, updateError);
                            connection_status = 'error';
                        } else {
                            expires_at = expiresAt; 
                            connection_status = 'connected';
                            console.log(`[JIT Refresh] Token de ${serviceType} refrescado exitosamente para usuario ${userId}.`);
                        }
                    } else {
                        // Fallo en el refresco: borrar credenciales y marcar como desconectado
                        console.warn(`[JIT Refresh] Falló el refresco del token de ${serviceType}: refreshAccessToken devolvió token nulo/inválido.`);
                        const { error: updateError } = await db.collection('api_connections')
                            .doc(`${userId}_${serviceType}`)
                            .update({
                                access_token: null,
                                expires_at: null,
                                connection_status: 'disconnected',
                                error: 'Refresh failed: no new access token received',
                                updated_at: new Date().toISOString(),
                            });
                        connection_status = 'disconnected'; 
                        if (updateError) console.error("Error al actualizar Supabase después de fallo de refresco:", updateError);
                    }
                } catch (refreshError: any) {
                    // Error crítico en el proceso de refresco (ej. el refresh_token es inválido)
                    const errorMessage = refreshError.message || String(refreshError);
                    console.error(`[JIT Refresh] Error crítico al refrescar el token de ${serviceType}:`, errorMessage);

                    const { error: updateError } = await db.collection('api_connections')
                        .doc(`${userId}_${serviceType}`)
                        .update({
                            access_token: null,
                            expires_at: null,
                            connection_status: 'error',
                            error: errorMessage,
                            updated_at: new Date().toISOString(),
                        });
                    connection_status = 'error'; 
                    if (updateError) console.error("Error al actualizar Supabase después de error crítico de refresco:", updateError);
                }
            }

            // Determina el estado final para la respuesta (tras posible refresco).
            const isExpired = expires_at && expires_at < new Date();
            const connectedStatus = (connection_status === 'connected' && !isExpired);

            allIntegrationStatuses[serviceType] = {
                // Si expiró y no se pudo refrescar, el estado es 'pending' (requiere reconexión)
                connected: isExpired ? 'pending' : (connectedStatus ? 'connected' : (connection_status || 'disconnected')),
                lastUsed: connectionData.last_used_at ? new Date(connectionData.last_used_at).toISOString() : null, 
                expiresAt: expires_at?.toISOString() ?? null,
                error: connectionData.error || null 
            };
        }

        // Devolver un objeto con el estado de todas las integraciones.
        return NextResponse.json(allIntegrationStatuses);

    } catch (error) {
        console.error('Error general en el API /api/integrations/status/all:', error);
        // En caso de error general en el try-catch, devolver todas como 'error'.
        const errorStatuses: { [key: string]: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string } } = {};
        for (const serviceType of SERVICE_TYPES) {
            errorStatuses[serviceType] = {
                connected: 'error',
                lastUsed: null,
                expiresAt: null,
                error: 'Failed to fetch status due to server error'
            };
        }
        return NextResponse.json(errorStatuses, { status: 500 });
    }
}

// Bloquea otros métodos para seguridad.
export async function POST() {
    return NextResponse.json(
        { message: 'Method not allowed' },
        { status: 405 }
    );
}