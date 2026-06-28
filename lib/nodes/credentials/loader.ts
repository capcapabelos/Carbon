// lib/nodes/credentials/loader.ts
// Carga dinámica de credenciales
// 🔥 v16.0: +S3 credentials, +HTTP Request credentials, AWS aliases completos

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
  type: 'string' | 'password' | 'options' | 'number' | 'boolean' | 'notice' | 'stringList';
  required: boolean;
  /** Raw author intent (prop.required === true), undowngraded — drives the inline "(required)" error. */
  requiredStrict?: boolean;
  /** Field widget override: radio-card grid for options, switch for booleans. */
  widget?: 'radioCards' | 'toggle';
  /** Force the "Encrypted" badge on a non-password field. */
  encrypted?: boolean;
  placeholder?: string;
  description?: string;
  helpUrl?: string;
  default?: any;
  typeOptions?: {
    password?: boolean;
    [key: string]: any;
  };
  options?: Array<{ name: string; value: string; disabled?: boolean }>;
  // Campos para lógica condicional
  displayOptions?: {
    show?: Record<string, any[]>;
    hide?: Record<string, any[]>;
  };
  /** Optional card/section this field renders under in the connection form. */
  section?: string;
  /** Optional grey pill shown next to the label (e.g. a canonical secret name). */
  tag?: string;
  /** JDBC property requirement level — drives the requirement badge in the JDBC form. */
  jdbcPropertyRequirement?: 'Required' | 'Recommended' | 'Optional';
  /** Present on the marker field → switches the form to the JDBC-properties layout. */
  jdbcDriverDescriptor?: {
    driverVersion: string;
    urlPrefix: string;
    driverClass: string;
    helperText: string;
    propertiesDocUrl?: string;
  };
}

// ============================================================================
// SERVICE NAME ALIASES
// ============================================================================

