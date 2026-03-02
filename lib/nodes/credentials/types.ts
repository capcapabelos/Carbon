// lib/nodes/credentials/types.ts
// Tipos e interfaces para el sistema de credenciales
// 🔥 v16.0: +S3, +HTTP Request, fix IAuthenticateGeneric.auth.type

import type { INodeProperties, Icon, ThemeIconColor, Themed } from '@/lib/canvas/types/index';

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
            /** Auth type: 'digest', 'basic', 'bearer', etc. */
            type?: string;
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
    baseURL?: string;
    headers?: Record<string, string>;
    qs?: Record<string, string>;
    body?: any;
    skipSslCertificateValidation?: boolean | string;
    /** Permitir que se anide a sí mismo para compatibilidad con archivos antiguos */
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
    
    /** 
     * FIX FINAL: Se define como 'any' o estructura flexible 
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
    'http': 'http',
    'jwt': 'webhook',
    // 🆕 v15.0: Nuevos servicios
    'hubspot': 'hubspot',
    'salesforce': 'salesforce',
    'quickbooks': 'quickbooks',
    'box': 'box',
    'cloudflare': 'cloudflare',
    'figma': 'figma',
    // 🔥 v16.0: S3
    's3': 's3',
};

const CREDENTIAL_SUFFIXES = [
    'cosmosdbsharedkeyapi', 'monitoroauth2api', 'securityoauth2api',
    'softwarecloudapi', 'softwareserverpatapi', 'softwareserverapi',
    'oauth2api', 'webhookapi', 'botapi', 'graphappapi', 'graphapi',
    'leadadsoauth2api', 'triggerapi', 'triggeroauth2api', 'tokenapi',
    'accesstokenapi', 'credentials', 'oauth2', 'oauth', 'webhook',
    'trigger', 'api', 'bot', 'pat', 'password',
    // 🆕 v15.0: Sufijos adicionales
    'apptoken', 'jwtapi', 'developerapi',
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
    // 🆕 v15.0: Nuevos auth types
    if (name.includes('salesforcejwt')) return 'jwt';
    if (name.includes('hubspotapptoken')) return 'appToken';
    if (name.includes('hubspotdeveloper')) return 'apiKey';
    if (name.includes('cloudflareapikey')) return 'apiKey';
    if (name.includes('developertoken')) return 'developerToken';
    // 🔥 v16.0: HTTP Request auth types
    if (name === 'httpbearerauth') return 'bearer';
    if (name === 'httpbasicauth') return 'basic';
    if (name === 'httpheaderauth') return 'header';
    if (name === 'httpqueryauth') return 'query';
    if (name === 'httpdigestauth') return 'digest';
    // 🔥 v16.0: S3
    if (name === 's3') return 's3';
    // 🔥 v16.0: AWS
    if (name === 'aws') return 'iam';
    if (name === 'awsassumerole') return 'assumeRole';
    // Genéricos
    if (name.includes('bot')) return 'botToken';
    if (name.includes('webhook')) return 'webhook';
    if (name.includes('oauth2')) return 'oAuth2';
    if (name.includes('oauth')) return 'oAuth';
    if (name.includes('accesstoken')) return 'accessToken';
    if (name.includes('apptoken')) return 'appToken';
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
    usableAsTool?: boolean | UsableAsToolDescription | any; 
}

export interface INodeTypeDescription extends INodeTypeBaseDescription {
    version: number | number[];
    defaults: {
        name?: string;
        color?: string;
    };
    inputs: any;
    outputs: any;
    properties: INodeProperties[];
    credentials?: any[];
    requestDefaults?: {
        baseURL?: string;
        url?: string;
        headers?: Record<string, string>;
        method?: IHttpRequestMethods;
        body?: unknown;
        qs?: Record<string, string>;
        returnFullResponse?: boolean;
    };
}

// ============================================================================
// RE-EXPORTS
// ============================================================================

export type { INodeProperties, Icon, ThemeIconColor, Themed };