// app/api/integrations/orquestador/kafka/sendBatch/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getKafkaCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { topic, messages } = await req.json();
    if (!topic) return NextResponse.json({ success: false, error: 'topic required' }, { status: 400 });
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json({ success: false, error: 'messages array required' }, { status: 400 });
    }

    const credentials = await getKafkaCredentials(userId);
    const validation = validateCredentials(credentials, ['brokers']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    if (!credentials?.brokers) {
  throw new Error("Missing brokers in credentials");
}
const brokers = credentials.brokers.split(',');

    const processedMessages = messages.map((msg: any) => ({
      value: typeof msg.value === 'object' ? JSON.stringify(msg.value) : msg.value,
      key: msg.key,
      headers: msg.headers,
      partition: msg.partition,
      timestamp: new Date().toISOString(),
    }));

    return NextResponse.json({
      success: true,
      data: {
        topic,
        messages: processedMessages,
        brokers,
        clientId: credentials!.clientId || 'n8n-orchestrator',
        count: processedMessages.length,
      },
      message: `${processedMessages.length} messages prepared for topic: ${topic}`,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
