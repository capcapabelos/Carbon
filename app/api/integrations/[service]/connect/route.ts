// app/api/integrations/[service]/connect/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';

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
  oracle:     { name: 'Oracle Database',  credentialType: 'oracleDBApi',     queueName: 'oracle-polling' },
  mysql:      { name: 'MySQL',            credentialType: 'mysqlApi',        queueName: 'mysql-polling' },
  postgresql: { name: 'PostgreSQL',       credentialType: 'postgresApi',     queueName: 'postgresql-polling' },
  supabase:   { name: 'Supabase',         credentialType: 'supabaseApi',     queueName: 'supabase-polling' },
  sqlserver:  { name: 'SQL Server',       credentialType: 'microsoftSqlApi', queueName: 'sqlserver-polling' },
  dynamodb:   { name: 'DynamoDB',         credentialType: 'dynamoDBApi',     queueName: 'dynamodb-polling' },
};

// ============================================================================
// QUEUE
// ============================================================================

const queues: Map<string, Queue> = new Map();

function getQueue(queueName: string): Queue {
  if (!queues.has(queueName)) {
    const queue = new Queue(queueName, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: 100,
        removeOnFail: 50,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
      },
    });
    queues.set(queueName, queue);
  }
  return queues.get(queueName)!;
}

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
      case 'postgresql':
      case 'supabase': {
        const { Pool } = await import('pg');
        const pool = new Pool({
          host: credentials.host,
          port: parseInt(credentials.port) || 5432,
          user: credentials.user,
          password: credentials.password,
          database: credentials.database,
          ssl: credentials.ssl ? { rejectUnauthorized: false } : undefined,
          connectionTimeoutMillis: 5000,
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
          connectTimeout: 5000,
        });
        const [rows] = await conn.execute('SELECT VERSION() as version');
        await conn.end();
        return { success: true, details: { version: (rows as any)[0]?.version } };
      }
      default:
        // Oracle, SQL Server, DynamoDB: worker tests on discovery
        return { success: true, details: { driverOptional: true } };
    }
  } catch (error: any) {
    return { success: false, error: error.message };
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

    // Auth: userId viene del body (mismo patrón que drive/connect)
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

    // Test connection (PG/MySQL only, others skip)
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

    // Enqueue discovery job (non-blocking)
    try {
      const queue = getQueue(config.queueName);
      await queue.add(`${service}-discovery-${credential.id}`, {
        credentialId: credential.id,
        userId,
        serviceType: service,
        jobType: 'discovery',
      });
    } catch (e) {
      console.warn('[Queue] Discovery job not enqueued (non-blocking):', e);
    }

    return NextResponse.json({ 
      success: true, 
      credentialId: credential.id,
      message: `${config.name} connected successfully`,
    });

  } catch (error: any) {
    console.error('[API] Integration connect error:', error);
    return NextResponse.json(
      { success: false, error: error.message }, 
      { status: 500 }
    );
  }
}