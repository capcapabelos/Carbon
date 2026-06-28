// app/api/integrations/[service]/test/route.ts
/**
 * Test Connection Endpoint (sin guardar)
 * 
 * POST /api/integrations/[service]/test
 *   Body: { host, user, password, ... }
 *   Returns: { success: true } o { success: false, error: "..." }
 * 
 * v2.0: +cloudflare, +hubspot, +figma
 */

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';

// ============================================================================
// TEST FUNCTIONS
// ============================================================================

type TestFn = (credentials: Record<string, any>) => Promise<{ success: boolean; error?: string }>;

const TEST_FUNCTIONS: Record<string, TestFn> = {
  async postgresql(creds) {
    try {
      const { Pool } = await import('pg');
      const pool = new Pool({
        host: creds.host,
        port: parseInt(creds.port) || 5432,
        user: creds.user,
        password: creds.password,
        database: creds.database,
        connectionTimeoutMillis: 5000,
      });
      const client = await pool.connect();
      await client.query('SELECT 1');
      client.release();
      await pool.end();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  async supabase(creds) {
    if (creds.host && creds.password) {
      return TEST_FUNCTIONS.postgresql(creds);
    }
    try {
      const { createClient } = await import('@supabase/supabase-js');
      const client = createClient(creds.supabaseUrl, creds.supabaseKey);
      await client.from('_').select('*').limit(1);
      return { success: true };
    } catch (e: any) {
      if (e.code === '42P01' || e.code === 'PGRST116') {
        return { success: true };
      }
      return { success: false, error: e.message };
    }
  },

  async mysql(creds) {
    try {
      const mysql = await import('mysql2/promise');
      const conn = await mysql.createConnection({
        host: creds.host,
        port: parseInt(creds.port) || 3306,
        user: creds.user,
        password: creds.password,
        database: creds.database,
        connectTimeout: 5000,
      });
      await conn.execute('SELECT 1');
      await conn.end();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  async oracle(creds) {
    try {
      const oracledb = await import('oracledb');
      // Build the connection string from host/port/serviceName/sid when the
      // user didn't provide an explicit one (mirrors the preview route).
      let connStr = creds.connectionString;
      if (!connStr) {
        const host = creds.host || 'localhost';
        const port = creds.port || 1521;
        if (creds.serviceName) connStr = `${host}:${port}/${creds.serviceName}`;
        else if (creds.sid) connStr = `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${host})(PORT=${port}))(CONNECT_DATA=(SID=${creds.sid})))`;
        else connStr = `${host}:${port}`;
      }
      const conn = await oracledb.default.getConnection({
        connectionString: connStr,
        user: creds.user,
        password: creds.password,
      });
      await conn.execute('SELECT 1 FROM DUAL');
      await conn.close();
      return { success: true };
    } catch (e: any) {
      // Driver not installed → can't verify; don't block (matches connect).
      if (e?.code === 'MODULE_NOT_FOUND') return { success: true };
      return { success: false, error: e.message };
    }
  },

  // Generic JDBC — the driver runs in a JVM that isn't available in this Node
  // runtime, so we validate the connection-string format + driver presence and
  // defer the live test to the worker (mirrors the connect route).
  async jdbc(creds) {
    const url = String(creds.url || '').trim();
    const driverClass = String(creds.driverClass || '').trim();
    const driverCount = Array.isArray(creds.jdbcDrivers) ? creds.jdbcDrivers.length : 0;
    if (!url) return { success: false, error: 'La URL JDBC es requerida.' };
    if (!/^jdbc:/i.test(url)) return { success: false, error: 'La URL debe empezar por "jdbc:".' };
    if (!driverClass) return { success: false, error: 'El driver class es requerido.' };
    if (driverCount === 0) return { success: false, error: 'Debes subir al menos un driver JDBC (.jar).' };
    return { success: true };
  },

  // REST API — config-shape validation (≥1 domain with a base URL); live
  // reachability is exercised per-webhook at execution time.
  async restapi(creds) {
    const domains = Array.isArray(creds.domains) ? creds.domains : [];
    const withUrl = domains.filter((d: any) => String(d?.url ?? '').trim());
    if (withUrl.length === 0) return { success: false, error: 'Configura al menos un dominio con una URL base.' };
    return { success: true };
  },

  async excel(creds) {
    const accessToken = creds.accessToken;
    const clientId = creds.clientId;
    const clientSecret = creds.clientSecret;
    const tenantId = creds.tenantId || 'common';
    try {
      // Delegated access token → probe the user's drive.
      if (accessToken) {
        const res = await fetch('https://graph.microsoft.com/v1.0/me/drive', {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) {
          return { success: false, error: res.status === 401 || res.status === 403
            ? 'Access token inválido o expirado.'
            : `Microsoft Graph respondió ${res.status}` };
        }
        return { success: true };
      }
      // App-only (client credentials) → obtain a token.
      if (clientId && clientSecret) {
        const res = await fetch(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId, client_secret: clientSecret,
            scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials',
          }).toString(),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) {
          const e = await res.json().catch(() => ({}));
          return { success: false, error: `OAuth2 error: ${(e as any).error_description || (e as any).error || res.status}` };
        }
        return { success: true };
      }
      return { success: false, error: 'Se requiere accessToken o clientId + clientSecret.' };
    } catch (e: any) {
      if (e?.name === 'TimeoutError') return { success: false, error: 'Tiempo de espera agotado conectando a Microsoft Graph.' };
      return { success: false, error: e.message };
    }
  },

  async azure(creds) {
    const { account, key, database, clientId, clientSecret } = creds;
    const tenantId = creds.tenantId || 'common';
    try {
      // CosmosDB shared-key → the account endpoint must resolve (401 w/o auth
      // headers means it exists). Validates the account, not the key.
      if (account && key && database) {
        await fetch(`https://${account}.documents.azure.com/`, {
          method: 'GET', signal: AbortSignal.timeout(5000),
        });
        return { success: true };
      }
      // Azure Monitor OAuth2 (client credentials).
      if (clientId && clientSecret) {
        const res = await fetch(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId, client_secret: clientSecret,
            scope: 'https://management.azure.com/.default', grant_type: 'client_credentials',
          }).toString(),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) {
          const e = await res.json().catch(() => ({}));
          return { success: false, error: `Azure OAuth2 error: ${(e as any).error_description || (e as any).error || res.status}` };
        }
        return { success: true };
      }
      return { success: false, error: 'Se requiere account+key+database (CosmosDB) o clientId+clientSecret.' };
    } catch (e: any) {
      const msg = e?.cause?.message || e?.message || '';
      if (msg.includes('ENOTFOUND') || msg.includes('getaddrinfo')) {
        return { success: false, error: `No se encontró la cuenta "${account}". Verifica el nombre de la cuenta de Cosmos DB.` };
      }
      if (e?.name === 'TimeoutError') return { success: false, error: `Tiempo de espera agotado conectando a ${account}.documents.azure.com` };
      return { success: false, error: msg };
    }
  },

  async sqlserver(creds) {
    try {
      const mssql = await import('mssql');
      const pool = await mssql.default.connect({
        server: creds.server || creds.host,
        port: parseInt(creds.port) || 1433,
        user: creds.user,
        password: creds.password,
        database: creds.database,
        options: { encrypt: true, trustServerCertificate: true },
        connectionTimeout: 5000,
      });
      await pool.request().query('SELECT 1');
      await pool.close();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  async dynamodb(creds) {
    try {
      const { DynamoDBClient, ListTablesCommand } = await import('@aws-sdk/client-dynamodb' as string) as typeof import('@aws-sdk/client-dynamodb');
      const client = new DynamoDBClient({
        region: creds.region || 'us-east-1',
        credentials: {
          accessKeyId: creds.accessKeyId,
          secretAccessKey: creds.secretAccessKey,
        },
      });
      await client.send(new ListTablesCommand({ Limit: 1 }));
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  async mongodb(creds) {
    try {
      const { MongoClient } = await import('mongodb' as string) as typeof import('mongodb');
      const uri = creds.connectionString || `mongodb://${creds.host}:${creds.port || 27017}`;
      const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
      await client.connect();
      await client.db().admin().ping();
      await client.close();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  async redis(creds) {
    try {
      const { createClient } = await import('redis');
      const url = creds.url || `redis://${creds.host}:${creds.port || 6379}`;
      const client = createClient({ url, password: creds.password });
      await client.connect();
      await client.ping();
      await client.disconnect();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  // Apache HBase — probe the REST gateway (Stargate) /version/cluster endpoint.
  async hbase(creds) {
    const rawServer = String(creds.server || '').trim();
    if (!rawServer) return { success: false, error: 'Server es requerido.' };
    if (!creds.user) return { success: false, error: 'User es requerido.' };

    let base = rawServer.replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(base)) base = `http://${base}`;
    let url: string;
    try {
      const u = new URL(base);
      if (creds.port) u.port = String(creds.port);
      u.pathname = '/version/cluster';
      url = u.toString();
    } catch {
      return { success: false, error: 'Server inválido.' };
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    if ((creds.authScheme || 'Basic') === 'Basic') {
      headers.Authorization =
        'Basic ' + Buffer.from(`${creds.user}:${creds.password || ''}`).toString('base64');
    }
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          return { success: false, error: 'Credenciales inválidas para el HBase REST server.' };
        }
        return { success: false, error: `HBase REST respondió ${res.status}` };
      }
      return { success: true };
    } catch (e: any) {
      if (e?.name === 'TimeoutError') {
        return { success: false, error: 'Tiempo de espera agotado conectando al HBase REST server.' };
      }
      return { success: false, error: e.message };
    }
  },

  // Snowflake — authenticate via snowflake-sdk (basic or key-pair).
  async snowflake(creds) {
    const vErr = snowflakeValidationError(creds);
    if (vErr) return { success: false, error: vErr };
    return testSnowflakeConnection(creds);
  },

  // Amazon S3 — credentials section is dynamic (authMethod picker).
  async s3(creds) {
    const vErr = s3ValidationError(creds);
    if (vErr) return { success: false, error: vErr };
    return testS3Connection(creds);
  },

  // Apache Kafka — bootstrap servers + auth method (None / Username-Password / Azure AD).
  async kafka(creds) {
    const vErr = kafkaValidationError(creds);
    if (vErr) return { success: false, error: vErr };
    return testKafkaConnection(creds);
  },

  // =========================================================================
  // 🆕 API TOKEN SERVICES
  // =========================================================================

  async cloudflare(creds) {
    try {
      const res = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', {
        method: 'GET',
        headers: { 'Authorization': `Bearer ${creds.apiToken}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return { success: false, error: `Token inválido (${res.status})` };
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  async hubspot(creds) {
    try {
      const token = creds.appToken || creds.apiKey;
      const res = await fetch('https://api.hubapi.com/account-info/v3/details', {
        method: 'GET',
        headers: { 'Authorization': `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return { success: false, error: `Token inválido (${res.status})` };
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  async figma(creds) {
    try {
      const res = await fetch('https://api.figma.com/v1/me', {
        method: 'GET',
        headers: { 'X-Figma-Token': creds.accessToken },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return { success: false, error: `Token inválido (${res.status})` };
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },
};

// ============================================================================
// SNOWFLAKE HELPERS (shared validation + live connect)
// ============================================================================

function snowflakeValidationError(creds: Record<string, any>): string | null {
  if (!creds.account) return 'Account identifier es requerido.';
  const method = creds.authMethod || 'basic';
  if (method === 'oauth') return 'External OAuth aún no está disponible.';
  if (!creds.username) return 'Username es requerido.';
  if (method === 'keypair') {
    if (!creds.privateKey) return 'Private Key es requerido.';
  } else if (method === 'pat') {
    if (!creds.pat) return 'Programmatic Access Token es requerido.';
  } else {
    if (!creds.password) return 'Password es requerido.';
  }
  return null;
}

async function testSnowflakeConnection(
  creds: Record<string, any>
): Promise<{ success: boolean; error?: string }> {
  let snowflake: any;
  try {
    const mod: any = await import('snowflake-sdk' as string);
    snowflake = mod?.default || mod;
  } catch {
    // Driver not installed → can't verify; don't block (matches oracle).
    return { success: true };
  }

  const opts: any = { account: creds.account, application: 'Node' };
  if (creds.username) opts.username = creds.username;
  if (creds.database) opts.database = creds.database;
  const method = creds.authMethod || 'basic';
  if (method === 'keypair') {
    opts.authenticator = 'SNOWFLAKE_JWT';
    opts.privateKey = creds.privateKey;
    if (creds.privateKeyPassphrase) opts.privateKeyPass = creds.privateKeyPassphrase;
  } else if (method === 'pat') {
    opts.authenticator = 'PROGRAMMATIC_ACCESS_TOKEN';
    opts.token = creds.pat;
  } else {
    opts.password = creds.password;
  }

  try {
    const connection = snowflake.createConnection(opts);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), 8000);
      connection.connect((err: any) => {
        clearTimeout(timer);
        if (err) reject(err);
        else resolve();
      });
    });
    try { connection.destroy(() => {}); } catch { /* noop */ }
    return { success: true };
  } catch (e: any) {
    const msg = e?.message || 'Connection failed';
    if (/incorrect username or password|jwt token is invalid|authentication|denied/i.test(msg)) {
      return { success: false, error: 'Credenciales inválidas para Snowflake.' };
    }
    if (/timeout/i.test(msg)) return { success: false, error: 'Tiempo de espera agotado conectando a Snowflake.' };
    if (/could not.*resolve|getaddrinfo|ENOTFOUND|does not exist/i.test(msg)) {
      return { success: false, error: `No se encontró la cuenta "${creds.account}". Verifica el Account Identifier.` };
    }
    return { success: false, error: msg };
  }
}

// ============================================================================
// S3 HELPERS (shared validation + live connect)
// ============================================================================

function s3BucketFromUrl(url: any): string {
  if (!url) return '';
  return String(url).replace(/^s3a?:\/\//i, '').replace(/^\/+/, '').split('/')[0] || '';
}

function s3ValidationError(creds: Record<string, any>): string | null {
  const method = creds.authMethod || 'none';
  if (method === 'cloudIdentity' || method === 'oidc') {
    return 'Este método de autenticación aún no está disponible.';
  }
  if (method === 'accessKey') {
    if (!creds.accessKeyId) return 'Access key ID es requerido.';
    if (!creds.secretAccessKey) return 'Secret access key es requerido.';
  }
  return null;
}

async function testS3Connection(
  creds: Record<string, any>
): Promise<{ success: boolean; error?: string }> {
  const bucket = s3BucketFromUrl(creds.url);
  // No bucket URL → nothing is actually configured; report failure so the wizard
  // surfaces the "continue without valid credentials" confirmation instead of
  // silently passing (the front-end also guards this — defense in depth).
  if (!bucket) return { success: false, error: 'Proporciona la URL del bucket de S3 (p.ej. s3://mi-bucket/).' };

  // "None" → anonymous access; a present bucket URL is accepted as configured.
  if ((creds.authMethod || 'none') !== 'accessKey') return { success: true };

  let s3: any;
  try {
    s3 = await import('@aws-sdk/client-s3' as string);
  } catch {
    return { success: true };
  }

  let endpoint = (creds.endpoint || '').trim();
  if (endpoint && !/^https?:\/\//i.test(endpoint)) endpoint = `https://${endpoint}`;

  const client = new s3.S3Client({
    region: creds.region || 'us-east-1',
    ...(endpoint ? { endpoint } : {}),
    forcePathStyle: !!creds.forcePathStyle,
    credentials: { accessKeyId: creds.accessKeyId, secretAccessKey: creds.secretAccessKey },
  });

  try {
    const op = client.send(new s3.HeadBucketCommand({ Bucket: bucket }));
    await Promise.race([
      op,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 8000)),
    ]);
    return { success: true };
  } catch (e: any) {
    const name = e?.name || '';
    const msg = e?.message || 'Connection failed';
    if (/InvalidAccessKeyId|SignatureDoesNotMatch|AccessDenied|Forbidden|403/i.test(name + msg)) {
      return { success: false, error: 'Credenciales inválidas o sin permiso para el bucket.' };
    }
    if (/NoSuchBucket|NotFound|404/i.test(name + msg)) {
      return { success: false, error: `No se encontró el bucket "${bucket}".` };
    }
    if (/timeout/i.test(msg)) return { success: false, error: 'Tiempo de espera agotado conectando a S3.' };
    return { success: false, error: msg };
  }
}

// ============================================================================
// KAFKA HELPERS (shared validation + live connect)
// ============================================================================

function kafkaBrokers(creds: Record<string, any>): string[] {
  const list = Array.isArray(creds.bootstrapServers) ? creds.bootstrapServers : [];
  return list.map((s: any) => String(s).trim()).filter(Boolean);
}

function kafkaValidationError(creds: Record<string, any>): string | null {
  if (kafkaBrokers(creds).length === 0) return 'Bootstrap servers es requerido.';
  const method = creds.authMethod || 'none';
  if (method === 'ssl' || method === 'kerberos') {
    return 'Este método de autenticación aún no está disponible.';
  }
  if (method === 'basic') {
    if (!creds.username) return 'Username es requerido.';
    if (!creds.password) return 'Password es requerido.';
  }
  if (method === 'azureAd') {
    if (!creds.clientSecret) return 'Client secret es requerido.';
  }
  if (method === 'oauth') {
    if (!creds.oauthClientSecret) return 'Client secret es requerido.';
  }
  return null;
}

async function testKafkaOAuth(creds: Record<string, any>): Promise<{ success: boolean; error?: string }> {
  const tokenUrl = String(creds.tokenEndpointUri || '').trim();
  if (!tokenUrl) return { success: true }; // can't probe the token flow without an endpoint
  try {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: creds.oauthClientId || '',
      client_secret: creds.oauthClientSecret || '',
      ...(creds.scopes ? { scope: creds.scopes } : {}),
    });
    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const e: any = await res.json().catch(() => ({}));
      return { success: false, error: `OAuth token error: ${e.error_description || e.error || res.status}` };
    }
    return { success: true };
  } catch (e: any) {
    if (e?.name === 'TimeoutError') return { success: false, error: 'Tiempo de espera agotado obteniendo el token OAuth.' };
    return { success: false, error: e.message };
  }
}

async function testKafkaConnection(
  creds: Record<string, any>
): Promise<{ success: boolean; error?: string }> {
  const method = creds.authMethod || 'none';
  // Azure AD uses an OAuth bearer to Event Hubs — not probeable cheaply here.
  if (method === 'azureAd') return { success: true };
  // OAuth — verify the client-credentials token flow.
  if (method === 'oauth') return testKafkaOAuth(creds);

  let kafkajs: any;
  try {
    kafkajs = await import('kafkajs' as string);
  } catch {
    return { success: true };
  }

  const opts: any = {
    clientId: 'node-source-test',
    brokers: kafkaBrokers(creds),
    connectionTimeout: 6000,
    requestTimeout: 6000,
    retry: { retries: 0 },
    logLevel: 0,
  };
  if (method === 'basic') {
    opts.ssl = true;
    opts.sasl = { mechanism: 'plain', username: creds.username, password: creds.password };
  }

  const client = new kafkajs.Kafka(opts);
  const admin = client.admin();
  try {
    await Promise.race([
      (async () => { await admin.connect(); await admin.listTopics(); })(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 9000)),
    ]);
    try { await admin.disconnect(); } catch { /* noop */ }
    return { success: true };
  } catch (e: any) {
    try { await admin.disconnect(); } catch { /* noop */ }
    const msg = e?.message || 'Connection failed';
    if (/SASL|authenticat|credential|unauthorized/i.test(msg)) {
      return { success: false, error: 'Credenciales SASL inválidas.' };
    }
    if (/timeout/i.test(msg)) return { success: false, error: 'Tiempo de espera agotado conectando a Kafka.' };
    if (/ENOTFOUND|getaddrinfo|ECONNREFUSED|broker/i.test(msg)) {
      return { success: false, error: 'No se pudo conectar a los bootstrap servers.' };
    }
    return { success: false, error: msg };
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
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { service } = await context.params;
    const testFn = TEST_FUNCTIONS[service];

    if (!testFn) {
      return NextResponse.json(
        { success: false, error: `Service "${service}" not supported` },
        { status: 400 }
      );
    }

    const credentials = await request.json();

    if (!credentials || Object.keys(credentials).length === 0) {
      return NextResponse.json(
        { success: false, error: 'Credentials are required' },
        { status: 400 }
      );
    }

    const result = await testFn(credentials);
    return NextResponse.json(result);
  } catch (error: any) {
    console.error('[Test Connection] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Test failed' },
      { status: 500 }
    );
  }
}