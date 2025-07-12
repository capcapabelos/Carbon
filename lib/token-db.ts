// lib/token-db.ts
// Este archivo gestiona el almacenamiento y recuperación de tokens usando Supabase.

import { createClient, SupabaseClient } from '@supabase/supabase-js';

// Inicializa el cliente de Supabase.
const supabase: SupabaseClient = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL as string,
  process.env.SUPABASE_SERVICE_ROLE_KEY as string,
  {
    auth: {
      persistSession: false,
    },
  }
);

// Simula la interfaz básica de Firestore/Upstash para `db.collection().doc().get()` y `db.collection().doc().update()` / `db.collection().doc().set()`
const db = {
  collection: (collectionName: string) => {
    const table = supabase.from(collectionName);

    return {
      doc: (docId: string) => {
        const [userId, serviceType] = docId.split('_');

        if (!userId || !serviceType) {
          console.error(`[Supabase] Invalid docId format: ${docId}. Expected 'userId_serviceType'.`);
          return {
            exists: false, data: () => null,
            update: async (newData: any) => ({ error: { message: "Invalid docId for update" } }), // Devuelve un error
            set: async (data: any, options?: { merge: boolean }) => ({ error: { message: "Invalid docId for set" } }), // Devuelve un error
            delete: async () => ({ error: { message: "Invalid docId for delete" } }), // Devuelve un error
          };
        }

        return {
          get: async () => {
            try {
              const { data, error } = await table
                .select('*')
                .eq('user_id', userId)
                .eq('service_type', serviceType)
                .single();

              if (error && error.code !== 'PGRST116') {
                console.error(`[Supabase] Error al obtener documento ${docId}:`, error);
                return { exists: false, data: () => null }; 
              }

              return {
                exists: !!data,
                data: () => {
                  if (!data) return null;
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
          // --- CAMBIO AQUÍ: update ahora devuelve { error } ---
          update: async (newData: any): Promise<{ error: any | null }> => {
            try {
              const { error } = await table
                .update({
                  ...newData,
                  updated_at: new Date().toISOString(),
                })
                .eq('user_id', userId)
                .eq('service_type', serviceType);

              if (error) {
                console.error(`[Supabase] Error al actualizar documento ${docId}:`, error);
              } else {
                console.log(`[Supabase] Documento ${docId} actualizado.`);
              }
              return { error }; // Devuelve el error de Supabase (o null si no hay)
            } catch (error) {
              console.error(`[Supabase] Error inesperado al actualizar documento ${docId}:`, error);
              return { error: error }; // Devuelve el error inesperado
            }
          },
          // --- CAMBIO AQUÍ: set ahora devuelve { error } ---
          set: async (data: any, options?: { merge: boolean }): Promise<{ error: any | null }> => {
            try {
              let dataToStore = { ...data };

              if (options?.merge) {
                const currentData = await table.select('*').eq('user_id', userId).eq('service_type', serviceType).single();
                const parsedCurrentData = currentData.data || {};
                dataToStore = { ...parsedCurrentData, ...data };
              }

              const { error } = await table
                .upsert({
                  ...dataToStore, // Usa dataToStore que ya incluye user_id, service_type
                  user_id: userId, // Asegurarse de que user_id esté en los datos
                  service_type: serviceType, // Asegurarse de que service_type esté en los datos
                  created_at: dataToStore.created_at || new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                }, {
                  onConflict: 'user_id,service_type',
                  ignoreDuplicates: false,
                });

              if (error) {
                console.error(`[Supabase] Error al establecer documento ${docId}:`, error);
              } else {
                console.log(`[Supabase] Documento ${docId} establecido.`);
              }
              return { error }; // Devuelve el error de Supabase (o null si no hay)
            } catch (error) {
              console.error(`[Supabase] Error inesperado al establecer documento ${docId}:`, error);
              return { error: error }; // Devuelve el error inesperado
            }
          },
          // --- CAMBIO AQUÍ: delete ahora devuelve { error } ---
          delete: async (): Promise<{ error: any | null }> => {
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
              return { error }; // Devuelve el error de Supabase (o null si no hay)
            } catch (error) {
              console.error(`[Supabase] Error inesperado al eliminar documento ${docId}:`, error);
              return { error: error }; // Devuelve el error inesperado
            }
          },
        };
      },
    };
  },
  firestore: {
    FieldValue: {
      serverTimestamp: () => new Date(),
    },
  },
};

export { db, supabase };