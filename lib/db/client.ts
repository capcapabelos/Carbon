import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseServiceRoleKey) {
  throw new Error('FATAL: Faltan variables de entorno de Supabase en lib/db/client.ts');
}

/**
 * Cliente Único de Supabase para Backend
 * Optimizado para: Alto Tráfico, Persistencia y Bypass de RLS.
 */
export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
  global: {
    // 🚀 REUTILIZACIÓN DE CONEXIONES:
    // Evita el colapso por negociación de TLS en ráfagas masivas.
    fetch: (url, options) => {
      return fetch(url, { ...options, keepalive: true });
    },
  },
});

// Exportación por defecto para facilitar importaciones
export default supabaseAdmin;