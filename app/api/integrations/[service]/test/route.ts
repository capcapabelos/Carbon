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
      const conn = await oracledb.default.getConnection({
        connectionString: creds.connectionString,
        user: creds.user,
        password: creds.password,
      });
      await conn.execute('SELECT 1 FROM DUAL');
      await conn.close();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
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