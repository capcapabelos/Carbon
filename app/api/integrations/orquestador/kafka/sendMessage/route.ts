// app/api/integrations/orquestador/kafka/sendMessage/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getKafkaCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { topic, message, key, headers, partition } = await req.json();
    if (!topic) return NextResponse.json({ success: false, error: 'topic required' }, { status: 400 });
    if (message === undefined) return NextResponse.json({ success: false, error: 'message required' }, { status: 400 });

    const credentials = await getKafkaCredentials(userId);
    const validation = validateCredentials(credentials, ['brokers']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    if (!credentials?.brokers) {
  throw new Error("Missing brokers in credentials");
}
const brokers = credentials.brokers.split(',');
    const messageValue = typeof message === 'object' ? JSON.stringify(message) : message;

    const kafkaMessage: any = {
      value: messageValue,
      timestamp: new Date().toISOString(),
    };
    if (key) kafkaMessage.key = key;
    if (headers) kafkaMessage.headers = headers;
    if (partition !== undefined) kafkaMessage.partition = partition;

    return NextResponse.json({
      success: true,
      data: {
        topic,
        message: kafkaMessage,
        brokers,
        clientId: credentials!.clientId || 'n8n-orchestrator',
        ssl: credentials!.ssl ?? true,
        hasSasl: !!(credentials!.authentication && credentials!.username),
      },
      message: `Message prepared for topic: ${topic}`,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
