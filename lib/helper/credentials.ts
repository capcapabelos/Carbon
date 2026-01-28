// lib/helper/credentials.ts
// Helper centralizado para obtener credenciales del usuario desde la DB
// Usado por los API handlers del orquestador
// 🔥 v6.0: +Airtable, Gmail, Shopify, Kafka, Oracle

import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// ============================================================================
// TYPES
// ============================================================================

export interface UserCredentials {
  // Common OAuth2
  accessToken?: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
  
  // Discord specific
  botToken?: string;
  webhookUri?: string;
  
  // Facebook specific
  appSecret?: string;
  
  // Git specific
  username?: string;
  password?: string;
  
  // Dropbox specific
  accessType?: string;
  
  // Notion specific
  apiKey?: string;
  
  // Shopify specific
  shopSubdomain?: string;
  appSecretKey?: string;
  
  // Kafka specific
  brokers?: string;
  ssl?: boolean;
  authentication?: boolean;
  saslMechanism?: string;
  
  // Oracle specific
  user?: string;
  connectionString?: string;
  privilege?: number;
  
  // Catch-all for any other fields
  [key: string]: any;
}

// ============================================================================
// CORE FUNCTIONS
// ============================================================================

/**
 * Obtiene las credenciales del usuario para un servicio específico desde la DB
 * 
 * @param userId - ID del usuario
 * @param serviceType - Tipo de servicio (discord, dropbox, facebook, googlesheets, etc.)
 * @param credentialType - Tipo de credencial (bot_token, oauth2, access_token, etc.) - opcional
 * @returns Credenciales del usuario o null si no existen
 * 
 * @example
 * const creds = await getUserCredentials(userId, 'dropbox', 'access_token');
 * const creds = await getUserCredentials(userId, 'discord', 'bot_token');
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
      .eq('user_id', userId)
      .eq('service_type', serviceType.toLowerCase());

    if (credentialType) {
      query = query.eq('credential_type', credentialType);
    }

    const { data, error } = await query.single();

    if (error || !data) {
      console.warn(`[Credentials] No credentials found for ${serviceType}/${credentialType || 'any'}:`, error?.message);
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
 * Valida que las credenciales tengan los campos requeridos
 * 
 * @param credentials - Credenciales a validar
 * @param requiredFields - Campos que deben existir
 * @returns Objeto con valid (boolean) y missing (array de campos faltantes)
 * 
 * @example
 * const validation = validateCredentials(creds, ['accessToken']);
 * if (!validation.valid) {
 *   return error with validation.missing
 * }
 */
export function validateCredentials(
  credentials: UserCredentials | null,
  requiredFields: string[]
): { valid: boolean; missing: string[] } {
  if (!credentials) {
    return { valid: false, missing: requiredFields };
  }

  const missing = requiredFields.filter(field => {
    const value = credentials[field];
    return value === undefined || value === null || value === '';
  });
  
  return { valid: missing.length === 0, missing };
}

// ============================================================================
// CONVENIENCE FUNCTIONS (Por servicio)
// ============================================================================

// Discord
export async function getDiscordCredentials(
  userId: string, 
  type: 'bot_token' | 'oauth2' | 'webhook' = 'bot_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'discord', type);
}

// Dropbox
export async function getDropboxCredentials(
  userId: string, 
  type: 'access_token' | 'oauth2' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'dropbox', type);
}

// Facebook
export async function getFacebookCredentials(
  userId: string, 
  type: 'access_token' | 'app_token' | 'oauth2' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'facebook', type);
}

// Google Sheets
export async function getGoogleSheetsCredentials(
  userId: string, 
  type: 'oauth2' | 'trigger_oauth2' = 'oauth2'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'googlesheets', type);
}

// Google Calendar
export async function getGoogleCalendarCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'googlecalendar', 'oauth2');
}

// GitHub
export async function getGitHubCredentials(
  userId: string, 
  type: 'access_token' | 'oauth2' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'github', type);
}

// GitLab
export async function getGitLabCredentials(
  userId: string, 
  type: 'access_token' | 'oauth2' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'gitlab', type);
}

// Git
export async function getGitCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'git', 'git_password');
}

// Telegram
export async function getTelegramCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'telegram', 'accessToken');
}

// WhatsApp
export async function getWhatsAppCredentials(
  userId: string,
  type: 'accessToken' | 'oAuth2' = 'accessToken'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'whatsapp', type);
}

// Supabase
export async function getSupabaseCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'supabase', 'serviceRole');
}

// YouTube
export async function getYouTubeCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'youtube', 'oauth2');
}

// Notion
export async function getNotionCredentials(
  userId: string,
  type: 'apiKey' | 'oauth2' = 'apiKey'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'notion', type);
}

// ============================================================================
// 🔥 AIRTABLE
// ============================================================================

/**
 * Obtiene credenciales de Airtable
 * @param type - 'access_token' para Personal Access Token (recomendado), 
 *               'oauth2' para OAuth2,
 *               'api_key' para API Key (deprecado)
 */
export async function getAirtableCredentials(
  userId: string,
  type: 'access_token' | 'oauth2' | 'api_key' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'airtable', type);
}

// ============================================================================
// 🔥 GMAIL
// ============================================================================

/**
 * Obtiene credenciales de Gmail (OAuth2)
 */
export async function getGmailCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'gmail', 'oauth2');
}

// ============================================================================
// 🔥 SHOPIFY
// ============================================================================

/**
 * Obtiene credenciales de Shopify
 * @param type - 'accessToken' para Access Token API,
 *               'apiKey' para API Key (legacy),
 *               'oauth2' para OAuth2
 */
export async function getShopifyCredentials(
  userId: string,
  type: 'accessToken' | 'apiKey' | 'oauth2' = 'accessToken'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'shopify', type);
}

// ============================================================================
// 🔥 KAFKA
// ============================================================================

/**
 * Obtiene credenciales de Kafka
 */
export async function getKafkaCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'kafka', 'kafka');
}

// ============================================================================
// 🔥 ORACLE
// ============================================================================

/**
 * Obtiene credenciales de Oracle Database
 */
export async function getOracleCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'oracle', 'oracleDBApi');
}