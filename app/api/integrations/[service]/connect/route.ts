// app/api/integrations/[service]/connect/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import crypto from 'crypto';

// Supabase admin (para guardar credenciales, NO para auth)
const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

interface ServiceConfig {
  name: string;
  credentialType: string;
  queueName: string;
}

const CREDENTIAL_SERVICES: Record<string, ServiceConfig> = {
  // ── Databases (existing) ──
  oracle:     { name: 'Oracle Database',  credentialType: 'oracleDBApi',     queueName: 'oracle-polling' },
  mysql:      { name: 'MySQL',            credentialType: 'mysqlApi',        queueName: 'mysql-polling' },
  postgresql: { name: 'PostgreSQL',       credentialType: 'postgresApi',     queueName: 'postgresql-polling' },
  supabase:   { name: 'Supabase',         credentialType: 'supabaseApi',     queueName: 'supabase-polling' },
  sqlserver:  { name: 'SQL Server',       credentialType: 'microsoftSqlApi', queueName: 'sqlserver-polling' },
  dynamodb:   { name: 'DynamoDB',         credentialType: 'dynamoDBApi',     queueName: 'dynamodb-polling' },
  
  // ── API Token services ──
  cloudflare: { name: 'Cloudflare',       credentialType: 'cloudflareApi',   queueName: 'cloudflare-polling' },
  hubspot:    { name: 'HubSpot',          credentialType: 'hubspotAppToken', queueName: 'hubspot-polling' },
  figma:      { name: 'Figma',            credentialType: 'figmaApi',        queueName: 'figma-polling' },

  // 🆕 v2.1: Microsoft Excel + Azure
  excel:      { name: 'Microsoft Excel',  credentialType: 'microsoftExcelOAuth2Api',        queueName: 'excel-polling' },
  azure:      { name: 'Microsoft Azure',  credentialType: 'microsoftAzureMonitorOAuth2Api', queueName: 'azure-polling' },
};

/**
 * Services that trigger an immediate discovery + extraction job after connect.
 * 
 * DB services DON'T need this — their discovery is triggered inline via GET /tables
 * and they require user table selection before syncing.
 * 
 * API services DO need this — after connect, the worker probes all permissions
 * and extracts all accessible data immediately ("de sopetón"), no user
 * interaction needed.
 */
const AUTO_DISCOVERY_SERVICES: Record<string, string> = {
  cloudflare: 'cloudflare-polling',
  hubspot: 'hubspot-polling',
  figma: 'figma-polling',
  // 🆕 v2.1: Excel + Azure trigger discovery after connect
  excel: 'excel-polling',
  azure: 'azure-polling',
};

// ============================================================================
// ENCRYPTION
// ============================================================================

function encryptCredentials(data: Record<string, any>): any {
  const key = process.env.CREDENTIALS_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET || 'default-dev-key-32-chars-long!!';
  const keyBuffer = crypto.scryptSync(key, 'salt', 32);
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuffer, iv);
  
  let encrypted = cipher.update(JSON.stringify(data), 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag();
  
  return {
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
    data: encrypted,
    algorithm: 'aes-256-gcm',
    createdAt: new Date().toISOString(),
  };
}

// ============================================================================
// CREDENTIAL SANITIZATION
// ============================================================================

/**
 * Sanitizes user-provided credentials before testing/storing.
 * Fixes common mistakes users make when filling in forms.
 * MUTATES the credentials object in place.
 */
