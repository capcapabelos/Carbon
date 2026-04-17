// lib/token-db.ts
// Este archivo gestiona el almacenamiento y recuperación de tokens usando Supabase
// Implementa un patrón Singleton para asegurar una única instancia de la conexión a Supabase.

import { createClient, SupabaseClient } from '@supabase/supabase-js';

// Declarar variables para almacenar la única instancia de Supabase Client y la interfaz `db`.
// Se inicializan como `undefined` y se les asigna el tipo `SupabaseClient | undefined` y `any | undefined`.
let _supabase: SupabaseClient | undefined;
let _db: any | undefined; // Usamos 'any' para la interfaz simulada 'db'

// Función para inicializar Supabase Client y la interfaz `db` si no lo han sido ya.
function initializeSupabaseClient() {
    // AÑADE ESTA LÍNEA CLAVE PARA ASEGURAR QUE SÓLO SE EJECUTE EN EL SERVIDOR
    if (typeof window === 'undefined' && _supabase === undefined) { 
        // --- Verificaciones de Variables de Entorno ---
        const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
        const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

        if (!supabaseUrl) {
            throw new Error('FATAL ERROR: NEXT_PUBLIC_SUPABASE_URL is not defined in environment variables! Please check your .env.local file or deployment configuration.');
        }
        if (!supabaseServiceRoleKey) {
            throw new Error('FATAL ERROR: SUPABASE_SERVICE_ROLE_KEY is not defined in environment variables! Please check your .env.local file or deployment configuration.');
        }
        // --- Fin Verificaciones ---

        // Inicializa el cliente de Supabase.
        _supabase = createClient(
            supabaseUrl,
            supabaseServiceRoleKey,
            {
                auth: {
                    persistSession: false, // No persistir la sesión en el servidor
                },
            }
        );

        // Simula la interfaz de Firestore/Upstash para `_db.collection().doc().get()` etc.
        _db = {
            collection: (collectionName: string) => {
                const table = _supabase!.from(collectionName);

                return {
                    doc: (docId: string) => {
                        const [userId, serviceType] = docId.split('_');

                        if (!userId || !serviceType) {
                            console.error(`[Supabase] Invalid docId format: ${docId}. Expected 'userId_serviceType'.`);
                            return {
                                exists: false, data: () => null,
                                update: async (newData: any) => ({ error: { message: "Invalid docId for update" } }),
                                set: async (data: any, options?: { merge: boolean }) => ({ error: { message: "Invalid docId for set" } }),
                                delete: async () => ({ error: { message: "Invalid docId for delete" } }),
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
                                    return { error };
                                } catch (error) {
                                    console.error(`[Supabase] Error inesperado al actualizar documento ${docId}:`, error);
                                    return { error: error };
                                }
                            },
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
                                            ...dataToStore,
                                            user_id: userId,
                                            service_type: serviceType,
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
                                    return { error };
                                } catch (error) {
                                    console.error(`[Supabase] Error inesperado al establecer documento ${docId}:`, error);
                                    return { error: error };
                                }
                            },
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
                                    return { error };
                                } catch (error) {
                                    console.error(`[Supabase] Error inesperado al eliminar documento ${docId}:`, error);
                                    return { error: error };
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
    }
}

// Exporta getters para asegurar que el cliente siempre se inicialice antes de ser usado.
// Esto ayuda a TypeScript a entender que no será `undefined`.
export const db = (function() {
    initializeSupabaseClient();
    return _db!;
})();

export const supabase = (function() {
    initializeSupabaseClient();
    return _supabase!;
})();
