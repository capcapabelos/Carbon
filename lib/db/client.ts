// lib/db/client.ts

// ❌ ELIMINA: Ya no necesitamos la librería 'pg' (node-postgres)
// import { Pool } from 'pg';

// ✅ AÑADE: Importa la función para crear el cliente de Supabase
import { createClient } from '@supabase/supabase-js';

// Asegúrate de que estas variables de entorno estén definidas:
// NEXT_PUBLIC_SUPABASE_URL = URL de tu proyecto Supabase (ej. https://xxxx.supabase.co)
// SUPABASE_SERVICE_ROLE_KEY = Tu "Service Role Key" de Supabase (no la clave pública 'anon')
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Verificación básica para asegurar que las variables de entorno están cargadas
if (!supabaseUrl || !supabaseServiceRoleKey) {
  throw new Error('Faltan variables de entorno de Supabase. Asegúrate de que NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY están configuradas.');
}

// ✅ Crea y exporta el cliente de Supabase para el lado del servidor (API Routes)
// Este cliente usa la 'service_role_key' y por lo tanto BYPASSA Row Level Security (RLS)
// Es ideal para tus rutas de API donde la lógica ya valida la autorización.
const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: {
    // Es importante no persistir la sesión en el servidor para evitar problemas
    // con múltiples solicitudes o usuarios.
    persistSession: false,
  },
});

// ✅ Exporta el cliente de Supabase en lugar del pool de pg
export default supabaseAdmin;

// ❌ ELIMINA: Ya no necesitas la función 'query' si vas a usar el SDK de Supabase
// export async function query(text: string, params?: any[]) {
//   const client = await pool.connect();
//   try {
//     const result = await client.query(text, params);
//     return result;
//   } finally {
//     client.release();
//   }
// }