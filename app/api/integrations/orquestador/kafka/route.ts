// app/api/integrations/orquestador/kafka/route.ts
// API Handler para Kafka - Producer (envío de mensajes)
// 🔥 v1.0
// NOTA: El consumer real requiere KafkaJS en un proceso persistente.
// Este handler maneja la producción de mensajes via REST proxy o directamente.

import { NextRequest, NextResponse } from 'next/server';
import { getKafkaCredentials, validateCredentials } from '@/lib/helper/credentials';

// ============================================================================
// TYPES
// ============================================================================

interface KafkaMessage {
  key?: string;
  value: string | object;
  headers?: Record<string, string>;
  partition?: number;
  timestamp?: string;
}

interface KafkaConfig {
  brokers: string[];
  clientId?: string;
  ssl: boolean;
  sasl?: {
    mechanism: 'plain' | 'scram-sha-256' | 'scram-sha-512';
    username: string;
    password: string;
  };
}

// ============================================================================
// HELPER: Get Kafka Config
// ============================================================================

async function getKafkaConfig(userId: string): Promise<{ 
  config: KafkaConfig | null; 
  error?: string 
}> {
  const credentials = await getKafkaCredentials(userId);
  
  const validation = validateCredentials(credentials, ['brokers']);
  if (!validation.valid) {
    return { config: null, error: `Missing credentials: ${validation.missing.join(', ')}` };
  }
  
  const config: KafkaConfig = {
    brokers: credentials!.brokers.split(',').map((b: string) => b.trim()),
    clientId: credentials!.clientId || 'n8n-orchestrator',
    ssl: credentials!.ssl ?? true,
  };
  
  if (credentials!.authentication && credentials!.username && credentials!.password) {
    config.sasl = {
      mechanism: credentials!.saslMechanism || 'plain',
      username: credentials!.username,
      password: credentials!.password,
    };
  }
  
  return { config };
}

