// lib/nodes/credentials/loader.ts
// Carga dinámica de credenciales
// 🔥 v12.0: +Microsoft (SharePoint, SQL, Teams, To Do)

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
  // Añadimos 'options' al tipo para que la comparación en la UI sea válida
  type: 'string' | 'password' | 'options' | 'number' | 'boolean'; 
  required: boolean;
  placeholder?: string;
  description?: string;
  helpUrl?: string;
  default?: any;
  // 🔥 PROPIEDADES CRÍTICAS AÑADIDAS:
  typeOptions?: {
    password?: boolean;
    [key: string]: any;
  };
  options?: Array<{ label: string; value: string }>;
}

// ============================================================================
// SERVICE NAME ALIASES
// ============================================================================

/**
 * 🔥 Aliases para normalizar nombres de servicios desde nodos
 * Mapea variaciones de nombres de nodos a nombres de servicios de credenciales
 */
const SERVICE_ALIASES: Record<string, string> = {
  // Microsoft específicos
  'microsoftteams': 'microsoftteams',
  'teams': 'microsoftteams',
  'microsofttodo': 'microsofttodo',
  'todo': 'microsofttodo',
  'microsoftsharepoint': 'microsoftsharepoint',
  'sharepoint': 'microsoftsharepoint',
  'microsoftsql': 'microsoftsql',
  'mssql': 'microsoftsql',
  
  // Otros aliases comunes
  'googlesheets': 'googlesheets',
  'sheets': 'googlesheets',
  'googlebigquery': 'googlebigquery',
  'bigquery': 'googlebigquery',
  'googlecalendar': 'googlecalendar',
  'calendar': 'googlecalendar',
};

// ============================================================================
// CREDENTIAL LOADER CLASS
// ============================================================================

export class CredentialLoader {
  private credentials: Map<string, ICredentialTypeData> = new Map();
  private credentialsLowercase: Map<string, string> = new Map();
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

    // Índice lowercase para búsqueda case-insensitive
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

  has(name: string): boolean {
    return this.credentials.has(name) || this.credentialsLowercase.has(name.toLowerCase());
  }

  getAll(): ICredentialType[] {
    return Array.from(this.credentials.values()).map(d => d.type);
  }

  /**
   * 🔥 Obtiene credenciales por servicio con soporte para aliases
   */
  getByService(service: string): ICredentialType[] {
    // Normalizar el servicio buscado
    let normalizedService = service.toLowerCase().replace(/[^a-z0-9]/g, '');
    
    // 🔥 Aplicar alias si existe
    if (SERVICE_ALIASES[normalizedService]) {
      normalizedService = SERVICE_ALIASES[normalizedService];
    }
    
    // Buscar directamente en el índice
    const credentialNames = this.serviceIndex.get(normalizedService);
    
    if (credentialNames && credentialNames.length > 0) {
      // Usar Set para garantizar unicidad
      const uniqueNames = [...new Set(credentialNames)];
      return uniqueNames
        .map(name => this.get(name))
        .filter((c): c is ICredentialType => c !== undefined);
    }
    
    // Si no encuentra directo, intentar sin sufijos comunes
    const suffixes = [
      'oauth2api', 'webhookapi', 'botapi', 'graphapi', 'graphappapi',
      'leadadsoauth2api', 'triggerapi', 'api', 'oauth2', 'webhook', 
      'bot', 'trigger', 'password', 'credentials'
    ];
    
    for (const suffix of suffixes) {
      if (normalizedService.endsWith(suffix)) {
        const withoutSuffix = normalizedService.slice(0, -suffix.length);
        const creds = this.serviceIndex.get(withoutSuffix);
        if (creds && creds.length > 0) {
          const uniqueNames = [...new Set(creds)];
          return uniqueNames
            .map(name => this.get(name))
            .filter((c): c is ICredentialType => c !== undefined);
        }
      }
    }
    
    // Fallback: buscar por coincidencia parcial
    for (const [indexedService, names] of this.serviceIndex) {
      if (normalizedService.startsWith(indexedService) || indexedService.startsWith(normalizedService)) {
        const uniqueNames = [...new Set(names)];
        return uniqueNames
          .map(name => this.get(name))
          .filter((c): c is ICredentialType => c !== undefined);
      }
    }
    
    // Último fallback: inferir desde todos
    return this.getAll().filter(cred => 
      inferServiceName(cred.name) === normalizedService
    );
  }

