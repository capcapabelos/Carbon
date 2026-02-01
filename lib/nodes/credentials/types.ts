// lib/nodes/credentials/types.ts
// Tipos e interfaces para el sistema de credenciales
// 🔥 v12.0: +Microsoft (SharePoint, SQL, Teams, To Do)

import type { INodeProperties, Icon, ThemeIconColor, Themed } from '@/lib/ai/tools/n8n/types';

// ============================================================================
// AUTHENTICATION & TEST INTERFACES
// ============================================================================

/**
 * Interfaz para definir cómo se inyectan las credenciales en la petición
 */
export interface IAuthenticateGeneric {
    type: 'generic' | string;
    properties: {
        auth?: {
            username?: string;
            password?: string;
            sendImmediately?: boolean;
        };
        headers?: Record<string, any>;
        qs?: Record<string, any>;
        body?: Record<string, any>;
        url?: string;
    };
}

/**
 * Interfaz para las peticiones de prueba de credenciales
 */
export interface ICredentialTestRequest {
    method?: string;
    url?: string;
    baseURL?: string; // 🔥 FIX: Agregado para resolver errores TS2353 en Dropbox, FB, Google, etc.
    headers?: Record<string, string>;
    qs?: Record<string, string>;
    body?: any;
    skipSslCertificateValidation?: boolean | string;
    /** 🔥 Permitir que se anide a sí mismo para compatibilidad con archivos antiguos */
    request?: ICredentialTestRequest; 
}
// ============================================================================
// CREDENTIAL TYPE INTERFACE
// ============================================================================

/**
 * Interfaz principal para definir un tipo de credencial
 */
export interface ICredentialType {
    name: string;
    displayName: string;
    icon?: Icon | string;
    iconColor?: ThemeIconColor | string;
    iconUrl?: Themed<string>;
    documentationUrl?: string;
    extends?: string[];
    properties: INodeProperties[];
    authValue?: string;
    authenticate?: IAuthenticateGeneric | ((credentials: any, requestOptions: any) => Promise<any>);
    
    /** * 🔥 FIX FINAL: Se define como 'any' o estructura flexible 
     * para que WooCommerce, YouTube y otros no fallen por anidamiento.
     */
    test?: any; 
    
    supportedNodes?: string[];
}

// ============================================================================
// CREDENTIAL DATA & INFERENCE
// ============================================================================

export interface ICredentialTypeData {
    type: ICredentialType;
    sourcePath: string;
}

export interface KnownCredentials {
    [name: string]: {
        className: string;
        sourcePath: string;
        extends?: string[];
    };
}

const SERVICE_PREFIXES: Record<string, string> = {
    'microsoftazurecosmosdbsharedkey': 'azure',
    'microsoftazuremonitor': 'azure',
    'microsoftgraphsecurity': 'graphsecurity',
    'microsoftsharepoint': 'microsoftsharepoint',
    'microsoftdynamics': 'dynamics',
    'microsoftonedrive': 'onedrive',
    'microsoftoutlook': 'outlook',
    'microsoftteams': 'microsoftteams',
    'microsoftexcel': 'excel',
    'microsoftentra': 'entra',
    'microsofttodo': 'microsofttodo',
    'microsoftsql': 'microsoftsql',
    'microsoftoauth2': 'microsoft',
    'microsoft': 'microsoft',
    'azurestorage': 'azure',
    'azure': 'azure',
    'jirasoftware': 'jira',
    'jira': 'jira',
    'discord': 'discord',
    'googlebigquery': 'googlebigquery',
    'googlesheets': 'googlesheets',
    'googlesheetstrigger': 'googlesheets',
    'googlecalendar': 'googlecalendar',
    'gmail': 'gmail',
    'youtube': 'youtube',
    'facebookleadads': 'facebook',
    'facebookgraph': 'facebook',
    'facebook': 'facebook',
    'dropbox': 'dropbox',
    'slack': 'slack',
    'notion': 'notion',
    'airtable': 'airtable',
    'telegram': 'telegram',
    'whatsapptrigger': 'whatsapp',
    'whatsapp': 'whatsapp',
    'supabase': 'supabase',
    'shopify': 'shopify',
    'github': 'github',
    'gitlab': 'gitlab',
    'git': 'git',
    'postgresql': 'postgres',
    'postgres': 'postgres',
    'oracledb': 'oracle',
    'oracle': 'oracle',
    'redis': 'redis',
    'kafka': 'kafka',
    'woocommerce': 'woocommerce',
    'mailchimp': 'mailchimp',
    'linear': 'linear',
    'n8n': 'n8n',
    'npm': 'npm',
    'http': 'webhook',
    'jwt': 'webhook',
};

