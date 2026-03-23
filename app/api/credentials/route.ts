// app/api/credentials/route.ts
// API para gestionar credenciales de usuario (CRUD)
// 🔥 v15.0: +Box, +Cloudflare, +HubSpot, +Salesforce, +QuickBooks, +Figma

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

    // If includeData=true, return the encrypted_data (for edit mode)
    const includeData = searchParams.get('includeData') === 'true';
    const selectFields = includeData
      ? 'id, service_type, credential_type, encrypted_data, created_at, updated_at'
      : 'id, service_type, credential_type, created_at, updated_at';

    let query = supabase
      .from('user_credentials')
      .select(selectFields)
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
      data: data.map((cred: any) => ({
        ...cred,
        // Only include credential values if explicitly requested
        ...(includeData && cred.encrypted_data ? { data: cred.encrypted_data } : {}),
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

    if (!serviceType) {
      return NextResponse.json(
        { success: false, error: 'serviceType is required' },
        { status: 400 }
      );
    }

    let query = supabase
      .from('user_credentials')
      .delete()
      .eq('user_id', userId)
      .eq('service_type', serviceType);

    // If credentialType is provided, filter by it; otherwise delete ALL for this service
    if (credentialType) {
      query = query.eq('credential_type', credentialType);
    }

    const { error } = await query;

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
  maxValue?: number;
  minValue?: number;
  pattern?: RegExp;
  patternError?: string;
  startsWith?: string;
  startsWithError?: string;
  contains?: string;
  containsError?: string;
  notContains?: string;
  notContainsError?: string;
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
    accessToken: [
      { field: 'accessToken', required: true, minLength: 20 },
    ],
    slackApi: [
      { field: 'accessToken', required: true, minLength: 20 },
    ],
    bot_token: [
      { 
        field: 'accessToken', 
        required: true,
        startsWith: 'xoxb-',
        startsWithError: 'Slack Bot Token must start with xoxb-',
      },
    ],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    slackOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // REDIS
  // ============================================================================
  redis: {
    redis: [
      { 
        field: 'host', 
        required: true,
        notContains: '://',
        notContainsError: 'Host should not include protocol (remove redis:// or rediss://)',
      },
      { field: 'port', required: false, minValue: 1, maxValue: 65535 },
      { field: 'database', required: false, minValue: 0, maxValue: 15 },
    ],
  },
  
  // ============================================================================
  // POSTGRES
  // ============================================================================
  postgres: {
    postgres: [
      { 
        field: 'host', 
        required: true,
        notContains: '://',
        notContainsError: 'Host should not include protocol (remove postgres:// or postgresql://)',
      },
      { field: 'port', required: false, minValue: 1, maxValue: 65535 },
      { field: 'database', required: true },
      { field: 'user', required: true },
    ],
  },
  
  // ============================================================================
  // 🆕 MYSQL
  // ============================================================================
  mysql: {
    mySql: [
      { 
        field: 'host', 
        required: true,
        notContains: '://',
        notContainsError: 'Host should not include protocol (remove mysql://)',
      },
      { field: 'port', required: false, minValue: 1, maxValue: 65535 },
      { field: 'database', required: true },
      { field: 'user', required: true },
    ],
    credentials: [
      { 
        field: 'host', 
        required: true,
        notContains: '://',
        notContainsError: 'Host should not include protocol (remove mysql://)',
      },
      { field: 'port', required: false, minValue: 1, maxValue: 65535 },
      { field: 'database', required: true },
      { field: 'user', required: true },
    ],
  },
  
  // ============================================================================
  // 🆕 AWS
  // ============================================================================
  aws: {
    aws: [
      { field: 'accessKeyId', required: true, minLength: 16 },
      { field: 'secretAccessKey', required: true, minLength: 20 },
      { field: 'region', required: true },
    ],
    iam: [
      { field: 'accessKeyId', required: true, minLength: 16 },
      { field: 'secretAccessKey', required: true, minLength: 20 },
      { field: 'region', required: true },
    ],
    awsAssumeRole: [
      { 
        field: 'roleArn', 
        required: true,
        startsWith: 'arn:aws:iam::',
        startsWithError: 'Role ARN must start with arn:aws:iam::',
      },
      { field: 'externalId', required: true },
      { field: 'roleSessionName', required: true },
      { field: 'region', required: true },
    ],
    assumeRole: [
      { 
        field: 'roleArn', 
        required: true,
        startsWith: 'arn:aws:iam::',
        startsWithError: 'Role ARN must start with arn:aws:iam::',
      },
      { field: 'externalId', required: true },
      { field: 'roleSessionName', required: true },
      { field: 'region', required: true },
    ],
  },
  
  // ============================================================================
  // JIRA
  // ============================================================================
  jira: {
    cloud: [
      { 
        field: 'email', 
        required: true,
        pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        patternError: 'Invalid email format',
      },
      { field: 'apiToken', required: true, minLength: 10 },
      { 
        field: 'domain', 
        required: true,
        contains: 'atlassian.net',
        containsError: 'Jira Cloud domain should contain atlassian.net',
      },
    ],
    jiraSoftwareCloudApi: [
      { 
        field: 'email', 
        required: true,
        pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        patternError: 'Invalid email format',
      },
      { field: 'apiToken', required: true, minLength: 10 },
      { 
        field: 'domain', 
        required: true,
        contains: 'atlassian.net',
        containsError: 'Jira Cloud domain should contain atlassian.net',
      },
    ],
    server: [
      { field: 'email', required: true },
      { field: 'password', required: true },
      { field: 'domain', required: true },
    ],
    jiraSoftwareServerApi: [
      { field: 'email', required: true },
      { field: 'password', required: true },
      { field: 'domain', required: true },
    ],
    serverPat: [
      { field: 'personalAccessToken', required: true, minLength: 10 },
      { field: 'domain', required: true },
    ],
    jiraSoftwareServerPatApi: [
      { field: 'personalAccessToken', required: true, minLength: 10 },
      { field: 'domain', required: true },
    ],
  },
  
  // ============================================================================
  // LINEAR
  // ============================================================================
  linear: {
    apiToken: [{ field: 'apiKey', required: true, minLength: 30 }],
    linearApi: [{ field: 'apiKey', required: true, minLength: 30 }],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    linearOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // MAILCHIMP
  // ============================================================================
  mailchimp: {
    apiKey: [
      { 
        field: 'apiKey', 
        required: true,
        contains: '-',
        containsError: 'Mailchimp API Key should contain a dash (e.g., xxx-us1)',
      },
    ],
    mailchimpApi: [
      { 
        field: 'apiKey', 
        required: true,
        contains: '-',
        containsError: 'Mailchimp API Key should contain a dash (e.g., xxx-us1)',
      },
    ],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    mailchimpOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // WOOCOMMERCE
  // ============================================================================
  woocommerce: {
    wooCommerceApi: [
      { 
        field: 'consumerKey', 
        required: true,
        startsWith: 'ck_',
        startsWithError: 'WooCommerce Consumer Key must start with ck_',
      },
      { 
        field: 'consumerSecret', 
        required: true,
        startsWith: 'cs_',
        startsWithError: 'WooCommerce Consumer Secret must start with cs_',
      },
      { 
        field: 'url', 
        required: true,
        contains: '://',
        containsError: 'WooCommerce URL must include protocol (https://)',
      },
    ],
  },
  
  // ============================================================================
  // GOOGLE BIGQUERY
  // ============================================================================
  googlebigquery: {
    oauth2: [
      { 
        field: 'clientId', 
        required: true,
        contains: '.apps.googleusercontent.com',
        containsError: 'Invalid Google Client ID format',
      },
      { field: 'clientSecret', required: true, minLength: 10 },
    ],
    googleBigQueryOAuth2Api: [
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
  // NPM
  // ============================================================================
  npm: {
    npmApi: [
      { field: 'accessToken', required: true, minLength: 10 },
      { 
        field: 'registryUrl', 
        required: false,
        contains: '://',
        containsError: 'Registry URL must include protocol (https://)',
      },
    ],
    api: [{ field: 'accessToken', required: true, minLength: 10 }],
  },
  
  // ============================================================================
  // N8N
  // ============================================================================
  n8n: {
    n8nApi: [
      { field: 'apiKey', required: true, minLength: 10 },
      { 
        field: 'baseUrl', 
        required: true,
        contains: '://',
        containsError: 'Base URL must include protocol (https://)',
      },
    ],
    apiKey: [
      { field: 'apiKey', required: true, minLength: 10 },
      { 
        field: 'baseUrl', 
        required: true,
        contains: '://',
        containsError: 'Base URL must include protocol (https://)',
      },
    ],
  },
  
  // ============================================================================
  // MICROSOFT BASE OAuth2
  // ============================================================================
  microsoft: {
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    oAuth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    microsoftOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // MICROSOFT AZURE
  // ============================================================================
  azure: {
    // CosmosDB Shared Key
    sharedKey: [
      { field: 'account', required: true },
      { field: 'key', required: true, minLength: 50 },
      { field: 'database', required: true },
    ],
    microsoftAzureCosmosDbSharedKeyApi: [
      { field: 'account', required: true },
      { field: 'key', required: true, minLength: 50 },
      { field: 'database', required: true },
    ],
    // Azure Monitor OAuth2
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    oAuth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    microsoftAzureMonitorOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // MICROSOFT DYNAMICS CRM
  // ============================================================================
  dynamics: {
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    oAuth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    microsoftDynamicsOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // MICROSOFT ENTRA ID (Azure AD)
  // ============================================================================
  entra: {
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    oAuth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    microsoftEntraOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // MICROSOFT EXCEL 365
  // ============================================================================
  excel: {
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    oAuth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    microsoftExcelOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // MICROSOFT GRAPH SECURITY
  // ============================================================================
  graphsecurity: {
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    oAuth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    microsoftGraphSecurityOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // MICROSOFT ONEDRIVE
  // ============================================================================
  onedrive: {
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    oAuth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    microsoftOneDriveOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // MICROSOFT OUTLOOK
  // ============================================================================
  outlook: {
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    oAuth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    microsoftOutlookOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // MICROSOFT SHAREPOINT
  // ============================================================================
  sharepoint: {
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
      { field: 'subdomain', required: true },
    ],
    oAuth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
      { field: 'subdomain', required: true },
    ],
    microsoftSharePointOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
      { field: 'subdomain', required: true },
    ],
  },
  
  // ============================================================================
  // MICROSOFT SQL
  // ============================================================================
  mssql: {
    microsoftSql: [
      { 
        field: 'server', 
        required: true,
        notContains: '://',
        notContainsError: 'Server should not include protocol',
      },
      { field: 'database', required: true },
      { field: 'user', required: true },
      { field: 'password', required: true },
      { field: 'port', required: false, minValue: 1, maxValue: 65535 },
    ],
    sqlAuth: [
      { 
        field: 'server', 
        required: true,
        notContains: '://',
        notContainsError: 'Server should not include protocol',
      },
      { field: 'database', required: true },
      { field: 'user', required: true },
      { field: 'password', required: true },
    ],
  },
  
  // ============================================================================
  // MICROSOFT TEAMS
  // ============================================================================
  teams: {
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    oAuth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    microsoftTeamsOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // MICROSOFT TO DO
  // ============================================================================
  todo: {
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    oAuth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    microsoftToDoOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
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
    access_token: [{ field: 'accessToken', required: true }],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // GITLAB
  // ============================================================================
  gitlab: {
    access_token: [{ field: 'accessToken', required: true }],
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
    access_token: [{ field: 'accessToken', required: true, minLength: 50 }],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
  },
  
  // ============================================================================
  // FACEBOOK
  // ============================================================================
  facebook: {
    access_token: [{ field: 'accessToken', required: true, minLength: 20 }],
    app_token: [{ field: 'accessToken', required: true }],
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
    accessToken: [{ field: 'accessToken', required: true, minLength: 40 }],
    telegramApi: [{ field: 'accessToken', required: true, minLength: 40 }],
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
  // AIRTABLE
  // ============================================================================
  airtable: {
    access_token: [{ field: 'accessToken', required: true, minLength: 10 }],
    airtableTokenApi: [{ field: 'accessToken', required: true, minLength: 10 }],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    airtableOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    api_key: [{ field: 'apiKey', required: true }],
    airtableApi: [{ field: 'apiKey', required: true }],
  },
  
  // ============================================================================
  // GMAIL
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
  // SHOPIFY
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
  // KAFKA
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
  // ORACLE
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
  
  // ============================================================================
  // 🆕 BOX
  // ============================================================================
  box: {
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    boxOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    developerToken: [
      { field: 'developerToken', required: true, minLength: 30 },
    ],
  },
  
  // ============================================================================
  // 🆕 CLOUDFLARE
  // ============================================================================
  cloudflare: {
    apiToken: [
      { field: 'apiToken', required: true, minLength: 30 },
    ],
    cloudflareApi: [
      { field: 'apiToken', required: true, minLength: 30 },
    ],
    apiKey: [
      { field: 'apiKey', required: true, minLength: 30 },
      { 
        field: 'email', 
        required: true,
        pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        patternError: 'Invalid email format',
      },
    ],
    cloudflareApiKeyApi: [
      { field: 'apiKey', required: true, minLength: 30 },
      { 
        field: 'email', 
        required: true,
        pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        patternError: 'Invalid email format',
      },
    ],
  },
  
  // ============================================================================
  // 🆕 HUBSPOT
  // ============================================================================
  hubspot: {
    accessToken: [
      { 
        field: 'accessToken', 
        required: true, 
        minLength: 20,
        startsWith: 'pat-',
        startsWithError: 'HubSpot Private App Token must start with pat-',
      },
    ],
    hubSpotApi: [
      { 
        field: 'accessToken', 
        required: true, 
        minLength: 20,
        startsWith: 'pat-',
        startsWithError: 'HubSpot Private App Token must start with pat-',
      },
    ],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    hubSpotOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    apiKey: [
      { field: 'apiKey', required: true, minLength: 20 },
    ],
    hubSpotDeveloperApi: [
      { field: 'apiKey', required: true, minLength: 20 },
    ],
  },
  
  // ============================================================================
  // 🆕 SALESFORCE
  // ============================================================================
  salesforce: {
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    salesforceOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    jwt: [
      { field: 'clientId', required: true },
      { field: 'privateKey', required: true, minLength: 100 },
      { 
        field: 'email', 
        required: true,
        pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        patternError: 'Invalid email format',
      },
      { field: 'environment', required: true },
    ],
    salesforceJwtApi: [
      { field: 'clientId', required: true },
      { field: 'privateKey', required: true, minLength: 100 },
      { 
        field: 'email', 
        required: true,
        pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        patternError: 'Invalid email format',
      },
      { field: 'environment', required: true },
    ],
  },
  
  // ============================================================================
  // 🆕 QUICKBOOKS
  // ============================================================================
  quickbooks: {
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
      { field: 'environment', required: true },
    ],
    quickBooksOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
      { field: 'environment', required: true },
    ],
  },
  
  // ============================================================================
  // 🆕 FIGMA
  // ============================================================================
  figma: {
    accessToken: [
      { 
        field: 'accessToken', 
        required: true, 
        minLength: 30,
        startsWith: 'figd_',
        startsWithError: 'Figma Personal Access Token must start with figd_',
      },
    ],
    figmaApi: [
      { 
        field: 'accessToken', 
        required: true, 
        minLength: 30,
        startsWith: 'figd_',
        startsWithError: 'Figma Personal Access Token must start with figd_',
      },
    ],
    oauth2: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
    ],
    figmaOAuth2Api: [
      { field: 'clientId', required: true },
      { field: 'clientSecret', required: true },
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
      
      if (rule.notContains && value.includes(rule.notContains)) {
        return { valid: false, error: rule.notContainsError || `Invalid ${rule.field}` };
      }
    }
    
    // Validación numérica
    if (value !== undefined && value !== null && value !== '') {
      const numValue = Number(value);
      if (!isNaN(numValue)) {
        if (rule.minValue !== undefined && numValue < rule.minValue) {
          return { valid: false, error: `${rule.field} must be at least ${rule.minValue}` };
        }
        if (rule.maxValue !== undefined && numValue > rule.maxValue) {
          return { valid: false, error: `${rule.field} must be at most ${rule.maxValue}` };
        }
      }
    }
  }
  
  return { valid: true };
}