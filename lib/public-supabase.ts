// lib/public-supabase.ts
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('FATAL ERROR: NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY is not defined.');
}

// Inicializa y exporta el cliente de Supabase con la clave anónima.
// Es seguro usar este cliente en componentes de cliente (navegador).
export const supabase = createClient(supabaseUrl, supabaseAnonKey);