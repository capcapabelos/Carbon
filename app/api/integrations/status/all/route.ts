// app/api/integrations/status/all/route.ts
// Asegúrate de que este archivo NO tenga 'use client';
// y de que NO importe hooks de React como useState, useEffect, etc.

import { NextResponse } from 'next/server';
import { query } from '@/lib/db'; // Asegúrate de que esta ruta a tu función de consulta de DB sea correcta
import { google } from 'googleapis';
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'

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

    // Objeto para almacenar los estados de todas las integraciones, inicializado para garantizar todas las claves
    const allIntegrationStatuses: { [key: string]: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string } } = {};

    // Inicializa todos los estados como 'disconnected' por defecto
    for (const serviceType of SERVICE_TYPES) {
      allIntegrationStatuses[serviceType] = {
        connected: 'disconnected',
        lastUsed: null,
        expiresAt: null
      };
    }

    // Consulta a la base de datos para todas las conexiones del usuario listadas en SERVICE_TYPES
    const result = await query(
      `SELECT service_type, connection_status, access_token, refresh_token, expires_at, last_used_at 
       FROM api_connections 
       WHERE user_id = $1 AND service_type = ANY($2::text[])`,
      [userId, SERVICE_TYPES]
    );

    // Mapea los resultados de la base de datos para facilitar el acceso por service_type
    const connectionsMap = new Map<string, any>();
    result.rows.forEach(row => {
      connectionsMap.set(row.service_type, row);
    });

    // Procesa el estado real para cada tipo de servicio encontrado en la DB
    for (const serviceType of SERVICE_TYPES) {
      const connection = connectionsMap.get(serviceType);

      if (!connection) continue;

      let expires_at = connection.expires_at ? new Date(connection.expires_at) : null;
      const isExpiringSoon = expires_at && (expires_at.getTime() - Date.now() < 5 * 60 * 1000); // less than 5 mins
      let connection_status = connection.connection_status;

      if (isExpiringSoon && connection.refresh_token) {
        // console.log('isExpiringSoon', serviceType);
        const { accessToken, expiresAt } = await refreshAccessToken(serviceType, connection.refresh_token);
        // console.log('Renewed Token', accessToken, expiresAt, new Date());
        expires_at = expiresAt;
        connection_status = 'connected';
        await query(
          `UPDATE api_connections SET access_token = $1,connection_status = $2, expires_at = to_timestamp($3) WHERE user_id = $4 AND service_type = $5`,
          [accessToken, connection_status, Math.floor(expiresAt.getTime() / 1000), userId, serviceType]
        );
        // console.log('isExpired 0', serviceType, isExpired, expires_at);

      }
      // console.log(connection_status);
      const isExpired = expires_at && new Date(expires_at) < new Date();
      const connectedStatus = (connection_status === 'connected' && !isExpired);
      // console.log('isExpired 1', serviceType, isExpired, connectedStatus);

      allIntegrationStatuses[serviceType] = {
        connected: isExpired ? 'pending' : (connectedStatus ? 'connected' : (connection.connection_status || 'disconnected')),
        lastUsed: connection.last_used_at,
        expiresAt: expires_at?.toISOString() ?? '',
        // Puedes añadir connection.error si quieres propagar errores específicos de la DB
        // error: connection.error || null
      };

      // Si no hay 'connection', ya está en 'disconnected' por la inicialización previa
    }

    // Devolver un objeto con el estado de todas las integraciones
    return NextResponse.json(allIntegrationStatuses);

  } catch (error) {
    console.error('Error fetching all integration statuses:', error);
    // En caso de error general en el try-catch, devolver todas como 'error'
    const errorStatuses: { [key: string]: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string } } = {};
    for (const serviceType of SERVICE_TYPES) {
      errorStatuses[serviceType] = {
        connected: 'error',
        // isLoading: false, // <-- IMPORTANTE: ESTA LÍNEA DEBE ELIMINARSE SI SE COPIÓ AQUÍ POR ERROR
        lastUsed: null,
        expiresAt: null,
        error: 'Failed to fetch status due to server error'
      };
    }
    return NextResponse.json(errorStatuses, { status: 500 });
  }
}

// Mantener otros métodos no permitidos explícitamente para esta ruta
export async function POST() {
  return NextResponse.json(
    { message: 'Method not allowed' },
    { status: 405 }
  );
}