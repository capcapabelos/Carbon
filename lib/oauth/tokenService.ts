// lib/oauth/tokenService.ts
import { supabase } from '@/lib/token-db'; 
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
 * Obtiene un Access Token válido, refrescándolo si expira en menos de 5 minutos.
 */
export async function getAccessTokenForService(userId: string, serviceType: string): Promise<TokenResult> {
    const logPrefix = `[TokenService] [${userId}:${serviceType}]`;
    
    try {
        // 1. Obtener conexión actual
        const { data: connection, error: fetchError } = await supabase
            .from('api_connections')
            .select('id, access_token, refresh_token, expires_at')
            .eq('user_id', userId)
            .eq('service_type', serviceType)
            .maybeSingle();

        if (fetchError || !connection) {
            console.error(`${logPrefix} Connection not found in DB.`);
            return { accessToken: null, error: `Connection not found.` };
        }

        const { access_token, refresh_token, expires_at } = connection;

        if (!refresh_token) {
            throw new Error("re-authentication_required: No refresh token found.");
        }

        // 2. Verificar expiración (Margen de 5 min)
        const expiresAtDate = expires_at ? new Date(expires_at) : null;
        const needsRefresh = !expiresAtDate || (expiresAtDate.getTime() - Date.now() < 5 * 60 * 1000);

        if (!needsRefresh && access_token) {
            return { accessToken: access_token, error: null };
        }

        // 3. Ejecutar refresco
        console.log(`${logPrefix} Token expired or near expiry. Refreshing...`);
        const { 
            accessToken: newAccessToken, 
            expiresAt: newExpiresAt, 
            newRefreshToken 
        } = await refreshAccessToken(serviceType, refresh_token);

        // 4. Actualizar Base de Datos
        const updatePayload: any = {
            access_token: newAccessToken,
            expires_at: newExpiresAt.toISOString(),
            updated_at: new Date().toISOString(),
            connection_status: 'connected',
            error: null 
        };

        // Si el proveedor rotó el Refresh Token (común en Outlook), lo actualizamos
        if (newRefreshToken) {
            console.log(`${logPrefix} Refresh token rotated by provider.`);
            updatePayload.refresh_token = newRefreshToken;
        }

        const { error: updateError } = await supabase
            .from('api_connections')
            .update(updatePayload)
            .eq('id', connection.id);

        if (updateError) {
            console.error(`${logPrefix} DB Update failed during refresh:`, updateError);
            // No bloqueamos el retorno porque ya tenemos el token nuevo para la operación actual
        }

        return { accessToken: newAccessToken, error: null };

    } catch (error: any) {
        const errorMessage = error.message || 'Unknown error';
        console.error(`${logPrefix} Critical error:`, errorMessage);

        // Determinamos si el error invalida la conexión para siempre
        const isFatal = 
            errorMessage.includes('invalid_grant') || 
            errorMessage.includes('revoked') || 
            errorMessage.includes('re-authentication_required');

        // Actualizamos estado de error en DB para feedback al usuario
        const errorData: any = {
            connection_status: 'error',
            error: errorMessage,
            updated_at: new Date().toISOString()
        };

        if (isFatal) {
            errorData.access_token = null;
            errorData.refresh_token = null;
        }

        await supabase
            .from('api_connections')
            .update(errorData)
            .eq('user_id', userId)
            .eq('service_type', serviceType)
            .catch(e => console.error(`${logPrefix} Failed to log error to DB`, e));

        return { 
            accessToken: null, 
            error: `Auth failed: ${isFatal ? 'Manual reconnection required.' : 'Temporary provider issue.'}` 
        };
    }
}

/**
 * Obtiene el Bot Token de Slack (xoxb) - No expira.
 */
export async function getBotTokenForWorkspace(workspaceId: string, serviceType: string = 'slack'): Promise<BotTokenResult> {
    try {
        const { data: tokens, error: fetchError } = await supabase
            .from('api_connections')
            .select('access_token')
            .eq('slack_workspace_id', workspaceId)
            .eq('service_type', serviceType)
            .limit(1);

        if (fetchError || !tokens || tokens.length === 0) {
            return { accessToken: null, error: 'Slack token not found.' };
        }

        return { accessToken: tokens[0].access_token, error: null };
    } catch (error: any) {
        return { accessToken: null, error: error.message };
    }
}