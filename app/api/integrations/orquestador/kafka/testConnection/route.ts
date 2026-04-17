// app/api/integrations/orquestador/kafka/testConnection/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getKafkaCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const credentials = await getKafkaCredentials(userId);
    const validation = validateCredentials(credentials, ['brokers']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    if (!credentials?.brokers) {
  throw new Error("Missing brokers in credentials");
}
const brokers = credentials.brokers.split(',');

    // Validar formato de brokers
    for (const broker of brokers) {
      if (!broker.includes(':')) {
        return NextResponse.json({ 
          success: false, 
          error: `Invalid broker format: ${broker}. Expected host:port` 
        }, { status: 400 });
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        brokers,
        brokerCount: brokers.length,
        clientId: credentials!.clientId || 'n8n-orchestrator',
        ssl: credentials!.ssl ?? true,
        authentication: credentials!.authentication ? (credentials!.saslMechanism || 'plain') : 'none',
      },
      message: `Kafka configuration valid for ${brokers.length} broker(s)`,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
