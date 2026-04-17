// app/api/integrations/orquestador/kafka/getTopics/route.ts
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

    // Retorna configuración para listar topics con KafkaJS
    return NextResponse.json({
      success: true,
      data: {
        clientId: credentials!.clientId || 'n8n-orchestrator',
        brokers,
        ssl: credentials!.ssl ?? true,
        sasl: credentials!.authentication ? {
          mechanism: credentials!.saslMechanism || 'plain',
          username: '***',
          password: '***',
        } : undefined,
      },
      message: 'Use KafkaJS admin.listTopics() with this configuration',
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
