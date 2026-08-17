// app/api/integrations/[service]/connect/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import crypto from 'crypto';
import { requirePermission } from '@/lib/graphs/auth';
// RLS-aware client — Postgres enforces tenant isolation per Clerk JWT.
import { supabaseRLS as supabaseAdmin } from '@/lib/db/supabase-rls';
import { provisionarConexion } from '@/lib/governance/connection-provision';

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
  // (removed v6.0: supabase — no longer in sources stack)
  sqlserver:  { name: 'SQL Server',       credentialType: 'microsoftSqlApi', queueName: 'sqlserver-polling' },
  dynamodb:   { name: 'DynamoDB',         credentialType: 'dynamoDBApi',     queueName: 'dynamodb-polling' },
  hbase:      { name: 'Apache HBase',     credentialType: 'hbase',           queueName: 'hbase-polling' },
  snowflake:  { name: 'Snowflake',        credentialType: 'snowflake',       queueName: 'snowflake-polling' },
  s3:         { name: 'Amazon S3',        credentialType: 's3',              queueName: 's3-polling' },
  kafka:      { name: 'Apache Kafka',     credentialType: 'kafkaSource',     queueName: 'kafka-polling' },
  jdbc:       { name: 'JDBC',             credentialType: 'jdbc',            queueName: 'jdbc-polling' },
  restapi:    { name: 'REST API',         credentialType: 'restApi',         queueName: 'restapi-webhooks' },
  
  // ── API Token services ──
  hubspot:    { name: 'HubSpot',          credentialType: 'hubspotAppToken', queueName: 'hubspot-polling' },

  // 🆕 v2.1: Microsoft Excel + Azure
  excel:      { name: 'Microsoft Excel',  credentialType: 'microsoftExcelOAuth2Api',        queueName: 'excel-polling' },
  azure:      { name: 'Azure Cosmos DB',  credentialType: 'microsoftAzureCosmosDbSharedKeyApi', queueName: 'azure-polling' },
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
  hubspot: 'hubspot-polling',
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
  // (removed v6.0: supabase host normalization — no longer in sources stack)

  // Apache HBase — keep the URL scheme on `server` (needed to reach the REST
  // gateway over http/https); just trim and normalize the port.
  if (service === 'hbase') {
    for (const key of Object.keys(credentials)) {
      if (typeof credentials[key] === 'string') credentials[key] = credentials[key].trim();
    }
    if (credentials.server) credentials.server = credentials.server.replace(/\/+$/, '');
    if (!credentials.port) credentials.port = 8080;
    credentials.port = parseInt(String(credentials.port), 10) || 8080;
    return;
  }

  // Snowflake — trim everything; the account identifier must not carry a scheme.
  if (service === 'snowflake') {
    for (const key of Object.keys(credentials)) {
      if (typeof credentials[key] === 'string') credentials[key] = credentials[key].trim();
    }
    if (credentials.account) {
      credentials.account = credentials.account.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    }
    if (!credentials.authMethod) credentials.authMethod = 'basic';
    return;
  }

  // Apache Kafka — trim strings + bootstrap server entries; default authMethod.
  if (service === 'kafka') {
    for (const key of Object.keys(credentials)) {
      if (typeof credentials[key] === 'string') credentials[key] = credentials[key].trim();
    }
    if (Array.isArray(credentials.bootstrapServers)) {
      credentials.bootstrapServers = credentials.bootstrapServers
        .map((s: any) => String(s).trim()).filter(Boolean);
    }
    if (!credentials.authMethod) credentials.authMethod = 'none';
    return;
  }

  // Amazon S3 — trim strings; keep the s3:// URL scheme intact.
  if (service === 's3') {
    for (const key of Object.keys(credentials)) {
      if (typeof credentials[key] === 'string') credentials[key] = credentials[key].trim();
    }
    if (!credentials.authMethod) credentials.authMethod = 'none';
    if (!credentials.region) credentials.region = 'us-east-1';
    return;
  }

  // Generic JDBC — trim the connection URL + driver class; leave the uploaded
  // driver list (jdbcDrivers / jdbcSelectedDriver) untouched.
  if (service === 'jdbc') {
    if (typeof credentials.url === 'string') credentials.url = credentials.url.trim();
    if (typeof credentials.driverClass === 'string') credentials.driverClass = credentials.driverClass.trim();
    return;
  }

  // REST API — domains/secrets are arrays of objects (not flat fields). Trim each
  // domain base URL and drop entirely-empty domain/secret rows so we never store
  // half-filled entries.
  if (service === 'restapi') {
    if (Array.isArray(credentials.domains)) {
      credentials.domains = credentials.domains
        .map((d: any) => ({ ...d, url: typeof d?.url === 'string' ? d.url.trim() : d?.url }))
        .filter((d: any) => String(d?.url ?? '').trim());
    }
    if (Array.isArray(credentials.secrets)) {
      credentials.secrets = credentials.secrets
        .filter((s: any) => String(s?.name ?? '').trim() && String(s?.value ?? '').trim());
    }
    return;
  }

  // API Token services — just trim whitespace
  if (['hubspot', 'excel', 'azure'].includes(service)) {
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
      // (removed v6.0: case 'supabase' — no longer in sources stack)
      // ────────────────────────────────────────────────────────────────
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
      case 'jdbc': {
        // The JDBC driver executes inside a JVM that isn't available in this
        // Node runtime, so we can't open a live connection here. Validate what
        // we can server-side — the connection-string format, the driver class,
        // and that at least one driver .jar was uploaded — and defer the live
        // test to the worker (same convention as oracle/snowflake above).
        const url = String(credentials.url || '').trim();
        const driverClass = String(credentials.driverClass || '').trim();
        const driverCount = Array.isArray(credentials.jdbcDrivers) ? credentials.jdbcDrivers.length : 0;
        if (!url) return { success: false, error: 'La URL JDBC es requerida.' };
        if (!/^jdbc:/i.test(url)) return { success: false, error: 'La URL debe empezar por "jdbc:".' };
        if (!driverClass) return { success: false, error: 'El driver class es requerido.' };
        if (driverCount === 0) return { success: false, error: 'Debes subir al menos un driver JDBC (.jar).' };
        return { success: true, details: { driverOptional: true, method: 'jdbc-format' } };
      }
      case 'restapi': {
        // No live probe: domains may require auth or block HEAD, and reachability
        // is exercised per-webhook at execution time. Validate the config shape —
        // at least one domain with a base URL.
        const domains = Array.isArray(credentials.domains) ? credentials.domains : [];
        const withUrl = domains.filter((d: any) => String(d?.url ?? '').trim());
        if (withUrl.length === 0) return { success: false, error: 'Configura al menos un dominio con una URL base.' };
        return { success: true, details: { domains: withUrl.length, method: 'restapi-config' } };
      }
      case 'hbase': {
        // Probe the HBase REST gateway (Stargate) — the cdata JDBC driver itself
        // isn't available server-side, so we validate the REST endpoint instead.
        const rawServer = String(credentials.server || '').trim();
        if (!rawServer) return { success: false, error: 'Server es requerido.' };
        if (!credentials.user) return { success: false, error: 'User es requerido.' };

        let base = rawServer.replace(/\/+$/, '');
        if (!/^https?:\/\//i.test(base)) base = `http://${base}`;
        const u = new URL(base);
        if (credentials.port) u.port = String(credentials.port);
        u.pathname = '/version/cluster';

        const headers: Record<string, string> = { Accept: 'application/json' };
        if ((credentials.authScheme || 'Basic') === 'Basic') {
          headers.Authorization =
            'Basic ' + Buffer.from(`${credentials.user}:${credentials.password || ''}`).toString('base64');
        }
        const res = await fetch(u.toString(), { headers, signal: AbortSignal.timeout(10000) });
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            return { success: false, error: 'Credenciales inválidas para el HBase REST server.' };
          }
          return { success: false, error: `HBase REST respondió ${res.status}` };
        }
        return { success: true, details: { method: 'hbase-rest' } };
      }
      case 'snowflake': {
        if (!credentials.account) return { success: false, error: 'Account identifier es requerido.' };
        const method = credentials.authMethod || 'basic';
        if (method === 'oauth') return { success: false, error: 'External OAuth aún no está disponible.' };
        if (!credentials.username) return { success: false, error: 'Username es requerido.' };
        if (method === 'keypair') {
          if (!credentials.privateKey) return { success: false, error: 'Private Key es requerido.' };
        } else if (method === 'pat') {
          if (!credentials.pat) return { success: false, error: 'Programmatic Access Token es requerido.' };
        } else {
          if (!credentials.password) return { success: false, error: 'Password es requerido.' };
        }

        let snowflake: any;
        try {
          const mod: any = await import('snowflake-sdk' as string);
          snowflake = mod?.default || mod;
        } catch {
          // Driver not installed → can't verify; don't block (matches oracle).
          return { success: true, details: { driverOptional: true } };
        }

        const opts: any = { account: credentials.account, application: 'Node' };
        if (credentials.username) opts.username = credentials.username;
        if (credentials.database) opts.database = credentials.database;
        if (method === 'keypair') {
          opts.authenticator = 'SNOWFLAKE_JWT';
          opts.privateKey = credentials.privateKey;
          if (credentials.privateKeyPassphrase) opts.privateKeyPass = credentials.privateKeyPassphrase;
        } else if (method === 'pat') {
          opts.authenticator = 'PROGRAMMATIC_ACCESS_TOKEN';
          opts.token = credentials.pat;
        } else {
          opts.password = credentials.password;
        }

        const connection = snowflake.createConnection(opts);
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('timeout')), 10000);
          connection.connect((err: any) => {
            clearTimeout(timer);
            if (err) reject(err);
            else resolve();
          });
        });
        try { connection.destroy(() => {}); } catch { /* noop */ }
        return { success: true, details: { method: `snowflake-${method}` } };
      }
      case 's3': {
        const method = credentials.authMethod || 'none';
        if (method === 'cloudIdentity' || method === 'oidc') {
          return { success: false, error: 'Este método de autenticación aún no está disponible.' };
        }
        if (method !== 'accessKey') {
          // "None" → anonymous access; nothing to verify against.
          return { success: true, details: { method: 'none' } };
        }
        if (!credentials.accessKeyId) return { success: false, error: 'Access key ID es requerido.' };
        if (!credentials.secretAccessKey) return { success: false, error: 'Secret access key es requerido.' };

        let s3mod: any;
        try {
          s3mod = await import('@aws-sdk/client-s3' as string);
        } catch {
          return { success: true, details: { driverOptional: true } };
        }

        let endpoint = (credentials.endpoint || '').trim();
        if (endpoint && !/^https?:\/\//i.test(endpoint)) endpoint = `https://${endpoint}`;

        const client = new s3mod.S3Client({
          region: credentials.region || 'us-east-1',
          ...(endpoint ? { endpoint } : {}),
          forcePathStyle: !!credentials.forcePathStyle,
          credentials: { accessKeyId: credentials.accessKeyId, secretAccessKey: credentials.secretAccessKey },
        });

        const bucket = String(credentials.url || '')
          .replace(/^s3a?:\/\//i, '').replace(/^\/+/, '').split('/')[0] || '';
        const op = bucket
          ? client.send(new s3mod.HeadBucketCommand({ Bucket: bucket }))
          : client.send(new s3mod.ListBucketsCommand({}));
        await Promise.race([
          op,
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 10000)),
        ]);
        return { success: true, details: { method: 'accessKey', bucket } };
      }
      case 'kafka': {
        const brokers = (Array.isArray(credentials.bootstrapServers) ? credentials.bootstrapServers : [])
          .map((s: any) => String(s).trim()).filter(Boolean);
        if (brokers.length === 0) return { success: false, error: 'Bootstrap servers es requerido.' };
        const method = credentials.authMethod || 'none';
        if (method === 'ssl' || method === 'kerberos') {
          return { success: false, error: 'Este método de autenticación aún no está disponible.' };
        }
        if (method === 'basic') {
          if (!credentials.username) return { success: false, error: 'Username es requerido.' };
          if (!credentials.password) return { success: false, error: 'Password es requerido.' };
        }
        if (method === 'azureAd') {
          if (!credentials.clientSecret) return { success: false, error: 'Client secret es requerido.' };
          return { success: true, details: { method: 'azureAd' } };
        }
        if (method === 'oauth') {
          if (!credentials.oauthClientSecret) return { success: false, error: 'Client secret es requerido.' };
          const tokenUrl = String(credentials.tokenEndpointUri || '').trim();
          if (!tokenUrl) return { success: true, details: { method: 'oauth' } };
          const body = new URLSearchParams({
            grant_type: 'client_credentials',
            client_id: credentials.oauthClientId || '',
            client_secret: credentials.oauthClientSecret || '',
            ...(credentials.scopes ? { scope: credentials.scopes } : {}),
          });
          const res = await fetch(tokenUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
            signal: AbortSignal.timeout(10000),
          });
          if (!res.ok) {
            const e: any = await res.json().catch(() => ({}));
            return { success: false, error: `OAuth token error: ${e.error_description || e.error || res.status}` };
          }
          return { success: true, details: { method: 'oauth' } };
        }

        let kafkajs: any;
        try { kafkajs = await import('kafkajs' as string); }
        catch { return { success: true, details: { driverOptional: true } }; }

        const opts: any = {
          clientId: 'node-source', brokers, connectionTimeout: 8000, requestTimeout: 8000,
          retry: { retries: 0 }, logLevel: 0,
        };
        if (method === 'basic') {
          opts.ssl = true;
          opts.sasl = { mechanism: 'plain', username: credentials.username, password: credentials.password };
        }
        const client = new kafkajs.Kafka(opts);
        const admin = client.admin();
        try {
          await Promise.race([
            (async () => { await admin.connect(); await admin.listTopics(); })(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 10000)),
          ]);
          try { await admin.disconnect(); } catch { /* noop */ }
          return { success: true, details: { method } };
        } catch (e: any) {
          try { await admin.disconnect(); } catch { /* noop */ }
          throw e;
        }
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

    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const body = await request.json();
    const {
      credentials,
      sourceName,
      // Files (Carbon) location — a file_items folder id, or omitted/null
      // for the workspace root. file_items has no "project" wrapper (see
      // supabase/migrations/20261272_file_items.sql), so unlike the legacy
      // project_files path this has no required projectId: saving a source
      // straight at the workspace root is a valid destination.
      parentId,
      // Optional but recommended: lets us cache the human-readable folder
      // path on the source file metadata so the SyncPanel can show it without
      // an extra path-resolution hop.
      folderPath,
      // Warehouse destination (catalog + schema) chosen in Step 2 of the wizard.
      // The Source ITEM lives in Files; the DATA (tables synced from this
      // source) lands in the Warehouse, addressed `catalog.schema.<table>`.
      // We persist this on the credential metadata as the connection-level
      // default; the sync worker (DatasetWriter) reads it via credentialId to
      // stamp `datasets.schema_id` at dataset-birth time.
      warehouseCatalogId,
      warehouseSchemaId,
      warehouseCatalogName,
      warehouseSchemaName,
      // Network Egress Policies attached in Step 3's "Network connectivity"
      // card — governance/traceability only (no live enforcement yet). IDs
      // of already-created `egress_policies` rows to link via the join table.
      egressPolicyIds,
      // The wizard's "continue without setting valid credentials" path: skip
      // the connection test and persist the source as UNVERIFIED (no live
      // preview until real credentials are added).
      allowUnverified,
    } = body;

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

    // Test connection — unless the user explicitly chose to proceed without
    // valid credentials. An unverified source is saved as-is: it lives in
    // Project & Files and can be configured, but has no live preview until
    // real credentials are added (Explore shows an empty/error state).
    let unverified = false;
    if (allowUnverified) {
      unverified = true;
    } else {
      const testResult = await testConnection(service, credentials);
      if (!testResult.success) {
        return NextResponse.json(
          { success: false, error: `Connection failed: ${testResult.error}` },
          { status: 400 }
        );
      }
    }

    // Encrypt and save
    const encryptedData = encryptCredentials(credentials);

    // Plain INSERT, not upsert-by-type: this route only ever runs for NEW
    // sources (SourceDetailView skips it entirely when existingCredentialId
    // is set), so every call must create its own credential row — a user
    // can have any number of sources of the same service_type (e.g. two
    // Postgres connections), each with its own id and name.
    const { data: credential, error: dbError } = await supabaseAdmin
      .from('user_credentials')
      .insert({
        workspace_id: workspaceId,
        created_by: userId,
        service_type: service,
        credential_type: config.credentialType,
        encrypted_data: encryptedData,
        updated_at: new Date().toISOString(),
      })
      .select('id')
      .single();

    if (dbError) throw dbError;

    // ─── PERSIST Warehouse destination on the credential ─────────────
    // Connection-level default: the sync worker's DatasetWriter reads this via
    // credentialId at dataset-birth to stamp `datasets.schema_id`, so synced
    // tables land under the chosen catalog.schema. Read-merge-write (never
    // clobber the discovery `tables` cache written later). Best-effort.
    if (warehouseSchemaId) {
      try {
        const { data: curCred } = await supabaseAdmin
          .from('user_credentials')
          .select('metadata')
          .eq('id', credential.id)
          .maybeSingle();
        const mergedMeta = {
          ...((curCred?.metadata as Record<string, any>) || {}),
          warehouse_destination: {
            catalogId: warehouseCatalogId || null,
            schemaId: warehouseSchemaId,
            catalogName: warehouseCatalogName || null,
            schemaName: warehouseSchemaName || null,
          },
        };
        await supabaseAdmin
          .from('user_credentials')
          .update({ metadata: mergedMeta })
          .eq('id', credential.id);
      } catch (whErr: any) {
        console.warn(`[API] ${service} connect — warehouse destination persist failed (non-fatal):`, whErr.message);
      }
    }

    // ─── LINK Network Egress Policies to the credential ───────────────
    // Governance/traceability only — no enforcement reads this yet.
    // Best-effort: a failed link doesn't block the source from being created.
    if (Array.isArray(egressPolicyIds) && egressPolicyIds.length > 0) {
      try {
        const rows = egressPolicyIds
          .filter((id: any) => typeof id === 'string' && id)
          .map((policyId: string) => ({
            credential_id: credential.id,
            policy_id: policyId,
            workspace_id: workspaceId,
            created_by: userId,
          }));
        if (rows.length > 0) {
          await supabaseAdmin.from('credential_egress_policies').insert(rows);
        }
      } catch (epErr: any) {
        console.warn(`[API] ${service} connect — egress policy link failed (non-fatal):`, epErr.message);
      }
    }

    // ─── ⭐⭐⭐ W·1 · EL SECURABLE DE LA CONEXIÓN ──────────────────────
    //
    // La credencial ya está guardada y cifrada arriba. Lo que se crea aquí es la
    // entidad GOBERNABLE que la apunta: con dueño, tenencia y privilegios propios.
    // Sin ella el origen sale en el Catalog Explorer —que lee integraciones— pero
    // `SELECT * FROM «conexión».esquema.tabla` no resuelve, y el usuario ve «tabla
    // que no existe» sin ninguna pista de por qué. Medido: 0 securables, 10
    // credenciales.
    //
    // ⛔ NO mueve el secreto: `connections` no tiene columna donde quepa uno.
    // ⚠️ Best-effort como el resto de esta cola, pero **ruidoso**: si falla, el
    // origen queda sin gobernar y hay que saberlo. Se repara con
    // `scripts/warehouse/w1-backfill-conexiones.ts`.
    if (sourceName) {
      const alta = await provisionarConexion({
        workspaceId, userId, service, credentialId: credential.id,
        nombre: String(sourceName).trim(),
        host: credentials.host, port: credentials.port, database: credentials.database,
      }).catch((e: unknown) => ({ creada: false as const, motivo: 'error' as const, detalle: String(e) }));
      if (!alta.creada && alta.motivo !== 'tipo-no-soportado' && alta.motivo !== 'ya-existe') {
        console.error(
          `[W1] 🛑 origen SIN SECURABLE · service=${service} cred=${credential.id} ` +
          `motivo=${alta.motivo} ${alta.detalle ?? ''} — no se podrá consultar por SQL hasta repararlo`,
        );
      }
    }

    // ─── CREATE source ITEM in file_items ─────────────────────────────
    // The source item is the navigable representation of this credential
    // inside Files. Its parent_id determines the default location where new
    // syncs created from this source will live. Unlike the legacy
    // project_files path there's no project wrapper to require — parentId
    // omitted/null is a valid destination (the workspace root).
    //
    // This insert is best-effort: if it fails, we log and continue — the
    // connect itself succeeds and the user can still use the source. Files
    // and the source detail view gracefully handle a missing source item.
    let sourceFileId: string | null = null;
    if (sourceName) {
      try {
        const { data: srcFile, error: srcErr } = await supabaseAdmin
          .from('file_items')
          .insert({
            workspace_id: workspaceId,
            created_by: userId,
            parent_id: parentId || null,
            name: String(sourceName).trim(),
            kind: 'source',
            metadata: {
              service,
              credentialId: credential.id,
              connectedAt: new Date().toISOString(),
              // Saved without a passing connection test → no live preview.
              unverified,
              // Cached location of this source item in Files. This is the
              // default `outputFolder` for any sync created from this
              // source — readers should treat the source's parent as the
              // canonical location, but this cache avoids repeated lookups.
              location: {
                folderId: parentId || null,
                folderPath: folderPath || null,
              },
              // Warehouse destination (catalog.schema) where this source's
              // synced tables land. Mirrors credential.metadata.warehouse_destination;
              // cached here for the SyncPanel/UI without a credential lookup.
              ...(warehouseSchemaId ? {
                warehouseDestination: {
                  catalogId: warehouseCatalogId || null,
                  schemaId: warehouseSchemaId,
                  catalogName: warehouseCatalogName || null,
                  schemaName: warehouseSchemaName || null,
                },
              } : {}),
            },
          })
          .select('id')
          .single();

        if (srcErr) {
          console.warn(`[API] ${service} connect — source item insert failed (non-fatal):`, srcErr.message);
        } else {
          sourceFileId = srcFile.id;
          console.log(`[API] ${service} connect — created source item ${sourceFileId} for credential ${credential.id}`);
        }
      } catch (fileErr: any) {
        console.warn(`[API] ${service} connect — source item insert exception (non-fatal):`, fileErr.message);
      }
    }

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
          // Forward-looking: carry the destination on the job too. Discovery
          // doesn't create datasets today (it caches tables on the credential),
          // but the DatasetWriter reads the destination from the credential.
          warehouseSchemaId: warehouseSchemaId || null,
          warehouseCatalogId: warehouseCatalogId || null,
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
      sourceFileId,
      unverified,
      message: unverified
        ? `${config.name} source created without verified credentials`
        : `${config.name} connected successfully`,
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