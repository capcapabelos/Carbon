// app/api/credentials/route.ts
// API para gestionar credenciales de usuario (CRUD)
// 🔥 v6.0: +Airtable, Gmail, Shopify, Kafka, Oracle

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// ============================================================================
// GET: Obtener credenciales del usuario
// ============================================================================

export async function GET(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID required' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const serviceType = searchParams.get('serviceType');
    const credentialType = searchParams.get('credentialType');

    let query = supabase
      .from('user_credentials')
      .select('id, service_type, credential_type, created_at, updated_at')
      .eq('user_id', userId);

    if (serviceType) {
      query = query.eq('service_type', serviceType);
    }

    if (credentialType) {
      query = query.eq('credential_type', credentialType);
    }

    const { data, error } = await query;

    if (error) {
      throw error;
    }

    return NextResponse.json({
      success: true,
      data: data.map(cred => ({
        ...cred,
        hasCredentials: true,
      })),
    });

  } catch (error: any) {
    console.error('[Credentials GET] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}

// ============================================================================
// POST: Guardar/Actualizar credenciales
// ============================================================================

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID required' },
        { status: 401 }
      );
    }

    const body = await req.json();
    const { serviceType, credentialType, credentials } = body;

    if (!serviceType || !credentialType || !credentials) {
      return NextResponse.json(
        { success: false, error: 'serviceType, credentialType and credentials are required' },
        { status: 400 }
      );
    }

    const validationResult = validateCredentials(serviceType, credentialType, credentials);
    if (!validationResult.valid) {
      return NextResponse.json(
        { success: false, error: validationResult.error },
        { status: 400 }
      );
    }

    const { data, error } = await supabase
      .from('user_credentials')
      .upsert({
        user_id: userId,
        service_type: serviceType,
        credential_type: credentialType,
        encrypted_data: credentials,
        updated_at: new Date().toISOString(),
      }, {
        onConflict: 'user_id,service_type,credential_type',
      })
      .select('id, service_type, credential_type, created_at, updated_at')
      .single();

    if (error) {
      throw error;
    }

    return NextResponse.json({
      success: true,
      data: {
        ...data,
        hasCredentials: true,
      },
      message: 'Credentials saved successfully',
    });

  } catch (error: any) {
    console.error('[Credentials POST] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}

// ============================================================================
// DELETE: Eliminar credenciales
// ============================================================================

export async function DELETE(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID required' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const serviceType = searchParams.get('serviceType');
    const credentialType = searchParams.get('credentialType');

    if (!serviceType || !credentialType) {
      return NextResponse.json(
        { success: false, error: 'serviceType and credentialType are required' },
        { status: 400 }
      );
    }

    const { error } = await supabase
      .from('user_credentials')
      .delete()
      .eq('user_id', userId)
      .eq('service_type', serviceType)
      .eq('credential_type', credentialType);

    if (error) {
      throw error;
    }

    return NextResponse.json({
      success: true,
      message: 'Credentials deleted successfully',
    });

  } catch (error: any) {
    console.error('[Credentials DELETE] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}

// ============================================================================
// HELPER: Validar credenciales según servicio
// ============================================================================

interface ValidationRule {
  field: string;
  required?: boolean;
  minLength?: number;
  pattern?: RegExp;
  patternError?: string;
  startsWith?: string;
  startsWithError?: string;
  contains?: string;
  containsError?: string;
}

interface ServiceValidation {
  [credentialType: string]: ValidationRule[];
}

const VALIDATION_RULES: Record<string, ServiceValidation> = {
  // ============================================================================
  // DISCORD
  // ============================================================================
  discord: {
    bot_token: [
      { field: 'botToken', required: true, minLength: 50 },
    ],
    webhook: [
      { 
        field: 'webhookUri', 
        required: true,
        contains: 'discord.com/api/webhooks',
        containsError: 'Invalid Discord Webhook URL',
      },
    ],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // SLACK
  // ============================================================================
  slack: {
    bot_token: [
      { 
        field: 'botToken', 
        required: true,
        startsWith: 'xoxb-',
        startsWithError: 'Slack Bot Token must start with xoxb-',
      },
    ],
  },
  
  // ============================================================================
  // STRIPE
  // ============================================================================
  stripe: {
    api_key: [
      { 
        field: 'secretKey', 
        required: true,
        startsWith: 'sk_',
        startsWithError: 'Stripe Secret Key must start with sk_',
      },
    ],
  },
  
  // ============================================================================
  // GIT
  // ============================================================================
  git: {
    git_password: [
      { field: 'username', required: true },
      { field: 'password', required: true },
    ],
  },
  
  // ============================================================================
  // GITHUB
  // ============================================================================
  github: {
    access_token: [
      { field: 'accessToken', required: true },
    ],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // GITLAB
  // ============================================================================
  gitlab: {
    access_token: [
      { field: 'accessToken', required: true },
    ],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // GOOGLE CALENDAR
  // ============================================================================
  googlecalendar: {
    oauth2: [
      { 
        field: 'clientId', 
        required: true,
        contains: '.apps.googleusercontent.com',
        containsError: 'Invalid Google Client ID format',
      },
      { field: 'clientSecret', required: true, minLength: 10 },
    ],
  },
  
  // ============================================================================
  // DROPBOX
  // ============================================================================
  dropbox: {
    access_token: [
      { field: 'accessToken', required: true, minLength: 50 },
    ],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // FACEBOOK
  // ============================================================================
  facebook: {
    access_token: [
      { field: 'accessToken', required: true, minLength: 20 },
    ],
    app_token: [
      { field: 'accessToken', required: true },
    ],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // GOOGLE SHEETS
  // ============================================================================
  googlesheets: {
    oauth2: [
      { 
        field: 'clientId', 
        required: true,
        contains: '.apps.googleusercontent.com',
        containsError: 'Invalid Google Client ID format',
      },
      { field: 'clientSecret', required: true, minLength: 10 },
    ],
    trigger_oauth2: [
      { 
        field: 'clientId', 
        required: true,
        contains: '.apps.googleusercontent.com',
        containsError: 'Invalid Google Client ID format',
      },
      { field: 'clientSecret', required: true, minLength: 10 },
    ],
  },
  
  // ============================================================================
  // TELEGRAM
  // ============================================================================
  telegram: {
    accessToken: [
      { field: 'accessToken', required: true, minLength: 40 },
    ],
    telegramApi: [
      { field: 'accessToken', required: true, minLength: 40 },
    ],
  },
  
  // ============================================================================
  // WHATSAPP
  // ============================================================================
  whatsapp: {
    accessToken: [
      { field: 'accessToken', required: true, minLength: 20 },
      { field: 'businessAccountId', required: true },
    ],
    whatsAppApi: [
      { field: 'accessToken', required: true, minLength: 20 },
      { field: 'businessAccountId', required: true },
    ],
    oAuth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    whatsAppTriggerApi: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // SUPABASE
  // ============================================================================
  supabase: {
    serviceRole: [
      { 
        field: 'host', 
        required: true,
        contains: 'supabase',
        containsError: 'Invalid Supabase host URL',
      },
      { field: 'serviceRole', required: true, minLength: 100 },
    ],
    supabaseApi: [
      { 
        field: 'host', 
        required: true,
        contains: 'supabase',
        containsError: 'Invalid Supabase host URL',
      },
      { field: 'serviceRole', required: true, minLength: 100 },
    ],
  },
  
  // ============================================================================
  // YOUTUBE
  // ============================================================================
  youtube: {
    oauth2: [
      { 
        field: 'clientId', 
        required: true,
        contains: '.apps.googleusercontent.com',
        containsError: 'Invalid Google Client ID format',
      },
      { field: 'clientSecret', required: true, minLength: 10 },
    ],
    youTubeOAuth2Api: [
      { 
        field: 'clientId', 
        required: true,
        contains: '.apps.googleusercontent.com',
        containsError: 'Invalid Google Client ID format',
      },
      { field: 'clientSecret', required: true, minLength: 10 },
    ],
  },
  
  // ============================================================================
  // NOTION
  // ============================================================================
  notion: {
    apiKey: [
      { 
        field: 'apiKey', 
        required: true, 
        minLength: 40,
        startsWith: 'secret_',
        startsWithError: 'Notion Internal Integration Secret must start with secret_',
      },
    ],
    notionApi: [
      { 
        field: 'apiKey', 
        required: true, 
        minLength: 40,
        startsWith: 'secret_',
        startsWithError: 'Notion Internal Integration Secret must start with secret_',
      },
    ],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    notionOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // 🔥 AIRTABLE
  // ============================================================================
  airtable: {
    access_token: [
      { field: 'accessToken', required: true, minLength: 10 },
    ],
    airtableTokenApi: [
      { field: 'accessToken', required: true, minLength: 10 },
    ],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    airtableOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    api_key: [
      { field: 'apiKey', required: true },
    ],
    airtableApi: [
      { field: 'apiKey', required: true },
    ],
  },
  
  // ============================================================================
  // 🔥 GMAIL
  // ============================================================================
  gmail: {
    oauth2: [
      { 
        field: 'clientId', 
        required: true,
        contains: '.apps.googleusercontent.com',
        containsError: 'Invalid Google Client ID format',
      },
      { field: 'clientSecret', required: true, minLength: 10 },
    ],
    gmailOAuth2: [
      { 
        field: 'clientId', 
        required: true,
        contains: '.apps.googleusercontent.com',
        containsError: 'Invalid Google Client ID format',
      },
      { field: 'clientSecret', required: true, minLength: 10 },
    ],
    oAuth2: [
      { 
        field: 'clientId', 
        required: true,
        contains: '.apps.googleusercontent.com',
        containsError: 'Invalid Google Client ID format',
      },
      { field: 'clientSecret', required: true, minLength: 10 },
    ],
  },
  
  // ============================================================================
  // 🔥 SHOPIFY
  // ============================================================================
  shopify: {
    accessToken: [
      { field: 'shopSubdomain', required: true },
      { field: 'accessToken', required: true },
    ],
    shopifyAccessTokenApi: [
      { field: 'shopSubdomain', required: true },
      { field: 'accessToken', required: true },
    ],
    apiKey: [
      { field: 'shopSubdomain', required: true },
      { field: 'apiKey', required: true },
      { field: 'password', required: true },
    ],
    shopifyApi: [
      { field: 'shopSubdomain', required: true },
      { field: 'apiKey', required: true },
      { field: 'password', required: true },
    ],
    oauth2: [
      { field: 'shopSubdomain', required: true },
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    shopifyOAuth2Api: [
      { field: 'shopSubdomain', required: true },
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    oAuth2: [
      { field: 'shopSubdomain', required: true },
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // 🔥 KAFKA
  // ============================================================================
  kafka: {
    kafka: [
      { 
        field: 'brokers', 
        required: true,
        contains: ':',
        containsError: 'Brokers must include port (e.g., kafka:9092)',
      },
    ],
    kafkaAuth: [
      { 
        field: 'brokers', 
        required: true,
        contains: ':',
        containsError: 'Brokers must include port (e.g., kafka:9092)',
      },
      { field: 'username', required: true },
      { field: 'password', required: true },
    ],
  },
  
  // ============================================================================
  // 🔥 ORACLE
  // ============================================================================
  oracle: {
    oracleDBApi: [
      { field: 'user', required: true },
      { field: 'password', required: true },
      { field: 'connectionString', required: true },
    ],
    oracledb: [
      { field: 'user', required: true },
      { field: 'password', required: true },
      { field: 'connectionString', required: true },
    ],
  },
};

function validateCredentials(
  serviceType: string, 
  credentialType: string, 
  credentials: Record<string, any>
): { valid: boolean; error?: string } {
  
  const normalizedService = serviceType.toLowerCase().replace(/[^a-z]/g, '');
  const serviceRules = VALIDATION_RULES[normalizedService];
  
  if (!serviceRules) {
    if (Object.keys(credentials).length === 0) {
      return { valid: false, error: 'Credentials cannot be empty' };
    }
    return { valid: true };
  }
  
  const rules = serviceRules[credentialType];
  
  if (!rules) {
    if (Object.keys(credentials).length === 0) {
      return { valid: false, error: 'Credentials cannot be empty' };
    }
    return { valid: true };
  }
  
  for (const rule of rules) {
    const value = credentials[rule.field];
    
    if (rule.required && (!value || (typeof value === 'string' && value.trim() === ''))) {
      return { valid: false, error: `${rule.field} is required` };
    }
    
    if (value && typeof value === 'string') {
      if (rule.minLength && value.length < rule.minLength) {
        return { valid: false, error: `${rule.field} is too short (min ${rule.minLength} chars)` };
      }
      
      if (rule.pattern && !rule.pattern.test(value)) {
        return { valid: false, error: rule.patternError || `Invalid ${rule.field} format` };
      }
      
      if (rule.startsWith && !value.startsWith(rule.startsWith)) {
        return { valid: false, error: rule.startsWithError || `${rule.field} must start with ${rule.startsWith}` };
      }
      
      if (rule.contains && !value.includes(rule.contains)) {
        return { valid: false, error: rule.containsError || `Invalid ${rule.field}` };
      }
    }
  }
  
  return { valid: true };
}