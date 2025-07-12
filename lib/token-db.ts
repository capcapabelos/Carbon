// lib/token-db.ts
// Este archivo gestiona el almacenamiento y recuperación de tokens usando Supabase.

import { createClient } from '@supabase/supabase-js';

// Inicializa el cliente de Supabase.
// Usamos la Service Role Key para operaciones de backend, ya que tiene permisos completos.
// Asegúrate de que estas variables de entorno estén configuradas en tu .env.
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL as string,
  process.env.SUPABASE_SERVICE_ROLE_KEY as string, // ¡Usar la Service Role Key!
  {
    auth: {
      persistSession: false, // No persistir la sesión en el servidor
    },
  }
);

// Simula la interfaz básica de Firestore/Upstash para `db.collection().doc().get()` y `db.collection().doc().update()` / `db.collection().doc().set()`
// Esto permite que el resto de tu código (como status/all/route.ts) no necesite muchos cambios.
const db = {
  collection: (collectionName: string) => {
    // En Supabase, collectionName se mapea directamente al nombre de la tabla.
    const table = supabase.from(collectionName);

    return {
      doc: (docId: string) => {
        // En Supabase, no hay un concepto directo de "docId" como en Firestore.
        // Necesitamos inferir user_id y service_type del docId (ej. "user_id_service_type").
        const [userId, serviceType] = docId.split('_');

        if (!userId || !serviceType) {
          console.error(`[Supabase] Invalid docId format: ${docId}. Expected 'userId_serviceType'.`);
          // Devolver un objeto que simule un documento no existente o con error
          return {
            get: async () => ({ exists: false, data: () => null }),
            update: async () => { console.error("Cannot update with invalid docId."); },
            set: async () => { console.error("Cannot set with invalid docId."); },
            delete: async () => { console.error("Cannot delete with invalid docId."); },
          };
        }

        return {
          get: async () => {
            try {
              // Buscar por user_id y service_type
              const { data, error } = await table
                .select('*')
                .eq('user_id', userId)
                .eq('service_type', serviceType)
                .single(); // Espera un solo resultado

              if (error && error.code !== 'PGRST116') { // PGRST116 es "no rows found"
                console.error(`[Supabase] Error al obtener documento ${docId}:`, error);
                return { exists: false, data: () => null };
              }

              return {
                exists: !!data,
                data: () => {
                  if (!data) return null;
                  // Supabase devuelve fechas como strings ISO, convertirlas a Date
                  if (data.expires_at) data.expires_at = new Date(data.expires_at);
                  if (data.last_used_at) data.last_used_at = new Date(data.last_used_at);
                  if (data.created_at) data.created_at = new Date(data.created_at);
                  if (data.updated_at) data.updated_at = new Date(data.updated_at);
                  return data;
                },
              };
            } catch (error) {
              console.error(`[Supabase] Error inesperado al obtener documento ${docId}:`, error);
              return { exists: false, data: () => null };
            }
          },
          update: async (newData: any) => {
            try {
              // Supabase no tiene un "update by docId" directo. Actualizamos por user_id y service_type.
              const { error } = await table
                .update({
                  ...newData,
                  updated_at: new Date().toISOString(), // Asegurar que updated_at se actualice
                })
                .eq('user_id', userId)
                .eq('service_type', serviceType);

              if (error) {
                console.error(`[Supabase] Error al actualizar documento ${docId}:`, error);
              } else {
                console.log(`[Supabase] Documento ${docId} actualizado.`);
              }
            } catch (error) {
              console.error(`[Supabase] Error inesperado al actualizar documento ${docId}:`, error);
            }
          },
          set: async (data: any, options?: { merge: boolean }) => {
            try {
              // Para `set`, intentamos INSERTAR. Si ya existe (por la clave compuesta user_id, service_type),
              // Supabase permite `onConflict` para hacer un UPSERT (actualizar si existe, insertar si no).
              // Asumimos que `id` es auto-incremental y no lo proporcionamos en el `set`.

              const dataToInsert = {
                ...data,
                user_id: userId, // Asegurarse de que user_id esté en los datos
                service_type: serviceType, // Asegurarse de que service_type esté en los datos
                created_at: data.created_at || new Date().toISOString(),
                updated_at: new Date().toISOString(),
              };

              // Si "merge" es true, intentamos un UPSERT.
              // La clave de conflicto debe ser la clave única de tu tabla (user_id, service_type).
              if (options?.merge) {
                const { error } = await table
                  .upsert(dataToInsert, {
                    onConflict: 'user_id,service_type', // Clave compuesta para conflicto
                    ignoreDuplicates: false, // Permite actualizar si hay conflicto
                  });

                if (error) {
                  console.error(`[Supabase] Error al upsert documento ${docId}:`, error);
                } else {
                  console.log(`[Supabase] Documento ${docId} upserted.`);
                }
              } else {
                // Si merge es false (o no se especifica), intentamos insertar.
                // Si ya existe, esto fallará si tienes una restricción UNIQUE.
                const { error } = await table.insert(dataToInsert);

                if (error) {
                  console.error(`[Supabase] Error al establecer documento ${docId}:`, error);
                } else {
                  console.log(`[Supabase] Documento ${docId} establecido.`);
                }
              }
            } catch (error) {
              console.error(`[Supabase] Error inesperado al establecer documento ${docId}:`, error);
            }
          },
          delete: async () => {
            try {
              const { error } = await table
                .delete()
                .eq('user_id', userId)
                .eq('service_type', serviceType);

              if (error) {
                console.error(`[Supabase] Error al eliminar documento ${docId}:`, error);
              } else {
                console.log(`[Supabase] Documento ${docId} eliminado.`);
              }
            } catch (error) {
              console.error(`[Supabase] Error inesperado al eliminar documento ${docId}:`, error);
            }
          },
        };
      },
    };
  },
  // Simula FieldValue para serverTimestamp() si se usa en tu código
  firestore: {
    FieldValue: {
      serverTimestamp: () => new Date(), // En Supabase, solo devuelve la fecha actual
    },
  },
};

export { db };
