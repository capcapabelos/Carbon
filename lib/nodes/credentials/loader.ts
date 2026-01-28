// lib/nodes/credentials/loader.ts
// Carga dinámica de credenciales

import type { 
  ICredentialType, 
  ICredentialTypeData, 
  KnownCredentials,
} from './types';
import { inferServiceName, inferAuthType } from './types';

// ============================================================================
// CREDENTIAL FIELD (Para UI)
// ============================================================================

export interface CredentialField {
  name: string;
  displayName: string;
  type: 'string' | 'password';
  required: boolean;
  placeholder?: string;
  description?: string;
  helpUrl?: string;
  default?: any;
}

// ============================================================================
// CREDENTIAL LOADER CLASS
// ============================================================================

export class CredentialLoader {
  private credentials: Map<string, ICredentialTypeData> = new Map();
  private credentialsLowercase: Map<string, string> = new Map(); // 🔥 Índice case-insensitive
  private known: KnownCredentials = {};
  private serviceIndex: Map<string, string[]> = new Map();
  private authValueIndex: Map<string, Map<string, string>> = new Map();

  register(credential: ICredentialType, sourcePath: string = 'dynamic'): void {
    const { name, authValue } = credential;
    
    // Evitar duplicados
    if (this.credentials.has(name)) {
      console.log(`[CredentialLoader] Skipping duplicate: ${name}`);
      return;
    }
    
    this.credentials.set(name, {
      type: credential,
      sourcePath,
    });

    // 🔥 Índice lowercase para búsqueda case-insensitive
    this.credentialsLowercase.set(name.toLowerCase(), name);

    this.known[name] = {
      className: credential.constructor?.name || name,
      sourcePath,
      extends: credential.extends,
    };

    // Indexar por servicio
    const service = inferServiceName(name);
    if (!this.serviceIndex.has(service)) {
      this.serviceIndex.set(service, []);
    }
    
    // Evitar duplicados en el índice de servicio
    if (!this.serviceIndex.get(service)!.includes(name)) {
      this.serviceIndex.get(service)!.push(name);
    }

    // Indexar por authValue
    if (authValue) {
      if (!this.authValueIndex.has(service)) {
        this.authValueIndex.set(service, new Map());
      }
      this.authValueIndex.get(service)!.set(authValue, name);
      this.authValueIndex.get(service)!.set(authValue.toLowerCase(), name);
    }

    console.log(`[CredentialLoader] Registered: ${name} (service: ${service}, authValue: ${authValue || 'none'})`);
  }

  registerMany(credentials: ICredentialType[]): void {
    for (const cred of credentials) {
      this.register(cred);
    }
  }

  // 🔥 ACTUALIZADO: Búsqueda case-insensitive
  get(name: string): ICredentialType | undefined {
    // Primero buscar exacto
    const exact = this.credentials.get(name);
    if (exact) return exact.type;
    
    // Luego buscar case-insensitive
    const correctName = this.credentialsLowercase.get(name.toLowerCase());
    if (correctName) {
      return this.credentials.get(correctName)?.type;
    }
    
    return undefined;
  }

  // 🔥 ACTUALIZADO: has también case-insensitive
  has(name: string): boolean {
    return this.credentials.has(name) || this.credentialsLowercase.has(name.toLowerCase());
  }

  getAll(): ICredentialType[] {
    return Array.from(this.credentials.values()).map(d => d.type);
  }