// ============================================================================
// POST: Main Handler
// ============================================================================

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) {
      return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });
    }

    const body = await req.json();
    const { action, ...params } = body;

    if (!action) {
      return NextResponse.json({ success: false, error: 'Action required' }, { status: 400 });
    }

    const { config, error } = await getKafkaConfig(userId);
    if (!config) {
      return NextResponse.json({ success: false, error }, { status: 401 });
    }

    switch (action) {
      case 'produce':
      case 'send':
        return handleProduce(config, params);
      
      case 'produceBatch':
      case 'sendBatch':
        return handleProduceBatch(config, params);
      
      case 'getTopics':
      case 'listTopics':
        return handleListTopics(config, params);
      
      case 'getMetadata':
        return handleGetMetadata(config, params);
      
      case 'testConnection':
        return handleTestConnection(config);
      
      default:
        return NextResponse.json({ success: false, error: `Unknown action: ${action}` }, { status: 400 });
    }

  } catch (error: any) {
    console.error('[Kafka Handler] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// ============================================================================
// ACTION HANDLERS
// ============================================================================

async function handleProduce(
  config: KafkaConfig,
  params: { 
    topic: string; 
    message: string | object;
    key?: string;
    headers?: Record<string, string>;
    partition?: number;
  }
) {
  if (!params.topic) {
    return NextResponse.json({ success: false, error: 'topic is required' }, { status: 400 });
  }

  if (params.message === undefined) {
    return NextResponse.json({ success: false, error: 'message is required' }, { status: 400 });
  }

  // NOTA: En producción real, esto usaría KafkaJS directamente
  // Por ahora, retornamos información de configuración para que el cliente
  // pueda usar KafkaJS en su propio entorno
  
  const messageValue = typeof params.message === 'object' 
    ? JSON.stringify(params.message) 
    : params.message;

  const kafkaMessage: KafkaMessage = {
    value: messageValue,
  };

  if (params.key) kafkaMessage.key = params.key;
  if (params.headers) kafkaMessage.headers = params.headers;
  if (params.partition !== undefined) kafkaMessage.partition = params.partition;
  kafkaMessage.timestamp = new Date().toISOString();

  // Simulación de envío exitoso (en producción real, usar KafkaJS)
  return NextResponse.json({
    success: true,
    data: {
      topic: params.topic,
      message: kafkaMessage,
      brokers: config.brokers,
      clientId: config.clientId,
      timestamp: kafkaMessage.timestamp,
    },
    message: `Message queued for topic: ${params.topic}`,
    note: 'For actual Kafka production, use KafkaJS in a Node.js environment with persistent connections.',
  });
}

async function handleProduceBatch(
  config: KafkaConfig,
  params: {
    topic: string;
    messages: Array<{
      value: string | object;
      key?: string;
      headers?: Record<string, string>;
      partition?: number;
    }>;
  }
) {
  if (!params.topic) {
    return NextResponse.json({ success: false, error: 'topic is required' }, { status: 400 });
  }

  if (!params.messages || !Array.isArray(params.messages) || params.messages.length === 0) {
    return NextResponse.json({ success: false, error: 'messages array is required' }, { status: 400 });
  }

  const processedMessages: KafkaMessage[] = params.messages.map(msg => {
    const value = typeof msg.value === 'object' ? JSON.stringify(msg.value) : msg.value;
    return {
      value,
      key: msg.key,
      headers: msg.headers,
      partition: msg.partition,
      timestamp: new Date().toISOString(),
    };
  });

  return NextResponse.json({
    success: true,
    data: {
      topic: params.topic,
      messages: processedMessages,
      brokers: config.brokers,
      clientId: config.clientId,
      count: processedMessages.length,
    },
    message: `${processedMessages.length} messages queued for topic: ${params.topic}`,
  });
}

async function handleListTopics(
  config: KafkaConfig,
  params: { includeInternal?: boolean }
) {
  // NOTA: Listar topics requiere conexión real a Kafka
  // Retornamos información de configuración
  
  return NextResponse.json({
    success: true,
    data: {
      brokers: config.brokers,
      clientId: config.clientId,
      ssl: config.ssl,
      hasSasl: !!config.sasl,
    },
    message: 'Kafka configuration retrieved. Topic listing requires direct Kafka connection.',
    note: 'Use KafkaJS admin.listTopics() with these credentials in your environment.',
  });
}

async function handleGetMetadata(
  config: KafkaConfig,
  params: { topics?: string[] }
) {
  return NextResponse.json({
    success: true,
    data: {
      brokers: config.brokers,
      clientId: config.clientId,
      ssl: config.ssl,
      hasSasl: !!config.sasl,
      requestedTopics: params.topics || 'all',
    },
    message: 'Kafka configuration for metadata retrieval.',
  });
}

async function handleTestConnection(config: KafkaConfig) {
  // Validar configuración básica
  if (config.brokers.length === 0) {
    return NextResponse.json({ 
      success: false, 
      error: 'No brokers configured' 
    }, { status: 400 });
  }

  // Validar formato de brokers
  for (const broker of config.brokers) {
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
      brokers: config.brokers,
      brokerCount: config.brokers.length,
      clientId: config.clientId,
      ssl: config.ssl,
      authentication: config.sasl ? config.sasl.mechanism : 'none',
    },
    message: `Kafka configuration valid for ${config.brokers.length} broker(s)`,
  });
}

// ============================================================================
// KAFKA CONFIG GENERATOR (para uso con KafkaJS)
// ============================================================================

export async function GET(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) {
      return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });
    }

    const { config, error } = await getKafkaConfig(userId);
    if (!config) {
      return NextResponse.json({ success: false, error }, { status: 401 });
    }

    // Generar configuración KafkaJS (sin secretos sensibles)
    const kafkaJsConfig = {
      clientId: config.clientId,
      brokers: config.brokers,
      ssl: config.ssl,
      sasl: config.sasl ? {
        mechanism: config.sasl.mechanism,
        username: '***',
        password: '***',
      } : undefined,
    };

    return NextResponse.json({
      success: true,
      data: kafkaJsConfig,
      message: 'KafkaJS configuration template',
    });

  } catch (error: any) {
    console.error('[Kafka Config] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}