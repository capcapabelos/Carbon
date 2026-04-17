// lib/integrations/orquestador/credentials.ts

import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export interface UserCredentials {
  accessToken?: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
  [key: string]: any;
}

/**
 * Obtiene las credenciales del usuario para un servicio específico
 */
export async function getUserCredentials(
  userId: string,
  serviceType: string,
  credentialType?: string
): Promise<UserCredentials | null> {
  try {
    let query = supabase
      .from('user_credentials')
      .select('encrypted_data')
      .eq('created_by', userId)
      .eq('service_type', serviceType);

    if (credentialType) {
      query = query.eq('credential_type', credentialType);
    }

    const { data, error } = await query.single();

    if (error || !data) {
      console.error(`[Credentials] No credentials found for ${serviceType}:`, error);
      return null;
    }

    // TODO: Desencriptar en producción
    return data.encrypted_data as UserCredentials;
  } catch (error) {
    console.error('[Credentials] Error fetching credentials:', error);
    return null;
  }
}

/**
 * Valida que el usuario tenga las credenciales necesarias
 */
export function validateCredentials(
  credentials: UserCredentials | null,
  requiredFields: string[]
): { valid: boolean; missing: string[] } {
  if (!credentials) {
    return { valid: false, missing: requiredFields };
  }

  const missing = requiredFields.filter(field => !credentials[field]);
  return { valid: missing.length === 0, missing };
}
