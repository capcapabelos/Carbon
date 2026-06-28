// ═══════════════════════════════════════════════════════════════════
// lib/services/credentials.ts — Shared credential resolution for
// service adapters (wizard-time discovery endpoints).
//
// Mirrors the encryption scheme used by /api/integrations/[service]/*
// and /api/credentials/*.  Any adapter's Phase B schema/locator
// endpoints route through here.
// ═══════════════════════════════════════════════════════════════════

import crypto from 'crypto';
import { supabaseRLS as supabaseAdmin } from '@/lib/db/supabase-rls';
// Real service-role client (BYPASSES RLS) — only for worker contexts where no
// Clerk request scope exists. `supabaseAdmin` above is actually the RLS client.
import supabaseServiceRole from '@/lib/db/client';

export type ServiceCredentials = Record<string, any>;

interface DecryptedPayload {
  iv:      string;
  authTag: string;
  data:    string;
}

function decryptCredentialPayload(encrypted: DecryptedPayload | ServiceCredentials): ServiceCredentials {
  // If already decrypted (legacy plain JSON), pass through.
  if (!encrypted || typeof encrypted !== 'object') return {};
  if (!('iv' in encrypted) || !('data' in encrypted)) {
    return encrypted as ServiceCredentials;
  }
  const key = process.env.CREDENTIALS_ENCRYPTION_KEY
    || process.env.NEXTAUTH_SECRET
    || 'default-dev-key-32-chars-long!!';
  const keyBuffer = crypto.scryptSync(key, 'salt', 32);
  const iv = Buffer.from((encrypted as DecryptedPayload).iv, 'hex');
  const authTag = Buffer.from((encrypted as DecryptedPayload).authTag, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuffer, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update((encrypted as DecryptedPayload).data, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return JSON.parse(decrypted) as ServiceCredentials;
}

export interface LoadCredentialsResult {
  ok:     true;
  credentials: ServiceCredentials;
}
export interface LoadCredentialsError {
  ok:     false;
  error:  string;
  status: number;
}

/**
 * Fetch credentials for `credentialId`, scoped to the session's RLS
 * (caller must already be inside `withRLSContext(...)`).  The RLS
 * policy enforces that the credential belongs to the current user.
 * Service type is validated so credentials from a different service
 * can't be misused.
 */
export async function loadServiceCredentials(
  credentialId: string,
  serviceType:  string,
): Promise<LoadCredentialsResult | LoadCredentialsError> {
  const { data, error } = await supabaseAdmin
    .from('user_credentials')
    .select('id, service_type, encrypted_data')
    .eq('id', credentialId)
    .eq('service_type', serviceType)
    .single();

  if (error || !data) {
    return { ok: false, error: 'Credential not found', status: 404 };
  }

  try {
    const credentials = decryptCredentialPayload(data.encrypted_data);
    return { ok: true, credentials };
  } catch (e: any) {
    return {
      ok:     false,
      error:  `Failed to decrypt credentials: ${e?.message ?? 'unknown error'}`,
      status: 500,
    };
  }
}

/**
 * Service-role variant for WORKER contexts (no Clerk request → no RLS JWT).
 * Bypasses RLS via the admin client, so callers MUST already have established
 * the credential belongs to the job's workspace before invoking.
 */
export async function loadServiceCredentialsAdmin(
  credentialId: string,
  serviceType:  string,
): Promise<LoadCredentialsResult | LoadCredentialsError> {
  const { data, error } = await supabaseServiceRole
    .from('user_credentials')
    .select('id, service_type, encrypted_data')
    .eq('id', credentialId)
    .eq('service_type', serviceType)
    .single();

  if (error || !data) {
    return { ok: false, error: 'Credential not found', status: 404 };
  }
  try {
    const credentials = decryptCredentialPayload(data.encrypted_data);
    return { ok: true, credentials };
  } catch (e: any) {
    return { ok: false, error: `Failed to decrypt credentials: ${e?.message ?? 'unknown error'}`, status: 500 };
  }
}
