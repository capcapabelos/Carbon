// lib/oauth/tokenService.ts

// Usamos el cliente ADMIN para saltar RLS (Seguridad)
import supabaseAdmin from '@/lib/db/client'; 
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken';

type TokenResult = {
    accessToken: string | null;
    error: string | null;
};

type BotTokenResult = {
    accessToken: string | null;
    error: string | null;
};

/**
 * Obtiene un Access Token válido para un usuario y servicio.
 * Refresca el token JIT (Just-In-Time) si expira en menos de 5 minutos.
 */
export async function getAccessTokenForService(userId: string, serviceType: string): Promise<TokenResult> {
    const logPrefix = `[TokenService] [${userId}:${serviceType}]`;
    
    try {
        // 1. Obtener la conexión usando ADMIN (saltando RLS)
        // ❌ CORREGIDO: Quitamos 'id' del select porque no existe en tu tabla
        const { data: connection, error: fetchError } = await supabaseAdmin
            .from('api_connections')
            .select('access_token, refresh_token, expires_at') 
            .eq('created_by', userId)
            .eq('service_type', serviceType)
            .maybeSingle();

        if (fetchError) {
            console.error(`${logPrefix} DB Error (Admin check):`, fetchError);
            return { accessToken: null, error: `Database error: ${fetchError.message}` };
        }

        if (!connection) {
            console.warn(`${logPrefix} Connection not found.`);
            return { accessToken: null, error: `Connection not found for ${serviceType}.` };
        }

        const { access_token, refresh_token, expires_at } = connection;

        if (!refresh_token) {
            // Si no hay refresh token, el usuario debe reconectar
            throw new Error("re-authentication_required: No refresh token available.");
        }

        // 2. Verificar si el token actual sigue siendo válido (margen de 5 min)
        const expiresAtDate = expires_at ? new Date(expires_at) : null;
        const needsRefresh = !expiresAtDate || (expiresAtDate.getTime() - Date.now() < 5 * 60 * 1000);

        if (!needsRefresh && access_token) {
            return { accessToken: access_token, error: null };
        }

        // 3. REFRESCO DE TOKEN
        console.log(`${logPrefix} Token expired or near expiry. Initiating refresh...`);
        
        const { 
            accessToken: newAccessToken, 
            expiresAt: newExpiresAt, 
            newRefreshToken 
        } = await refreshAccessToken(serviceType, refresh_token);

        // 4. Actualizar Base de Datos con los nuevos valores
        const updatePayload: any = {
            access_token: newAccessToken,
            expires_at: newExpiresAt.toISOString(),
            updated_at: new Date().toISOString(),
            connection_status: 'connected',
            error: null 
        };

        if (newRefreshToken) {
            console.log(`${logPrefix} Refresh token rotated by provider. Updating DB...`);
            updatePayload.refresh_token = newRefreshToken;
        }

        // ❌ CORREGIDO: Actualizamos usando la clave compuesta (user_id + service_type) en lugar de 'id'
        const { error: updateError } = await supabaseAdmin
            .from('api_connections')
            .update(updatePayload)
            .eq('created_by', userId)
            .eq('service_type', serviceType);

        if (updateError) {
            console.error(`${logPrefix} Failed to persist new tokens to DB:`, updateError);
        }

        return { accessToken: newAccessToken, error: null };

    } catch (error: any) {
        const errorMessage = error.message || 'Unknown error';
        console.error(`${logPrefix} Auth failure:`, errorMessage);

        const isFatal = 
            errorMessage.includes('invalid_grant') || 
            errorMessage.includes('revoked') || 
            errorMessage.includes('re-authentication_required');

        const errorData: any = {
            connection_status: 'error',
            error: errorMessage,
            updated_at: new Date().toISOString()
        };

        if (isFatal) {
            errorData.access_token = null;
            errorData.refresh_token = null;
        }

        // Log de error en DB (también corregido para usar clave compuesta)
        const { error: dbLogError } = await supabaseAdmin
            .from('api_connections')
            .update(errorData)
            .eq('created_by', userId)
            .eq('service_type', serviceType);
        
        if (dbLogError) {
            console.error(`${logPrefix} Failed to log error to DB:`, dbLogError);
        }

        return { 
            accessToken: null, 
            error: `Authentication failed. ${isFatal ? 'Please reconnect manually.' : 'Temporary error.'}` 
        };
    }
}

/**
 * Obtiene el Bot Token de Slack (xoxb) - No requiere refresh.
 */
export async function getBotTokenForWorkspace(workspaceId: string, serviceType: string = 'slack'): Promise<BotTokenResult> {
    try {
        const { data: tokens, error: fetchError } = await supabaseAdmin
            .from('api_connections')
            .select('access_token')
            .eq('slack_workspace_id', workspaceId)
            .eq('service_type', serviceType)
            .limit(1);

        if (fetchError || !tokens || tokens.length === 0) {
            return { accessToken: null, error: 'Slack token not found for this workspace.' };
        }

        return { accessToken: tokens[0].access_token, error: null };
    } catch (error: any) {
        return { accessToken: null, error: error.message };
    }
}
