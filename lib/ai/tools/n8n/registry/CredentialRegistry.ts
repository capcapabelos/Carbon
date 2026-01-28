// lib/ai/tools/n8n/registry/CredentialRegistry.ts
// 🔥 Re-export desde el nuevo sistema de credenciales
// Mantener para compatibilidad con imports existentes

export { 
  CredentialRegistry, 
  credentialLoader, 
  type CredentialField 
} from '@/lib/nodes/credentials';

export type { ICredentialType } from '@/lib/nodes/credentials/types';