  /**
   * 🔥 Resuelve nombre de credencial por authValue con soporte para aliases
   */
  resolveByAuthValue(service: string, authValue?: string): string {
    let normalizedService = service.toLowerCase().replace(/[^a-z0-9]/g, '');
    
    // 🔥 Aplicar alias si existe
    if (SERVICE_ALIASES[normalizedService]) {
      normalizedService = SERVICE_ALIASES[normalizedService];
    }
    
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
      if (authLower === 'cloud' && cred.authValue === 'cloud') return cred.name;
      if (authLower === 'server' && cred.authValue === 'server') return cred.name;
      if (authLower === 'serverpat' && cred.authValue === 'serverPat') return cred.name;
      // Microsoft specific
      if (authLower === 'sharedkey' && cred.authValue === 'sharedKey') return cred.name;
      if (authLower === 'sqlauth' && cred.authValue === 'sqlAuth') return cred.name;
    }
    
    return credentials[0]?.name || '';
  }

  getServices(): string[] {
    return Array.from(this.serviceIndex.keys());
  }

  /**
   * 🔥 Obtiene campos de una credencial, incluyendo campos heredados
   * Filtra campos con displayOptions (son condicionales)
   */
  getFieldsForCredential(credentialName: string): CredentialField[] {
    const credential = this.get(credentialName);
    if (!credential) return [];

    const allProperties = this.collectPropertiesWithInheritance(credential);

    return allProperties
      .filter(prop => {
        if (prop.type === 'hidden') return false;
        if (prop.displayOptions?.show && Object.keys(prop.displayOptions.show).length > 0) {
          return false;
        }
        return true;
      })
      .map(prop => {
        const isPassword = 
          prop.typeOptions?.password === true ||
          prop.name.toLowerCase().includes('secret') ||
          prop.name.toLowerCase().includes('token') ||
          prop.name.toLowerCase().includes('password') ||
          prop.name.toLowerCase().includes('key');

        // 🔥 Lógica de tipo mejorada para soportar selects (options)
        let fieldType: CredentialField['type'] = isPassword ? 'password' : 'string';
        if (prop.type === 'options') fieldType = 'options';
        if (prop.type === 'boolean') fieldType = 'boolean';
        if (prop.type === 'number') fieldType = 'number';

        return {
          name: prop.name,
          displayName: prop.displayName || prop.name,
          type: fieldType,
          required: prop.required !== false && prop.default === undefined,
          placeholder: prop.placeholder,
          description: prop.description || prop.hint,
          helpUrl: credential.documentationUrl,
          default: prop.default,
          // 🔥 PASAR LOS DATOS A LA UI:
          typeOptions: prop.typeOptions,
          options: prop.options, // Esto permite que los selects funcionen en CredentialModal
        } as CredentialField;
      });
  }

  /**
   * 🔥 Recolecta propiedades incluyendo las heredadas
   */
  private collectPropertiesWithInheritance(credential: ICredentialType): any[] {
    const properties: any[] = [];
    const seenNames = new Set<string>();

    // 1. Primero añadir propiedades de credenciales padre (extends)
    if (credential.extends && credential.extends.length > 0) {
      for (const parentName of credential.extends) {
        const parent = this.get(parentName);
        if (parent) {
          // Recursivamente obtener propiedades del padre
          const parentProps = this.collectPropertiesWithInheritance(parent);
          for (const prop of parentProps) {
            if (!seenNames.has(prop.name)) {
              seenNames.add(prop.name);
              properties.push(prop);
            }
          }
        }
      }
    }

    // 2. Luego añadir propiedades propias (pueden sobrescribir las del padre)
    for (const prop of credential.properties) {
      if (!seenNames.has(prop.name)) {
        seenNames.add(prop.name);
        properties.push(prop);
      } else {
        // Sobrescribir la propiedad del padre
        const index = properties.findIndex(p => p.name === prop.name);
        if (index >= 0) {
          properties[index] = prop;
        }
      }
    }

    return properties;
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