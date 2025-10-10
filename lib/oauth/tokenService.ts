// lib/oauth/tokenService.ts (Versión Final Robusta)

import { supabase } from '@/lib/token-db'; // 🔑 Importamos el cliente directo
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken';

type TokenResult = {
    accessToken: string | null;
    error: string | null;
};

/**
 * Obtiene un Access Token válido para un usuario y servicio, refrescándolo JIT si es necesario.
 */
export async function getAccessTokenForService(userId: string, serviceType: string): Promise<TokenResult> {
    
    // El docId no se usa, pero lo mantenemos para logs.
    const docId = `${userId}_${serviceType}`; 
    
    try {
        // 1. Obtener la conexión actual y tokens desde Supabase usando SQL directo.
        const { data: connectionData, error: fetchError } = await supabase
            .from('api_connections')
            .select('access_token, refresh_token, expires_at') // Solo selecciona las columnas necesarias
            .eq('user_id', userId)
            .eq('service_type', serviceType)
            .maybeSingle(); // Obtiene el registro o null/error

        if (fetchError || !connectionData) {
            // Si hay un error de fetch O no hay datos (404), la conexión NO existe.
            console.error(`Error fetching connection for ${serviceType}:`, fetchError);
            return { accessToken: null, error: `Connection not found for ${serviceType}.` };
        }

        const { access_token, refresh_token, expires_at } = connectionData;

        if (!refresh_token) {
            throw new Error(`${serviceType} requires re-authentication (no refresh token).`);
        }

        const expiresAtDate = expires_at ? new Date(expires_at) : null;
        const needsRefresh = !expiresAtDate || expiresAtDate.getTime() - Date.now() < 5 * 60 * 1000; 

        // 2. Usar token actual si es válido
        if (!needsRefresh && access_token) {
            return { accessToken: access_token, error: null };
        }

        // 3. Refrescar el token
        const { accessToken: newAccessToken, expiresAt: newExpiresAt } = await refreshAccessToken(serviceType, refresh_token);
        
        if (!newAccessToken) {
            throw new Error("Token refresh failed, no new access token received.");
        }

        // 4. Actualizar Supabase con el nuevo Access Token
        const { error: updateError } = await supabase.from('api_connections')
            .update({
                access_token: newAccessToken,
                expires_at: newExpiresAt.toISOString(),
                updated_at: new Date().toISOString(),
                connection_status: 'connected', 
            })
            .eq('user_id', userId)
            .eq('service_type', serviceType); // 🔑 Usamos el par de claves para la actualización

        if (updateError) {
            console.error(`Error updating DB after JIT refresh for ${serviceType}:`, updateError);
        }

        return { accessToken: newAccessToken, error: null };

    } catch (error: any) {
        console.error(`Error in getAccessTokenForService for ${serviceType}:`, error.message);
        
        // Si hay una falla de token, marcamos la conexión como error para forzar la reconexión.
        if (error.message.includes('re-authentication') || error.message.includes('refresh failed')) {
            await supabase.from('api_connections')
                .update({
                    connection_status: 'error',
                    error: error.message,
                    access_token: null,
                    refresh_token: null,
                })
                .eq('user_id', userId)
                .eq('service_type', serviceType);
        }
        
        return { accessToken: null, error: `Authentication failed. Please reconnect Outlook. Reason: ${error.message}` };
    }
}