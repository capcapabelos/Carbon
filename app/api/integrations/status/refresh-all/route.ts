// app/api/integrations/status/refresh-all/route.ts
// Versión global para refrescar tokens de TODOS los usuarios con integraciones activas

import { NextResponse } from 'next/server';
import { query } from '@/lib/db'; // Asegúrate de que tu función para consultar la DB esté bien importada
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; // Asegúrate de que esta ruta sea correcta

// Lista DEFINITIVA de todos los tipos de servicio/integración que manejas
// Esta lista debe ser consistente con las 'id' que usas en el frontend
// y los 'service_type' que guardas en tu tabla api_connections.
const SERVICE_TYPES = [
  'shopify',
  'calendar',
  'linkedin',
  'facebook',
  'instagram',
  'gmail',
  'drive',
  'notion',
  // ¡IMPORTANTE! Si tienes más integraciones, añádelas aquí:
  // 'nombre_de_tu_nueva_integracion',
];

export async function GET() {
  try {
    // 1) Obtener todos los user_id únicos con integraciones activas
    // Considera si 'connected' es el único estado que quieres refrescar.
    // Podrías querer refrescar también 'pending' o 'error' si tienen refresh_token.
    const usersResult = await query(
      `SELECT DISTINCT user_id FROM api_connections WHERE connection_status = 'connected' OR refresh_token IS NOT NULL`
    );

    const users = usersResult.rows.map(row => row.user_id);

    // Objeto para almacenar un resumen de los refrescos
    const refreshSummary: {
      [userId: string]: {
        refreshed: string[];
        failed: string[];
      };
    } = {};

    console.log(`[Cron Refresh] Iniciando proceso de refresco para ${users.length} usuarios.`);

    for (const userId of users) {
      refreshSummary[userId] = { refreshed: [], failed: [] };

      // 2) Para cada usuario, obtener sus conexiones que podrían necesitar refresco
      const result = await query(
        `SELECT service_type, connection_status, access_token, refresh_token, expires_at 
         FROM api_connections 
         WHERE user_id = $1 AND service_type = ANY($2::text[])`,
        [userId, SERVICE_TYPES]
      );

      const connectionsMap = new Map<string, any>();
      result.rows.forEach(row => {
        connectionsMap.set(row.service_type, row);
      });

      for (const serviceType of SERVICE_TYPES) {
        const connection = connectionsMap.get(serviceType);

        // Si no hay conexión o no hay refresh_token para este tipo de servicio, continuar
        if (!connection || !connection.refresh_token) {
          continue;
        }

        let expires_at = connection.expires_at ? new Date(connection.expires_at) : null;
        // Refrescar si expira en menos de 5 minutos O si ya ha expirado
        const needsRefresh = !expires_at || (expires_at.getTime() - Date.now() < 5 * 60 * 1000) || (expires_at.getTime() < Date.now());

        if (needsRefresh) {
          console.log(`[Cron Refresh - ${userId}] Intentando refrescar token de ${serviceType}. Expira en: ${expires_at ? expires_at.toISOString() : 'N/A'}`);
          try {
            const { accessToken, expiresAt } = await refreshAccessToken(serviceType, connection.refresh_token);

            if (accessToken && expiresAt) {
              // Si se obtuvo un nuevo token, actualizar la DB
              await query(
                `UPDATE api_connections 
                 SET access_token = $1, expires_at = to_timestamp($2), connection_status = 'connected', updated_at = NOW()
                 WHERE user_id = $3 AND service_type = $4`,
                [
                  accessToken,
                  Math.floor(expiresAt.getTime() / 1000),
                  userId,
                  serviceType,
                ]
              );
              refreshSummary[userId].refreshed.push(serviceType);
              console.log(`[Cron Refresh - ${userId}] Token de ${serviceType} refrescado exitosamente.`);
            } else {
              // Si refreshAccessToken no devuelve token o expiración, considerar fallo
              console.warn(`[Cron Refresh - ${userId}] Falló el refresco del token de ${serviceType}: refreshAccessToken devolvió token nulo/inválido.`);
              await query(
                `UPDATE api_connections 
                 SET access_token = NULL, expires_at = NULL, connection_status = 'disconnected', error = 'Refresh failed: no new access token received', updated_at = NOW()
                 WHERE user_id = $1 AND service_type = $2`,
                [userId, serviceType]
              );
              refreshSummary[userId].failed.push(serviceType);
            }
          } catch (refreshError: any) {
            // Capturar errores durante el proceso de refresco (ej. red, API externa)
            const errorMessage = refreshError.message || String(refreshError);
            console.error(`[Cron Refresh - ${userId}] Error crítico al refrescar el token de ${serviceType}:`, errorMessage);

            await query(
              `UPDATE api_connections 
               SET access_token = NULL, expires_at = NULL, connection_status = 'error', error = $1, updated_at = NOW()
               WHERE user_id = $2 AND service_type = $3`,
              [errorMessage, userId, serviceType]
            );
            refreshSummary[userId].failed.push(serviceType);
          }
        } else {
          // console.log(`[Cron Refresh - ${userId}] Token de ${serviceType} no necesita refresco (expira en: ${expires_at ? expires_at.toISOString() : 'N/A'}).`);
        }
      }
    }

    console.log(`[Cron Refresh] Proceso de refresco completado.`);
    return NextResponse.json({
      status: 'success',
      message: 'Token refresh completed',
      summary: refreshSummary, // Cambiado 'refreshed' a 'summary' para incluir fallos
    });

  } catch (error) {
    console.error('Error general en el API /api/integrations/status/refresh-all:', error);
    return NextResponse.json(
      { status: 'error', message: 'Failed to refresh tokens due to a server error', error: error instanceof Error ? error.message : String(error) },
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