const CREDENTIAL_SUFFIXES = [
    'cosmosdbsharedkeyapi', 'monitoroauth2api', 'securityoauth2api',
    'softwarecloudapi', 'softwareserverpatapi', 'softwareserverapi',
    'oauth2api', 'webhookapi', 'botapi', 'graphappapi', 'graphapi',
    'leadadsoauth2api', 'triggerapi', 'triggeroauth2api', 'tokenapi',
    'accesstokenapi', 'credentials', 'oauth2', 'oauth', 'webhook',
    'trigger', 'api', 'bot', 'pat', 'password',
];

export function inferServiceName(credentialName: string): string {
    if (!credentialName) return '';
    let normalized = credentialName.toLowerCase().replace(/[^a-z0-9]/g, '');
    const sortedPrefixes = Object.keys(SERVICE_PREFIXES).sort((a, b) => b.length - a.length);
    for (const prefix of sortedPrefixes) {
        if (normalized.startsWith(prefix)) return SERVICE_PREFIXES[prefix];
    }
    const sortedSuffixes = [...CREDENTIAL_SUFFIXES].sort((a, b) => b.length - a.length);
    for (const suffix of sortedSuffixes) {
        if (normalized.endsWith(suffix)) {
            normalized = normalized.slice(0, -suffix.length);
            break;
        }
    }
    if (SERVICE_PREFIXES[normalized]) return SERVICE_PREFIXES[normalized];
    for (const [prefix, service] of Object.entries(SERVICE_PREFIXES)) {
        if (normalized.includes(prefix)) return service;
    }
    return normalized;
}

export function inferAuthType(credentialName: string): string {
    const name = credentialName.toLowerCase();
    if (name.includes('jirasoftwarecloudapi')) return 'cloud';
    if (name.includes('jirasoftwareserverpatapi')) return 'serverPat';
    if (name.includes('jirasoftwareserverapi')) return 'server';
    if (name.includes('cosmosdbsharedkey')) return 'sharedKey';
    if (name.includes('monitoroauth2')) return 'oAuth2';
    if (name.includes('microsoftsql')) return 'sqlAuth';
    if (name.includes('bot')) return 'botToken';
    if (name.includes('webhook')) return 'webhook';
    if (name.includes('oauth2')) return 'oAuth2';
    if (name.includes('oauth')) return 'oAuth';
    if (name.includes('accesstoken')) return 'accessToken';
    if (name.includes('token')) return 'accessToken';
    if (name.includes('password')) return 'password';
    if (name.includes('pat')) return 'pat';
    if (name.includes('sharedkey')) return 'sharedKey';
    if (name.includes('api')) return 'apiKey';
    return 'default';
}

// ============================================================================
// NODE TYPES & DESCRIPTIONS
// ============================================================================

export type NodeGroupType = 'input' | 'output' | 'organization' | 'schedule' | 'transform' | 'trigger';
export type WebhookType = 'default' | 'setup';
export type IHttpRequestMethods = 'DELETE' | 'GET' | 'HEAD' | 'PATCH' | 'POST' | 'PUT';
export type ExpressionString = `={{${string}}}`;

export interface UsableAsToolDescription {
    replacements?: Partial<Omit<INodeTypeBaseDescription, 'usableAsTool'>>;
}

export interface INodeTypeBaseDescription {
    displayName: string;
    name: string;
    icon?: Icon | string;
    iconColor?: ThemeIconColor | string;
    iconUrl?: Themed<string>;
    iconBasePath?: string;
    group: NodeGroupType[];
    description: string;
    documentationUrl?: string;
    defaultVersion?: number;
    hidden?: true;
    /** 🔥 FIX: Soporta boolean y UsableAsToolDescription para evitar error en Webhook.node.ts */
    usableAsTool?: boolean | UsableAsToolDescription | any; 
}

export interface INodeTypeDescription extends INodeTypeBaseDescription {
    version: number | number[];
    defaults: {
        name?: string;
        color?: string;
    };
    inputs: any;  // 🔥 FIX: Flexibilizado para LangChain y dinámicos (evita TS2322)
    outputs: any; // 🔥 FIX: Flexibilizado para LangChain y dinámicos (evita TS2322)
    properties: INodeProperties[];
    credentials?: any[];
    requestDefaults?: {
        baseURL?: string;
        url?: string;
        headers?: Record<string, string>;
        method?: IHttpRequestMethods;
        body?: unknown;
        qs?: Record<string, string>;
        returnFullResponse?: boolean; // 🔥 FIX: Agregado para N8n.node.ts
    };
}

// ============================================================================
// RE-EXPORTS
// ============================================================================

export type { INodeProperties, Icon, ThemeIconColor, Themed };