function sanitizeCredentials(service: string, credentials: Record<string, any>): void {
  // Supabase uses REST API — host MUST be full URL with https://
  if (service === 'supabase') {
    if (credentials.host) {
      let host = credentials.host.trim().replace(/\/+$/, '');
      if (!host.startsWith('http')) {
        host = `https://${host}`;
      }
      credentials.host = host;
    }
    return;
  }

  // API Token services — just trim whitespace
  if (['cloudflare', 'hubspot', 'figma', 'excel', 'azure'].includes(service)) {
    for (const key of Object.keys(credentials)) {
      if (typeof credentials[key] === 'string') {
        credentials[key] = credentials[key].trim();
      }
    }
    return;
  }

  // For all other services: strip protocols from host fields
  if (credentials.host) {
    credentials.host = credentials.host
      .replace(/^https?:\/\//, '')
      .replace(/\/+$/, '')
      .trim();
  }
  if (credentials.server) {
    credentials.server = credentials.server.replace(/^https?:\/\//, '').replace(/\/+$/, '').trim();
  }

  // PostgreSQL defaults
  if (service === 'postgresql') {
    if (!credentials.port) credentials.port = 5432;
    if (!credentials.database) credentials.database = 'postgres';
  }

  // MySQL defaults
  if (service === 'mysql') {
    if (!credentials.port) credentials.port = 3306;
  }

  // SQL Server: normalize 'server' → 'host' for adapter compatibility
  if (service === 'sqlserver') {
    if (credentials.server && !credentials.host) {
      credentials.host = credentials.server;
    }
    if (!credentials.port) credentials.port = 1433;
    if (credentials.encrypt === undefined) credentials.encrypt = true;
  }

  // Ensure port is number
  if (credentials.port) {
    credentials.port = parseInt(String(credentials.port), 10) || credentials.port;
  }
}

// ============================================================================
// CONNECTION TEST
// ============================================================================

async function testConnection(
  service: string, 
  credentials: Record<string, any>
): Promise<{ success: boolean; error?: string; details?: any }> {
  if (process.env.SKIP_DB_CONNECTION_TEST === 'true') {
    return { success: true, details: { simulated: true } };
  }

  try {
    switch (service) {
      // ────────────────────────────────────────────────────────────────
      // API TOKEN SERVICES
      // ────────────────────────────────────────────────────────────────
      case 'cloudflare': {
        const token = credentials.apiToken;
        if (!token) {
          return { success: false, error: 'API Token es requerido.' };
        }
        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 10000);
          const res = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', {
            method: 'GET',
            headers: { 'Authorization': `Bearer ${token}` },
            signal: controller.signal,
          });
          clearTimeout(timeout);
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            if (res.status === 401 || res.status === 403) {
              return { success: false, error: 'API Token inválido o sin permisos suficientes.' };
            }
            return { success: false, error: `Cloudflare respondió ${res.status}: ${(body as any)?.errors?.[0]?.message || 'Error desconocido'}` };
          }
          return { success: true, details: { method: 'token-verify' } };
        } catch (fetchErr: any) {
          if (fetchErr.name === 'AbortError') {
            return { success: false, error: 'Tiempo de espera agotado conectando a Cloudflare.' };
          }
          return { success: false, error: `Error de conexión: ${fetchErr.message}` };
        }
      }

      case 'hubspot': {
        const token = credentials.appToken || credentials.apiKey;
        if (!token) {
          return { success: false, error: 'App Token o API Key es requerido.' };
        }
        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 10000);
          const res = await fetch('https://api.hubapi.com/account-info/v3/details', {
            method: 'GET',
            headers: { 'Authorization': `Bearer ${token}` },
            signal: controller.signal,
          });
          clearTimeout(timeout);
          if (!res.ok) {
            if (res.status === 401 || res.status === 403) {
              return { success: false, error: 'Token inválido. Verifica tu Private App Token en HubSpot.' };
            }
            return { success: false, error: `HubSpot respondió ${res.status}` };
          }
          const data = await res.json();
          return { success: true, details: { portalId: data.portalId, accountType: data.accountType } };
        } catch (fetchErr: any) {
          if (fetchErr.name === 'AbortError') {
            return { success: false, error: 'Tiempo de espera agotado conectando a HubSpot.' };
          }
          return { success: false, error: `Error de conexión: ${fetchErr.message}` };
        }
      }

      case 'figma': {
        const token = credentials.accessToken;
        if (!token) {
          return { success: false, error: 'Access Token es requerido.' };
        }
        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 10000);
          const res = await fetch('https://api.figma.com/v1/me', {
            method: 'GET',
            headers: { 'X-Figma-Token': token },
            signal: controller.signal,
          });
          clearTimeout(timeout);
          if (!res.ok) {
            if (res.status === 403) {
              return { success: false, error: 'Access Token inválido. Genera uno en Figma → Settings → Personal Access Tokens.' };
            }
            return { success: false, error: `Figma respondió ${res.status}` };
          }
          const data = await res.json();
          return { success: true, details: { email: data.email, handle: data.handle } };
        } catch (fetchErr: any) {
          if (fetchErr.name === 'AbortError') {
            return { success: false, error: 'Tiempo de espera agotado conectando a Figma.' };
          }
          return { success: false, error: `Error de conexión: ${fetchErr.message}` };
        }
      }

      // ────────────────────────────────────────────────────────────────
      // 🆕 MICROSOFT EXCEL (Graph API)
      // ────────────────────────────────────────────────────────────────
      case 'excel': {
        // Excel credentials: clientId + clientSecret + tenantId (OAuth2 app)
        // OR: accessToken (delegated token)
        const accessToken = credentials.accessToken;
        const clientId = credentials.clientId;
        const clientSecret = credentials.clientSecret;
        const tenantId = credentials.tenantId || 'common';

        // If user provides a direct access token, test it
        if (accessToken) {
          try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 10000);
            const res = await fetch('https://graph.microsoft.com/v1.0/me/drive', {
              method: 'GET',
              headers: { 'Authorization': `Bearer ${accessToken}` },
              signal: controller.signal,
            });
            clearTimeout(timeout);
            if (!res.ok) {
              if (res.status === 401 || res.status === 403) {
                return { success: false, error: 'Access Token inválido o expirado. Obtén uno nuevo desde Azure Portal.' };
              }
              return { success: false, error: `Microsoft Graph respondió ${res.status}` };
            }
            const data = await res.json();
            return { success: true, details: { driveId: data.id, driveType: data.driveType } };
          } catch (fetchErr: any) {
            if (fetchErr.name === 'AbortError') {
              return { success: false, error: 'Tiempo de espera agotado conectando a Microsoft Graph.' };
            }
            return { success: false, error: `Error de conexión: ${fetchErr.message}` };
          }
        }

        // Client credentials flow (app-only)
        if (clientId && clientSecret) {
          try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 10000);
            const tokenUrl = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`;
            const body = new URLSearchParams({
              client_id: clientId,
              client_secret: clientSecret,
              scope: 'https://graph.microsoft.com/.default',
              grant_type: 'client_credentials',
            });
            const res = await fetch(tokenUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: body.toString(),
              signal: controller.signal,
            });
            clearTimeout(timeout);
            if (!res.ok) {
              const errData = await res.json().catch(() => ({}));
              return { success: false, error: `OAuth2 error: ${(errData as any).error_description || (errData as any).error || res.status}` };
            }
            const tokenData = await res.json();
            return { success: true, details: { tokenType: tokenData.token_type, expiresIn: tokenData.expires_in } };
          } catch (fetchErr: any) {
            if (fetchErr.name === 'AbortError') {
              return { success: false, error: 'Tiempo de espera agotado al obtener token de Microsoft.' };
            }
            return { success: false, error: `Error de conexión: ${fetchErr.message}` };
          }
        }

        return { success: false, error: 'Se requiere accessToken o clientId + clientSecret.' };
      }

      // ────────────────────────────────────────────────────────────────
      // 🆕 MICROSOFT AZURE (Monitor OAuth2 / CosmosDB SharedKey)
      // ────────────────────────────────────────────────────────────────
      case 'azure': {
        const account = credentials.account;
        const key = credentials.key;
        const database = credentials.database;
        const clientId = credentials.clientId;
        const clientSecret = credentials.clientSecret;
        const tenantId = credentials.tenantId || 'common';

        // CosmosDB SharedKey test
        if (account && key && database) {
          try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 10000);
            // Simple REST call to list collections — requires proper auth header
            // For test we just verify the account endpoint is reachable
            const url = `https://${account}.documents.azure.com/`;
            const res = await fetch(url, {
              method: 'GET',
              signal: controller.signal,
            });
            clearTimeout(timeout);
            // CosmosDB returns 401 without auth headers — that means the endpoint exists
            if (res.status === 401) {
              return { success: true, details: { method: 'cosmosdb-shared-key', account, database } };
            }
            // Any other response means endpoint is reachable
            return { success: true, details: { method: 'cosmosdb-shared-key', status: res.status } };
          } catch (fetchErr: any) {
            if (fetchErr.name === 'AbortError') {
              return { success: false, error: `Tiempo de espera agotado conectando a ${account}.documents.azure.com` };
            }
            const msg = fetchErr.cause?.message || fetchErr.message || '';
            if (msg.includes('ENOTFOUND') || msg.includes('getaddrinfo')) {
              return { success: false, error: `No se encontró la cuenta "${account}". Verifica el nombre de la cuenta de Cosmos DB.` };
            }
            return { success: false, error: `Error de conexión: ${msg}` };
          }
        }

        // Azure Monitor OAuth2 test (client credentials)
        if (clientId && clientSecret) {
          try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 10000);
            const tokenUrl = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`;
            const body = new URLSearchParams({
              client_id: clientId,
              client_secret: clientSecret,
              scope: 'https://management.azure.com/.default',
              grant_type: 'client_credentials',
            });
            const res = await fetch(tokenUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: body.toString(),
              signal: controller.signal,
            });
            clearTimeout(timeout);
            if (!res.ok) {
              const errData = await res.json().catch(() => ({}));
              return { success: false, error: `Azure OAuth2 error: ${(errData as any).error_description || (errData as any).error || res.status}` };
            }
            const tokenData = await res.json();
            return { success: true, details: { method: 'azure-monitor-oauth2', expiresIn: tokenData.expires_in } };
          } catch (fetchErr: any) {
            if (fetchErr.name === 'AbortError') {
              return { success: false, error: 'Tiempo de espera agotado al obtener token de Azure.' };
            }
            return { success: false, error: `Error de conexión: ${fetchErr.message}` };
          }
        }

        return { success: false, error: 'Se requiere account+key+database (CosmosDB) o clientId+clientSecret (Monitor).' };
      }

      // ────────────────────────────────────────────────────────────────
      // EXISTING DATABASE SERVICES
      // ────────────────────────────────────────────────────────────────
      case 'supabase': {
        const host = credentials.host;
        const serviceRole = credentials.serviceRole;
        if (!host || !serviceRole) {
          return { success: false, error: 'Host y Service Role Secret son requeridos.' };
        }
        
        try {
          new URL(`${host}/rest/v1/`);
        } catch {
          return { success: false, error: `URL inválida: "${host}". Debe ser algo como https://xxxx.supabase.co` };
        }

        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 10000);
          
          const res = await fetch(`${host}/rest/v1/`, {
            method: 'GET',
            headers: {
              'apikey': serviceRole,
              'Authorization': `Bearer ${serviceRole}`,
            },
            signal: controller.signal,
            // @ts-ignore - Next.js fetch cache option
            cache: 'no-store',
          });
          clearTimeout(timeout);

          if (!res.ok) {
            const body = await res.text().catch(() => '');
            if (res.status === 401 || res.status === 403) {
              return { success: false, error: 'Service Role Secret inválido. Verifica en Settings → API → service_role (no el anon key).' };
            }
            return { success: false, error: `Supabase respondió ${res.status}: ${body.substring(0, 200)}` };
          }
          return { success: true, details: { method: 'rest-api' } };
        } catch (fetchErr: any) {
          const realError = fetchErr.cause?.message || fetchErr.message || 'fetch failed';
          
          if (realError.includes('ENOTFOUND') || realError.includes('getaddrinfo')) {
            return { success: false, error: `No se encontró el servidor "${host}". Verifica la URL del proyecto.` };
          }
          if (realError.includes('ECONNREFUSED')) {
            return { success: false, error: `Conexión rechazada por "${host}". Verifica que la URL sea correcta.` };
          }
          if (fetchErr.name === 'AbortError' || realError.includes('abort')) {
            return { success: false, error: `Tiempo de espera agotado conectando a "${host}". Verifica la URL.` };
          }
          if (realError.includes('certificate') || realError.includes('SSL') || realError.includes('TLS')) {
            return { success: false, error: `Error de certificado SSL conectando a "${host}".` };
          }
          return { success: false, error: `Error de conexión: ${realError}` };
        }
      }
      case 'postgresql': {
        const { Pool } = await import('pg');
        const pool = new Pool({
          host: credentials.host,
          port: parseInt(credentials.port) || 5432,
          user: credentials.user || 'postgres',
          password: credentials.password,
          database: credentials.database || 'postgres',
          ssl: credentials.ssl !== false ? { rejectUnauthorized: false } : undefined,
          connectionTimeoutMillis: 10000,
        });
        const client = await pool.connect();
        const result = await client.query('SELECT version()');
        client.release();
        await pool.end();
        return { success: true, details: { version: result.rows[0]?.version } };
      }
      case 'mysql': {
        const mysql = await import('mysql2/promise');
        const conn = await mysql.createConnection({
          host: credentials.host,
          port: parseInt(credentials.port) || 3306,
          user: credentials.user,
          password: credentials.password,
          database: credentials.database,
          connectTimeout: 10000,
        });
        const [rows] = await conn.execute('SELECT VERSION() as version');
        await conn.end();
        return { success: true, details: { version: (rows as any)[0]?.version } };
      }
      case 'sqlserver': {
        try {
          const mssql = await import('mssql');
          const config = {
            server: credentials.host || credentials.server,
            port: parseInt(credentials.port) || 1433,
            user: credentials.user,
            password: credentials.password,
            database: credentials.database,
            options: {
              encrypt: true,
              trustServerCertificate: true,
              connectTimeout: 10000,
            },
          };
          const pool = await mssql.connect(config);
          const result = await pool.request().query('SELECT @@VERSION as version');
          await pool.close();
          return { success: true, details: { version: result.recordset[0]?.version?.split('\n')[0] } };
        } catch (e: any) {
          if (e.code === 'MODULE_NOT_FOUND') {
            return { success: true, details: { driverOptional: true, note: 'mssql driver not installed, will test on discovery' } };
          }
          throw e;
        }
      }
      case 'oracle': {
        return { success: true, details: { driverOptional: true } };
      }
      default:
        return { success: true, details: { driverOptional: true } };
    }
  } catch (error: any) {
    const realMessage = error.cause?.message || error.message || 'Unknown error';
    let friendlyError = realMessage;
    
    if (realMessage.includes('ENOTFOUND') || realMessage.includes('getaddrinfo')) {
      friendlyError = `No se pudo encontrar el servidor "${credentials.host || credentials.server}". Verifica que el hostname sea correcto.`;
    } else if (realMessage.includes('ECONNREFUSED')) {
      friendlyError = `El servidor rechazó la conexión. Verifica el host, puerto y que el servidor esté accesible.`;
    } else if (realMessage.includes('ETIMEDOUT') || realMessage.includes('timeout')) {
      friendlyError = `La conexión agotó el tiempo de espera. El servidor podría estar detrás de un firewall.`;
    } else if (realMessage.includes('password') || realMessage.includes('authentication')) {
      friendlyError = `Credenciales incorrectas. Verifica el usuario y contraseña.`;
    } else if (realMessage.includes('does not exist') || realMessage.includes('Unknown database')) {
      friendlyError = `La base de datos "${credentials.database}" no existe. Verifica el nombre.`;
    } else if (realMessage.includes('no pg_hba.conf entry')) {
      friendlyError = `El servidor no permite conexiones desde tu IP. Verifica las reglas de acceso.`;
    } else if (realMessage.includes('SSL') || realMessage.includes('certificate')) {
      friendlyError = `Error de SSL/TLS al conectar.`;
    } else if (realMessage === 'fetch failed') {
      friendlyError = `Error de red al conectar con "${credentials.host}". Verifica la URL y tu conexión a internet.`;
    }
    return { success: false, error: friendlyError };
  }
}

