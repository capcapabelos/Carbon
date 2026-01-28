// lib/nodes/credentials/types.ts
// Tipos e interfaces para el sistema de credenciales

import type { INodeProperties, Icon, ThemeIconColor, Themed } from '@/lib/ai/tools/n8n/types';

// ============================================================================
// CREDENTIAL TYPE INTERFACE
// ============================================================================

/**
 * Interfaz principal para definir un tipo de credencial
 */
export interface ICredentialType {
  /** Nombre interno único (ej: 'discordBotApi') */
  name: string;
  /** Nombre a mostrar en la UI */
  displayName: string;
  /** Icono del servicio */
  icon?: Icon;
  /** Color del icono */
  iconColor?: ThemeIconColor;
  /** URL del icono */
  iconUrl?: Themed<string>;
  /** URL de documentación */
  documentationUrl?: string;
  /** Credenciales que extiende */
  extends?: string[];
  /** Propiedades/campos de la credencial */
  properties: INodeProperties[];
  /** Valor para mapeo de autenticación (ej: 'botToken', 'oAuth2') */
  authValue?: string;
  /** Test de credencial */
  test?: {
    request: {
      url?: string;
      method?: string;
      headers?: Record<string, string>;
    };
  };
  /** Nodos que soportan esta credencial */
  supportedNodes?: string[];
}

// ============================================================================
// CREDENTIAL DATA (para el loader)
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

// ============================================================================
// INFERENCE FUNCTIONS
// ============================================================================

/**
 * Infiere el nombre del servicio desde el nombre de la credencial
 * @example 'discordBotApi' -> 'discord'
 * @example 'gmailOAuth2' -> 'gmail'
 * @example 'airtableTokenApi' -> 'airtable'
 */
export function inferServiceName(credentialName: string): string {
  if (!credentialName) return '';
  
  // Convertir a minúsculas y quitar sufijos comunes
  let name = credentialName.toLowerCase();
  
  // Lista de sufijos a eliminar (ordenados de más específicos a menos)
  const suffixes = [
    'oauth2api',
    'webhookapi',
    'botapi',
    'graphappapi',
    'graphapi',
    'leadadsoauth2api',
    'triggerapi',
    'tokenapi',
    'accesstokenapi',
    'api',
    'oauth2',
    'oauth',
    'webhook',
    'bot',
    'trigger',
    'password',
    'credentials',
  ];
  
  for (const suffix of suffixes) {
    if (name.endsWith(suffix)) {
      name = name.slice(0, -suffix.length);
      break;
    }
  }
  
  // Casos especiales
  const specialCases: Record<string, string> = {
    'facebookgraph': 'facebook',
    'facebookleadads': 'facebook',
    'googlecalendar': 'googlecalendar',
    'googlesheets': 'googlesheets',
    'googlesheetstrigger': 'googlesheets',
    'whatsapptrigger': 'whatsapp',
    'oracledb': 'oracle',
  };
  
  return specialCases[name] || name;
}

/**
 * Infiere el tipo de autenticación desde el nombre de la credencial
 * @example 'discordBotApi' -> 'botToken'
 * @example 'gmailOAuth2' -> 'oAuth2'
 */
export function inferAuthType(credentialName: string): string {
  const name = credentialName.toLowerCase();
  
  if (name.includes('bot')) return 'botToken';
  if (name.includes('webhook')) return 'webhook';
  if (name.includes('oauth2')) return 'oAuth2';
  if (name.includes('oauth')) return 'oAuth';
  if (name.includes('accesstoken')) return 'accessToken';
  if (name.includes('token')) return 'accessToken';
  if (name.includes('password')) return 'password';
  if (name.includes('api')) return 'apiKey';
  
  return 'default';
}

// ============================================================================
// CREDENTIAL FIELD TYPE (para UI)
// ============================================================================

export interface CredentialFieldUI {
  name: string;
  displayName: string;
  type: 'string' | 'password' | 'boolean' | 'options';
  required: boolean;
  placeholder?: string;
  description?: string;
  default?: unknown;
  options?: Array<{ name: string; value: string | number | boolean }>;
}

// ============================================================================
// RE-EXPORTS
// ============================================================================

export type { INodeProperties, Icon, ThemeIconColor, Themed };