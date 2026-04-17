// lib/nodes/credentials/supabase/index.ts

export { SupabaseApi, supabaseApiCredentials } from './SupabaseApi.credentials';

import { SupabaseApi } from './SupabaseApi.credentials';
import type { ICredentialType } from '../types';

export const supabaseCredentials: ICredentialType[] = [
  new SupabaseApi(),
];

export const supabaseAuthValueMap: Record<string, string> = {
  serviceRole: 'supabaseApi',
};

export type SupabaseCredentialType = 'supabaseApi';