// ============================================================================
// ROUTE HANDLER
// ============================================================================

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ service: string }> }
) {
  try {
    const { service: rawService } = await context.params;
    const service = rawService.toLowerCase();
    const config = CREDENTIAL_SERVICES[service];

    if (!config) {
      return NextResponse.json(
        { success: false, error: `Service "${service}" not supported` }, 
        { status: 400 }
      );
    }

    const body = await request.json();
    const { userId, credentials } = body;

    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID is required' }, 
        { status: 400 }
      );
    }

    if (!credentials || typeof credentials !== 'object') {
      return NextResponse.json(
        { success: false, error: 'Credentials are required' }, 
        { status: 400 }
      );
    }

    // Sanitize credentials before test
    console.log(`[API] ${service} connect — received fields:`, Object.keys(credentials), 
      'host:', credentials.host ? `"${credentials.host.substring(0, 40)}..."` : 'N/A');
    sanitizeCredentials(service, credentials);
    console.log(`[API] ${service} connect — after sanitize`);

    // Test connection
    const testResult = await testConnection(service, credentials);
    if (!testResult.success) {
      return NextResponse.json(
        { success: false, error: `Connection failed: ${testResult.error}` }, 
        { status: 400 }
      );
    }

    // Encrypt and save
    const encryptedData = encryptCredentials(credentials);

    const { data: credential, error: dbError } = await supabaseAdmin
      .from('user_credentials')
      .upsert({
        user_id: userId,
        service_type: service,
        credential_type: config.credentialType,
        encrypted_data: encryptedData,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,service_type' })
      .select('id')
      .single();

    if (dbError) throw dbError;

    // ─── DISPATCH DISCOVERY JOB for API services ─────────────────────
    const discoveryQueue = AUTO_DISCOVERY_SERVICES[service];
    let discoveryDispatched = false;

    if (discoveryQueue) {
      try {
        const queue = new Queue(discoveryQueue, {
          connection: getRedisConnection(),
        });
        await queue.add(`discovery-${credential.id}`, {
          credentialId: credential.id,
          userId,
          serviceType: service,
          jobType: 'discovery',
          triggeredAt: new Date().toISOString(),
        }, {
          jobId: `discovery-${credential.id}-${Date.now()}`,
          priority: 1,
        });

        discoveryDispatched = true;
        console.log(`[API] ${service} connect — dispatched discovery job for credential ${credential.id}`);
      } catch (queueErr: any) {
        console.error(`[API] ${service} connect — failed to dispatch discovery job:`, queueErr.message);
      }
    }

    return NextResponse.json({ 
      success: true, 
      credentialId: credential.id,
      message: `${config.name} connected successfully`,
      ...(discoveryDispatched ? { discovery: 'dispatched' } : {}),
    });

  } catch (error: any) {
    console.error('[API] Integration connect error:', error);
    return NextResponse.json(
      { success: false, error: error.message }, 
      { status: 500 }
    );
  }
}