// lib/oauth/tokenService.ts
import { supabase } from '@/lib/token-db'; // 🔑 Importamos el cliente directo de Supabase
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; // Asumimos esta función ya existe

// --- Tipos Compartidos ---
type TokenResult = {
    accessToken: string | null;
    error: string | null;
};

type BotTokenResult = {
    accessToken: string | null;
    error: string | null;
};
// --- Fin Tipos Compartidos ---


/**
 * Obtiene un Access Token válido para un usuario y servicio, refrescándolo JIT si es necesario.
 * Esto se usa para tokens de usuario (ej: Gmail, Outlook, donde el token expira).
 */
export async function getAccessTokenForService(userId: string, serviceType: string): Promise<TokenResult> {
    
    const docId = `${userId}_${serviceType}`; // Mantener para logs.
    
    try {
        // 1. Obtener la conexión actual y tokens desde Supabase
        const { data: connectionData, error: fetchError } = await supabase
            .from('api_connections')
            .select('access_token, refresh_token, expires_at') 
            .eq('user_id', userId)
            .eq('service_type', serviceType)
            .maybeSingle(); 

        if (fetchError || !connectionData) {
            console.error(`Error fetching connection for ${serviceType}:`, fetchError);
            return { accessToken: null, error: `Connection not found for ${serviceType}.` };
        }

        const { access_token, refresh_token, expires_at } = connectionData;

        if (!refresh_token) {
            throw new Error(`${serviceType} requires re-authentication (no refresh token).`);
        }

        // Determinar si necesita refrescar (ej: menos de 5 minutos restantes)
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
            .eq('service_type', serviceType); 

        if (updateError) {
            console.error(`Error updating DB after JIT refresh for ${serviceType}:`, updateError);
        }

        return { accessToken: newAccessToken, error: null };

    } catch (error: any) {
        console.error(`Error in getAccessTokenForService for ${serviceType}:`, error.message);
        
        // Manejo de errores de autenticación/refresco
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
        
        return { accessToken: null, error: `Authentication failed. Please reconnect ${serviceType.toUpperCase()}. Reason: ${error.message}` };
    }
}


/**
 * Obtiene el Bot Token (xoxb) de Slack asociado a un Workspace ID.
 * Este token es de larga duración y NO requiere refresh.
 * Esto se usa para tokens de aplicación/bot (ej: Slack).
 */
export async function getBotTokenForWorkspace(workspaceId: string, serviceType: string = 'slack'): Promise<BotTokenResult> {
    
    try {
        // 1. Buscamos el token, pero usamos LIMIT(1) para evitar el error de duplicados (PGRST116)
        const { data: tokens, error: fetchError } = await supabase
            .from('api_connections')
            .select('access_token') // El Bot Token está aquí
            .eq('slack_workspace_id', workspaceId) // 🔑 Buscamos por el ID del Workspace
            .eq('service_type', serviceType)
            .limit(1); // ✅ CORRECCIÓN CLAVE: Fuerza la devolución de un array con 0 o 1 elemento

        if (fetchError) {
            console.error(`Error de fetch del Bot Token para workspace ${workspaceId}:`, fetchError);
            return { accessToken: null, error: `Bot token fetch failed. Reason: ${fetchError.message}` };
        }
        
        // 2. Comprobamos si se encontró el token (tokens es un array)
        if (!tokens || tokens.length === 0 || !tokens[0].access_token) {
            console.error(`Error: Bot token no encontrado o vacío para workspace ${workspaceId}.`);
            return { accessToken: null, error: `Bot token not found for workspace ${workspaceId}.` };
        }

        // 3. Devolvemos el primer token del array.
        return { accessToken: tokens[0].access_token, error: null };

    } catch (error: any) {
        console.error(`Internal error in getBotTokenForWorkspace for ${workspaceId}:`, error.message);
        return { accessToken: null, error: `Failed to retrieve Slack Bot Token. Reason: ${error.message}` };
    }
}