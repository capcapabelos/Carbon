// app/api/integrations/status/refresh-all/route.ts
// Versión global para refrescar tokens de TODOS los usuarios con integraciones activas

import { NextResponse } from 'next/server';
import { query } from '@/lib/db'; // Asegúrate de que tu función para consultar la DB esté bien importada
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken';

// Lista de servicios que manejas
const SERVICE_TYPES = [
  'shopify',
  'calendar',
  'linkedin',
  'facebook',
  'instagram',
  'gmail',
  'drive',
  'notion',
  // Agrega aquí otros servicios si tienes más
];

export async function GET() {
  try {
    // 1) Obtener todos los user_id únicos con integraciones activas
    const usersResult = await query(
      `SELECT DISTINCT user_id FROM api_connections WHERE connection_status = 'connected'`
    );

    const users = usersResult.rows.map(row => row.user_id);

    // Para devolver resumen
    const refreshSummary: {
      [userId: string]: string[];
    } = {};

    for (const userId of users) {
      // 2) Para cada usuario, obtener sus conexiones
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

      // Inicializa resumen por usuario
      refreshSummary[userId] = [];

      for (const serviceType of SERVICE_TYPES) {
        const connection = connectionsMap.get(serviceType);
        if (!connection) continue;

        let expires_at = connection.expires_at ? new Date(connection.expires_at) : null;
        const isExpiringSoon = expires_at && (expires_at.getTime() - Date.now() < 5 * 60 * 1000); // 5 min
        const hasRefreshToken = !!connection.refresh_token;

        if (isExpiringSoon && hasRefreshToken) {
          // Intenta refrescar el token
          const { accessToken, expiresAt } = await refreshAccessToken(serviceType, connection.refresh_token);

          // Actualiza DB
          await query(
            `UPDATE api_connections 
             SET access_token = $1, expires_at = to_timestamp($2) 
             WHERE user_id = $3 AND service_type = $4`,
            [
              accessToken,
              Math.floor(expiresAt.getTime() / 1000),
              userId,
              serviceType,
            ]
          );

          // Guarda en resumen
          refreshSummary[userId].push(serviceType);
        }
      }
    }

    return NextResponse.json({
      status: 'success',
      message: 'Token refresh completed',
      refreshed: refreshSummary,
    });

  } catch (error) {
    console.error('Error refreshing tokens for all users:', error);
    return NextResponse.json(
      { status: 'error', message: 'Failed to refresh tokens', error: error instanceof Error ? error.message : String(error) },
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
