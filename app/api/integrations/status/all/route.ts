// app/api/integrations/status/all/route.ts
// Este endpoint obtiene el estado de todas las integraciones para un usuario.
// Implementa la lógica de refresco "Just-In-Time" (JIT) para tokens que expiran pronto.
// Ahora utiliza Supabase para el almacenamiento de tokens.

import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db'; // Importa tu implementación de DB para tokens (Supabase)
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; // Función para refrescar tokens con proveedores externos

// Lista DEFINITIVA de todos los tipos de servicio/integración que manejas.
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
      // La interfaz de db.get() devuelve { exists: boolean, data: () => any }.
      // Los errores de la base de datos (red, permisos) se capturan en el bloque catch externo.
      // const docSnap = await db.collection('api_connections')
      //   .doc(`${userId}_${serviceType}`) // Simula el acceso por docId para mantener la interfaz de db
      //   .get();

      const { data, error } = await supabase
        .from('api_connections')
        .select('*')
        .eq('user_id', userId)
        .eq('service_type', serviceType)
        .maybeSingle(); // Returns null if no rows found

      // console.log(data);

      // console.log(docSnap);

      // Si no se encontraron datos, la conexión no existe.
      if (!data) {
        continue; // Mantiene el estado 'disconnected' por defecto.
      }

      const connectionData = data; // Obtiene los datos del documento/fila
      // Esto es una medida de seguridad, ya que si docSnap.exists es true, data() no debería ser null
      // if (!connectionData) {
      //   continue;
      // }

      // Convierte las fechas de Supabase a objeto Date de JavaScript si son strings ISO.
      let expires_at = connectionData.expires_at ? new Date(connectionData.expires_at) : null;
      let connection_status = connectionData.connection_status;

      // Lógica para determinar si el token necesita ser refrescado.
      // Solo para proveedores OAuth que usan refresh_token y tienen expiración.
      const requiresOAuthRefresh = (serviceType === 'calendar' || serviceType === 'gmail' || serviceType === 'drive' || serviceType === 'linkedin' || serviceType === 'facebook' || serviceType === 'instagram');

      const needsRefresh = requiresOAuthRefresh && connectionData.refresh_token &&
        (!expires_at || (expires_at.getTime() - Date.now() < 5 * 60 * 1000) || (expires_at.getTime() < Date.now()));

      // Si el token está a punto de expirar y tenemos un refresh_token, intentamos refrescarlo.
      if (needsRefresh) {
        console.log(`[JIT Refresh] Intentando refrescar token de ${serviceType} para usuario ${userId}. Expira en: ${expires_at ? expires_at.toISOString() : 'N/A'}`);
        try {
          const { accessToken, expiresAt } = await refreshAccessToken(serviceType, connectionData.refresh_token);

          if (accessToken && expiresAt) {
            // Si se obtuvo un nuevo token, actualizar Supabase.
            const { error: updateError } = await db.collection('api_connections') // <-- CORREGIDO AQUÍ
              .doc(`${userId}_${serviceType}`)
              .update({
                access_token: accessToken,
                expires_at: expiresAt.toISOString(), // Guardar como ISO string
                connection_status: 'connected',
                updated_at: new Date().toISOString(), // Usar fecha actual
              });

            if (updateError) { // <-- AHORA updateError existe
              console.error(`[JIT Refresh] Error al actualizar Supabase para ${serviceType}:`, updateError);
              connection_status = 'error';
            } else {
              expires_at = expiresAt; // Actualiza la variable local para la respuesta
              connection_status = 'connected';
              console.log(`[JIT Refresh] Token de ${serviceType} refrescado exitosamente para usuario ${userId}.`);
            }
          } else {
            // Si refreshAccessToken no devuelve token o expiración, considerar fallo.
            console.warn(`[JIT Refresh] Falló el refresco del token de ${serviceType}: refreshAccessToken devolvió token nulo/inválido.`);
            const { error: updateError } = await db.collection('api_connections') // <-- CORREGIDO AQUÍ
              .doc(`${userId}_${serviceType}`)
              .update({
                access_token: null,
                expires_at: null,
                connection_status: 'disconnected',
                error: 'Refresh failed: no new access token received',
                updated_at: new Date().toISOString(),
              });
            connection_status = 'disconnected'; // Actualizar para la respuesta actual
            if (updateError) console.error("Error al actualizar Supabase después de fallo de refresco:", updateError);
          }
        } catch (refreshError: any) {
          // Capturar errores durante el proceso de refresco (ej. red, API externa)
          const errorMessage = refreshError.message || String(refreshError);
          console.error(`[JIT Refresh] Error crítico al refrescar el token de ${serviceType}:`, errorMessage);

          const { error: updateError } = await db.collection('api_connections') // <-- CORREGIDO AQUÍ
            .doc(`${userId}_${serviceType}`)
            .update({
              access_token: null,
              expires_at: null,
              connection_status: 'error',
              error: errorMessage,
              updated_at: new Date().toISOString(),
            });
          connection_status = 'error'; // Actualizar para la respuesta actual
          if (updateError) console.error("Error al actualizar Supabase después de error crítico de refresco:", updateError);
        }
      }

      // Determina el estado final para la respuesta.
      const isExpired = expires_at && expires_at < new Date();
      const connectedStatus = (connection_status === 'connected' && !isExpired);

      allIntegrationStatuses[serviceType] = {
        connected: isExpired ? 'pending' : (connectedStatus ? 'connected' : (connection_status || 'disconnected')),
        lastUsed: connectionData.last_used_at ? new Date(connectionData.last_used_at).toISOString() : null, // Convierte a String
        expiresAt: expires_at?.toISOString() ?? null,
        error: connectionData.error || null // Propagar el campo 'error' si existe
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