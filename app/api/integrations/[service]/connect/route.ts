import { NextRequest, NextResponse } from 'next/server';
import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import crypto from 'crypto';
import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';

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
        return { success: true, details: { driverOptional: true } };
    }
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ service: string }> }
) {
  try {
    const { service: rawService } = await context.params;
    const service = rawService.toLowerCase();
    const config = CREDENTIAL_SERVICES[service];

    if (!config) {
      return NextResponse.json({ success: false, error: `Service "${service}" not supported` }, { status: 400 });
    }

    // FIX: pasar cookies directamente (Next.js 15 compatible)
    const supabase = createRouteHandlerClient({ cookies });
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { credentials } = body;

    const testResult = await testConnection(service, credentials);
    if (!testResult.success) {
      return NextResponse.json({ success: false, error: testResult.error }, { status: 400 });
    }

    const encryptedData = encryptCredentials(credentials);

    const { data: credential, error: dbError } = await supabaseAdmin
      .from('user_credentials')
      .upsert({
        user_id: user.id,
        service_type: service,
        credential_type: config.credentialType,
        encrypted_data: encryptedData,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,service_type' })
      .select('id')
      .single();

    if (dbError) throw dbError;

    try {
      const queue = getQueue(config.queueName);
      await queue.add(`${service}-discovery-${credential.id}`, {
        credentialId: credential.id,
        userId: user.id,
        serviceType: service,
        jobType: 'discovery',
      });
    } catch (e) {
      console.error('Queue error ignored', e);
    }

    return NextResponse.json({ success: true, credentialId: credential.id });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}