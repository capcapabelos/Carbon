// app/api/integrations/status/refresh-all/route.ts
// Versión global para refrescar tokens de TODOS los usuarios con integraciones activas.
// Ahora utiliza Supabase para el almacenamiento de tokens.

import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db'; // ¡IMPORTANTE! Importa db Y supabase
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; // Asegúrate de que esta ruta sea correcta

// Lista DEFINITIVA de todos los tipos de servicio/integración que manejas
const SERVICE_TYPES = [
  'shopify',
  'calendar',
  'linkedin',
  'facebook',
  'instagram',
  'gmail',
  'drive',
  'notion',
];

export async function GET() {
  try {
    // 1) Obtener todos los user_id únicos con integraciones activas desde Supabase
    // CORRECCIÓN: Seleccionar todos los user_id y luego obtener los únicos con un Set de JavaScript.
    // Esto es robusto y compatible con TypeScript.
    const { data: allConnectionsRaw, error: allConnectionsError } = await supabase
        .from('api_connections')
        .select('user_id'); // Solo selecciona la columna 'user_id'

    if (allConnectionsError) {
        console.error('Error fetching user_ids from Supabase:', allConnectionsError);
        throw new Error('Failed to fetch users for refresh.');
    }
    
    // Usar un Set para obtener solo los user_id únicos.
    const uniqueUserIdsSet = new Set<string>();
    allConnectionsRaw.forEach((row: any) => {
        if (row.user_id) { // Asegurarse de que el user_id existe
            uniqueUserIdsSet.add(row.user_id);
        }
    });
    const users = Array.from(uniqueUserIdsSet); // Convertir el Set a un array

    const refreshSummary: {
      [userId: string]: {
        refreshed: string[];
        failed: string[];
      };
    } = {};

    console.log(`[Cron Refresh] Iniciando proceso de refresco para ${users.length} usuarios.`);

    for (const userId of users) {
      refreshSummary[userId] = { refreshed: [], failed: [] };

      // 2) Para cada usuario, obtener sus conexiones que podrían necesitar refresco desde Supabase
      // Usamos el cliente 'supabase' directo aquí para las consultas de tabla.
      const { data: userConnections, error: userConnectionsError } = await supabase.from('api_connections')
        .select('*')
        .eq('user_id', userId)
        .in('service_type', SERVICE_TYPES); // Filtra por service_types relevantes

      if (userConnectionsError) {
        console.error(`Error fetching connections for user ${userId}:`, userConnectionsError);
        continue; // Continúa con el siguiente usuario si falla la búsqueda
      }

      const connectionsMap = new Map<string, any>();
      userConnections.forEach((row: any) => {
        connectionsMap.set(row.service_type, row);
      });

      for (const serviceType of SERVICE_TYPES) {
        const connection = connectionsMap.get(serviceType);

        // Si no hay conexión o no hay refresh_token para este tipo de servicio, continuar
        // Notion y Shopify no usan refresh_token de la misma manera.
        const requiresOAuthRefresh = (serviceType === 'calendar' || serviceType === 'gmail' || serviceType === 'drive' || serviceType === 'linkedin' || serviceType === 'facebook' || serviceType === 'instagram');
        
        if (!connection || !connection.refresh_token || !requiresOAuthRefresh) {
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
              // Si se obtuvo un nuevo token, actualizar Supabase usando la interfaz 'db' simulada
              const { error: updateError } = await db.collection('api_connections')
                .doc(`${userId}_${serviceType}`)
                .update({
                  access_token: accessToken,
                  expires_at: expiresAt.toISOString(), // Guardar como ISO string
                  connection_status: 'connected',
                  updated_at: new Date().toISOString(), // Usar fecha actual
                });

              if (updateError) {
                console.error(`[Cron Refresh - ${userId}] Error al actualizar Supabase para ${serviceType}:`, updateError);
                refreshSummary[userId].failed.push(serviceType);
              } else {
                refreshSummary[userId].refreshed.push(serviceType);
                console.log(`[Cron Refresh - ${userId}] Token de ${serviceType} refrescado exitosamente.`);
              }
            } else {
              // Si refreshAccessToken no devuelve token o expiración, considerar fallo
              console.warn(`[Cron Refresh - ${userId}] Falló el refresco del token de ${serviceType}: refreshAccessToken devolvió token nulo/inválido.`);
              const { error: updateError } = await db.collection('api_connections')
                .doc(`${userId}_${serviceType}`)
                .update({
                  access_token: null,
                  expires_at: null,
                  connection_status: 'disconnected',
                  error: 'Refresh failed: no new access token received',
                  updated_at: new Date().toISOString(),
                });
              refreshSummary[userId].failed.push(serviceType);
              if (updateError) console.error("Error al actualizar Supabase después de fallo de refresco:", updateError);
            }
          } catch (refreshError: any) {
            // Capturar errores durante el proceso de refresco (ej. red, API externa)
            const errorMessage = refreshError.message || String(refreshError);
            console.error(`[Cron Refresh - ${userId}] Error crítico al refrescar el token de ${serviceType}:`, errorMessage);

            const { error: updateError } = await db.collection('api_connections')
              .doc(`${userId}_${serviceType}`)
              .update({
                access_token: null,
                expires_at: null,
                connection_status: 'error',
                error: errorMessage,
                updated_at: new Date().toISOString(),
              });
            refreshSummary[userId].push(serviceType);
            if (updateError) console.error("Error al actualizar Supabase después de error crítico de refresco:", updateError);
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
      summary: refreshSummary,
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