  // 🔥 ACTUALIZADO: Búsqueda más flexible por servicio
  getByService(service: string): ICredentialType[] {
    // Normalizar el servicio buscado
    let normalizedService = service.toLowerCase().replace(/[^a-z0-9]/g, '');
    
    // 🔥 Si no encuentra directo, intentar sin sufijos comunes
    if (!this.serviceIndex.has(normalizedService)) {
      const suffixes = [
        'oauth2api', 'webhookapi', 'botapi', 'graphapi', 'graphappapi',
        'leadadsoauth2api', 'triggerapi', 'api', 'oauth2', 'webhook', 
        'bot', 'trigger', 'password', 'credentials'
      ];
      
      for (const suffix of suffixes) {
        if (normalizedService.endsWith(suffix)) {
          const withoutSuffix = normalizedService.slice(0, -suffix.length);
          if (this.serviceIndex.has(withoutSuffix)) {
            normalizedService = withoutSuffix;
            break;
          }
        }
      }
    }
    
    const credentialNames = this.serviceIndex.get(normalizedService) || [];
    
    if (credentialNames.length === 0) {
      // 🔥 Fallback: buscar por coincidencia parcial
      for (const [indexedService, names] of this.serviceIndex) {
        if (normalizedService.startsWith(indexedService) || indexedService.startsWith(normalizedService)) {
          return [...new Set(names)]
            .map(name => this.get(name))
            .filter((c): c is ICredentialType => c !== undefined);
        }
      }
      
      return this.getAll().filter(cred => 
        inferServiceName(cred.name) === normalizedService
      );
    }
    
    // Usar Set para garantizar unicidad
    const uniqueNames = [...new Set(credentialNames)];
    
    return uniqueNames
      .map(name => this.get(name))
      .filter((c): c is ICredentialType => c !== undefined);
  }

  resolveByAuthValue(service: string, authValue?: string): string {
    const normalizedService = service.toLowerCase().replace(/[^a-z0-9]/g, '');
    
    if (!authValue) {
      const serviceCredentials = this.serviceIndex.get(normalizedService);
      return serviceCredentials?.[0] || '';
    }
    
    const serviceAuthMap = this.authValueIndex.get(normalizedService);
    if (serviceAuthMap) {
      const exact = serviceAuthMap.get(authValue);
      if (exact) return exact;
      
      const lower = serviceAuthMap.get(authValue.toLowerCase());
      if (lower) return lower;
    }
    
    const credentials = this.getByService(normalizedService);
    for (const cred of credentials) {
      if (cred.authValue === authValue) return cred.name;
      
      const authLower = authValue.toLowerCase();
      if (authLower.includes('bot') && cred.authValue === 'botToken') return cred.name;
      if (authLower.includes('webhook') && cred.authValue === 'webhook') return cred.name;
      if (authLower.includes('oauth') && cred.authValue?.includes('OAuth')) return cred.name;
      if (authLower.includes('token') && cred.authValue === 'accessToken') return cred.name;
      if (authLower.includes('key') && cred.authValue === 'apiKey') return cred.name;
    }
    
    return credentials[0]?.name || '';
  }

  getServices(): string[] {
    return Array.from(this.serviceIndex.keys());
  }

  getFieldsForCredential(credentialName: string): CredentialField[] {
    const credential = this.get(credentialName);
    if (!credential) return [];

    return credential.properties
      .filter(prop => prop.type !== 'hidden')
      .map(prop => {
        const isPassword = 
          prop.typeOptions?.password === true ||
          prop.name.toLowerCase().includes('secret') ||
          prop.name.toLowerCase().includes('token') ||
          prop.name.toLowerCase().includes('password') ||
          prop.name.toLowerCase().includes('key');

        return {
          name: prop.name,
          displayName: prop.displayName || prop.name,
          type: isPassword ? 'password' : 'string',
          required: prop.required !== false && prop.default === undefined,
          placeholder: prop.placeholder,
          description: prop.description || prop.hint,
          helpUrl: credential.documentationUrl,
          default: prop.default,
        } as CredentialField;
      });
  }

  getFieldsForService(service: string): Record<string, CredentialField[]> {
    const credentials = this.getByService(service);
    const result: Record<string, CredentialField[]> = {};

    for (const cred of credentials) {
      result[cred.name] = this.getFieldsForCredential(cred.name);
    }

    return result;
  }

  getAuthType(credentialName: string): string {
    return inferAuthType(credentialName);
  }

  getDocumentationUrl(credentialName: string): string | undefined {
    return this.get(credentialName)?.documentationUrl;
  }

  getAuthValue(credentialName: string): string | undefined {
    return this.get(credentialName)?.authValue;
  }

  getStats(): { total: number; byService: Record<string, number> } {
    const byService: Record<string, number> = {};
    
    for (const [service, names] of this.serviceIndex) {
      byService[service] = names.length;
    }

    return { total: this.credentials.size, byService };
  }

  reset(): void {
    this.credentials.clear();
    this.credentialsLowercase.clear();
    this.known = {};
    this.serviceIndex.clear();
    this.authValueIndex.clear();
  }
}

export const credentialLoader = new CredentialLoader();