const SERVICE_ALIASES: Record<string, string> = {
  'microsoftteams': 'microsoftteams',
  'teams': 'microsoftteams',
  'microsofttodo': 'microsofttodo',
  'todo': 'microsofttodo',
  'microsoftsharepoint': 'microsoftsharepoint',
  'sharepoint': 'microsoftsharepoint',
  'microsoftsql': 'microsoftsql',
  'mssql': 'microsoftsql',
  'googlesheets': 'googlesheets',
  'sheets': 'googlesheets',
  'googlebigquery': 'googlebigquery',
  'bigquery': 'googlebigquery',
  'googlecalendar': 'googlecalendar',
  'calendar': 'googlecalendar',
  // AWS — todos los nodos AWS usan las credenciales 'aws' / 'awsAssumeRole'
  'awsdynamodb': 'aws',
  'dynamodb': 'aws',
  'awslambda': 'aws',
  'awssns': 'aws',
  'awscertificatemanager': 'aws',
  'awscognito': 'aws',
  'awscomprehend': 'aws',
  'awselb': 'aws',
  'awsiam': 'aws',
  'awsrekognition': 'aws',
  'awsses': 'aws',
  'awssqs': 'aws',
  'awss3': 'aws',
  'lambda': 'aws',
  'sns': 'aws',
  'cognito': 'aws',
  'comprehend': 'aws',
  'elb': 'aws',
  'rekognition': 'aws',
  'ses': 'aws',
  'sqs': 'aws',
  // S3 — tiene sus propias credenciales además de las de AWS
  's3': 's3',
  // MySQL
  'mysql': 'mysql',
  // HTTP Request
  'httprequest': 'http',
  'http': 'http',
  // 🆕 v15.0: Nuevos servicios
  'hubspot': 'hubspot',
  'hs': 'hubspot',
  'salesforce': 'salesforce',
  'sfdc': 'salesforce',
  'sf': 'salesforce',
  'quickbooks': 'quickbooks',
  'quickbooksonline': 'quickbooks',
  'qbo': 'quickbooks',
  'qb': 'quickbooks',
  'intuit': 'quickbooks',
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

    // Overwrite if the name already exists. Re-registration happens on dev HMR
    // after editing a credential file — skipping it (the old behavior) left the
    // stale definition cached, so edits (e.g. enabling an auth option) never
    // took effect without a full restart. The indexing below is idempotent.
    this.credentials.set(name, {
      type: credential,
      sourcePath,
    });

    this.credentialsLowercase.set(name.toLowerCase(), name);

    this.known[name] = {
      className: credential.constructor?.name || name,
      sourcePath,
      extends: credential.extends,
    };

    const service = inferServiceName(name);
    if (!this.serviceIndex.has(service)) {
      this.serviceIndex.set(service, []);
    }
    
    if (!this.serviceIndex.get(service)!.includes(name)) {
      this.serviceIndex.get(service)!.push(name);
    }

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
    const exact = this.credentials.get(name);
    if (exact) return exact.type;
    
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

  getByService(service: string): ICredentialType[] {
    let normalizedService = service.toLowerCase().replace(/[^a-z0-9]/g, '');
    
    if (SERVICE_ALIASES[normalizedService]) {
      normalizedService = SERVICE_ALIASES[normalizedService];
    }
    
    const credentialNames = this.serviceIndex.get(normalizedService);
    
    if (credentialNames && credentialNames.length > 0) {
      const uniqueNames = [...new Set(credentialNames)];
      return uniqueNames
        .map(name => this.get(name))
        .filter((c): c is ICredentialType => c !== undefined);
    }
    
    const suffixes = [
      'oauth2api', 'webhookapi', 'botapi', 'graphapi', 'graphappapi',
      'leadadsoauth2api', 'triggerapi', 'api', 'oauth2', 'webhook', 
      'bot', 'trigger', 'password', 'credentials',
      // 🆕 v15.0
      'apptoken', 'jwtapi', 'developerapi',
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
    
    for (const [indexedService, names] of this.serviceIndex) {
      if (normalizedService.startsWith(indexedService) || indexedService.startsWith(normalizedService)) {
        const uniqueNames = [...new Set(names)];
        return uniqueNames
          .map(name => this.get(name))
          .filter((c): c is ICredentialType => c !== undefined);
      }
    }
    
    return this.getAll().filter(cred => 
      inferServiceName(cred.name) === normalizedService
    );
  }

  resolveByAuthValue(service: string, authValue?: string): string {
    let normalizedService = service.toLowerCase().replace(/[^a-z0-9]/g, '');
    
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
      if (authLower === 'iam' && cred.authValue === 'iam') return cred.name;
      if (authLower === 'assumerole' && cred.authValue === 'assumeRole') return cred.name;
      // 🆕 v15.0
      if (authLower === 'jwt' && cred.authValue === 'jwt') return cred.name;
      if (authLower === 'apptoken' && cred.authValue === 'appToken') return cred.name;
      if (authLower === 'developertoken' && cred.authValue === 'developerToken') return cred.name;
      // 🔥 v16.0
      if (authLower === 's3' && cred.authValue === 's3') return cred.name;
      if (authLower === 'bearer' && cred.authValue === 'bearer') return cred.name;
      if (authLower === 'basic' && cred.authValue === 'basic') return cred.name;
      if (authLower === 'header' && cred.authValue === 'header') return cred.name;
      if (authLower === 'query' && cred.authValue === 'query') return cred.name;
      if (authLower === 'digest' && cred.authValue === 'digest') return cred.name;
    }
    
    return credentials[0]?.name || '';
  }

  getServices(): string[] {
    return Array.from(this.serviceIndex.keys());
  }

  /**
   * Obtiene campos de una credencial incluyendo información de displayOptions
   * Ya NO filtra campos condicionales - la UI se encarga de mostrar/ocultar
   */
  getFieldsForCredential(credentialName: string): CredentialField[] {
    const credential = this.get(credentialName);
    if (!credential) return [];

    const allProperties = this.collectPropertiesWithInheritance(credential);

    return allProperties
      .filter(prop => prop.type !== 'hidden')
      .map(prop => {
        const isPassword = 
          prop.typeOptions?.password === true ||
          prop.name.toLowerCase().includes('secret') ||
          prop.name.toLowerCase().includes('token') ||
          prop.name.toLowerCase().includes('password') ||
          prop.name.toLowerCase().includes('key') ||
          prop.name.toLowerCase().includes('certificate') ||
          prop.name.toLowerCase().includes('privatekey');

        let fieldType: CredentialField['type'] = isPassword ? 'password' : 'string';
        if (prop.type === 'options') fieldType = 'options';
        if (prop.type === 'boolean') fieldType = 'boolean';
        if (prop.type === 'number') fieldType = 'number';
        if (prop.type === 'notice') fieldType = 'notice';
        if (prop.type === 'stringList') fieldType = 'stringList';

        return {
          name: prop.name,
          displayName: prop.displayName || prop.name,
          type: fieldType,
          required: prop.required !== false && prop.default === undefined && !prop.displayOptions,
          placeholder: prop.placeholder,
          description: prop.description || prop.hint,
          helpUrl: credential.documentationUrl,
          default: prop.default,
          typeOptions: prop.typeOptions,
          options: prop.options,
          displayOptions: prop.displayOptions,
          section: (prop as any).section,
          tag: (prop as any).tag,
          requiredStrict: prop.required === true,
          widget: (prop as any).widget,
          encrypted: (prop as any).encrypted,
          jdbcPropertyRequirement: (prop as any).jdbcPropertyRequirement,
          jdbcDriverDescriptor: (prop as any).jdbcDriverDescriptor,
        } as CredentialField;
      });
  }

  private collectPropertiesWithInheritance(credential: ICredentialType): any[] {
    const properties: any[] = [];
    const seenNames = new Set<string>();

    if (credential.extends && credential.extends.length > 0) {
      for (const parentName of credential.extends) {
        const parent = this.get(parentName);
        if (parent) {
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

    for (const prop of credential.properties) {
      if (!seenNames.has(prop.name)) {
        seenNames.add(prop.name);
        properties.push(prop);
      } else {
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
    // First: use the actual authValue from the credential class (source of truth)
    const cred = this.get(credentialName);
    if (cred?.authValue) return cred.authValue;
    // Fallback: infer from name (legacy, less reliable)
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
