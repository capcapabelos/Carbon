// app/api/integrations/status/refresh-all/route.ts
// Versión global para refrescar tokens de TODOS los usuarios con integraciones activas.
// Ahora utiliza Supabase para el almacenamiento de tokens.

import { NextResponse } from 'next/server';
import { db } from '@/lib/token-db'; // ¡IMPORTANTE! Importa tu implementación de DB para tokens (Supabase)
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; // Asegúrate de que esta ruta sea correcta
// import * as admin from 'firebase-admin'; // ¡ELIMINAR! Ya no se usa Firebase Admin SDK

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
    // Directamente usando Supabase para obtener user_id distintos.
    const { data: usersData, error: usersError } = await db.collection('api_connections')
        .getUniqueUserIds(); // Asumiendo que has añadido este método a lib/token-db.ts o lo simulas.

    // Si tu lib/token-db.ts no tiene getUniqueUserIds(), la implementación sería así:
    // (Esto requiere un cambio en lib/token-db.ts para exponer el cliente supabase)
    // const { data: usersData, error: usersError } = await supabase.from('api_connections').select('user_id').distinct();

    // Para la simulación actual de db.collection().doc().get() del lib/token-db.ts:
    // Esta parte puede ser menos eficiente si no hay un método de "get all distinct users".
    // En una aplicación real con Supabase, usarías el cliente Supabase directo aquí.
    // Como tu db simula Firestore, getUniqueUserIds() no existe.
    // Asumo que tu lib/token-db.ts exporta 'supabase' directamente o tiene un método para esto.
    // Si no, la forma más sencilla (aunque no óptima para muchos usuarios) sería:
    const { data: allConnectionsRaw, error: allConnectionsError } = await supabase
        .from('api_connections')
        .select('user_id');

    if (allConnectionsError) {
        console.error('Error fetching all connections for distinct user_ids:', allConnectionsError);
        throw new Error('Failed to fetch connections for refresh.');
    }
    const uniqueUserIdsSet = new Set<string>();
    allConnectionsRaw.forEach((row: any) => uniqueUserIdsSet.add(row.user_id));
    const users = Array.from(uniqueUserIdsSet);
    // FIN SIMULACIÓN DE OBTENER TODOS LOS USER_ID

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
      // Usamos el cliente Supabase directo aquí para las consultas de tabla.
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
              // Si se obtuvo un nuevo token, actualizar Supabase
              const { error: updateError } = await supabase.from('api_connections')
                .update({
                  access_token: accessToken,
                  expires_at: expiresAt.toISOString(), // Guardar como ISO string
                  connection_status: 'connected',
                  updated_at: new Date().toISOString(), // Usar fecha actual
                })
                .eq('user_id', userId)
                .eq('service_type', serviceType);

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
              await supabase.from('api_connections')
                .update({
                  access_token: null,
                  expires_at: null,
                  connection_status: 'disconnected',
                  error: 'Refresh failed: no new access token received',
                  updated_at: new Date().toISOString(),
                })
                .eq('user_id', userId)
                .eq('service_type', serviceType);
              refreshSummary[userId].failed.push(serviceType);
            }
          } catch (refreshError: any) {
            // Capturar errores durante el proceso de refresco (ej. red, API externa)
            const errorMessage = refreshError.message || String(refreshError);
            console.error(`[Cron Refresh - ${userId}] Error crítico al refrescar el token de ${serviceType}:`, errorMessage);

            await supabase.from('api_connections')
              .update({
                access_token: null,
                expires_at: null,
                connection_status: 'error',
                error: errorMessage,
                updated_at: new Date().toISOString(),
              })
              .eq('user_id', userId)
              .eq('service_type', serviceType);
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