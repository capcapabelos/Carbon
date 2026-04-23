// lib/executors/services/kafka.executor.ts
// ============================================================================
// Kafka Executor — produce messages + trigger consumer via KafkaJS
// Requires: npm install kafkajs
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const kafkaExecutor: ServiceExecutor = {
  name: 'Kafka',

  supportedOperations: [
    ':sendMessage',
    ':sendBatch',
    'trigger:consume',
  ],

  // Fase 8.7 — Kafka es producer/consumer de streams.
  //   governed → sendMessage / sendBatch: producer fire-and-forget, gobernado
  //              ad-hoc. Params del canvas node, wrapper añade policy.
  //   inbound  → consume: el stream llena un OT con mensajes; shape útil
  //              para enriquecer ontología. Única operation con afinidad OT.
  // No `stepped`: los params del canvas node ya vienen resueltos; el wrapper
  // no necesita mapping rows $step-scoped para este service.
  supportedContracts: ['governed', 'inbound'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { operation, parameters, credentials } = request;

    switch (operation) {
      case 'sendMessage': return await sendMessage(parameters, credentials);
      case 'sendBatch':   return await sendBatch(parameters, credentials);
      case 'consume':     return await consumeMessages(parameters, credentials);
      default:
        return { success: false, error: `Kafka: unsupported operation "${operation}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const { Kafka } = await import('kafkajs');
      const kafka = createClient(credentials);
      const admin = kafka.admin();
      await admin.connect();
      await admin.listTopics();
      await admin.disconnect();
      return { success: true };
    } catch (error: any) {
      return { success: false, error: `Kafka connection failed: ${error.message}` };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function createClient(creds: ResolvedCredentials): any {
  // Dynamic import is done in callers; this builds the config
  const { Kafka } = require('kafkajs');

  const brokers = (creds.brokers || creds.bootstrapServers || 'localhost:9092')
    .split(',')
    .map((b: string) => b.trim());

  const config: any = {
    clientId: creds.clientId || 'n8n-kafka',
    brokers,
  };

  // SSL
  if (creds.ssl === true || creds.ssl === 'true') {
    config.ssl = true;
  }

  // SASL authentication
  if (creds.authentication && creds.authentication !== 'none') {
    config.sasl = {
      mechanism: creds.authentication || 'plain',
      username: creds.username || '',
      password: creds.password || '',
    };
  }

  return new Kafka(config);
}

function parseHeaders(raw: any): Record<string, string> | undefined {
  if (!raw) return undefined;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return undefined; }
  }
  return raw;
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function sendMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.topic) return { success: false, error: 'topic is required' };
  if (!params.message && params.message !== '') return { success: false, error: 'message is required' };

  try {
    const kafka = createClient(creds);
    const producer = kafka.producer();
    const options = params.options || {};

    await producer.connect();

    const message: any = {
      value: typeof params.message === 'string' ? params.message : JSON.stringify(params.message),
    };

    if (options.key) message.key = options.key;
    if (options.headers) message.headers = parseHeaders(options.headers);
    if (options.partition !== undefined && options.partition >= 0) message.partition = options.partition;

    const result = await producer.send({
      topic: params.topic,
      messages: [message],
      acks: options.acks ?? -1,
      timeout: options.timeout || 30000,
    });

    await producer.disconnect();

    return {
      success: true,
      data: {
        topic: params.topic,
        partition: result[0]?.partition,
        offset: result[0]?.baseOffset,
        timestamp: result[0]?.logAppendTime,
      },
    };
  } catch (error: any) {
    return { success: false, error: `Kafka send failed: ${error.message}` };
  }
}

async function sendBatch(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.topic) return { success: false, error: 'topic is required' };
  if (!params.messages) return { success: false, error: 'messages array is required' };

  try {
    const kafka = createClient(creds);
    const producer = kafka.producer();
    const options = params.options || {};

    await producer.connect();

    let messages: any[];
    if (typeof params.messages === 'string') {
      messages = JSON.parse(params.messages);
    } else {
      messages = params.messages;
    }

    if (!Array.isArray(messages)) {
      return { success: false, error: 'messages must be an array' };
    }

    const kafkaMessages = messages.map((msg: any) => {
      const m: any = {
        value: typeof msg === 'string' ? msg : (msg.value ? String(msg.value) : JSON.stringify(msg)),
      };
      if (msg.key) m.key = msg.key;
      if (msg.headers) m.headers = parseHeaders(msg.headers);
      if (msg.partition !== undefined && msg.partition >= 0) m.partition = msg.partition;
      return m;
    });

    const result = await producer.send({
      topic: params.topic,
      messages: kafkaMessages,
      acks: options.acks ?? -1,
      timeout: options.timeout || 30000,
    });

    await producer.disconnect();

    return {
      success: true,
      data: {
        topic: params.topic,
        messagesSent: kafkaMessages.length,
        partitions: result,
      },
    };
  } catch (error: any) {
    return { success: false, error: `Kafka batch send failed: ${error.message}` };
  }
}

/**
 * Consume messages from a topic (for trigger).
 * In a real trigger infrastructure this would be a long-running consumer.
 * Here we do a bounded consume: connect, read available messages, disconnect.
 */
async function consumeMessages(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.topic) return { success: false, error: 'topic is required' };

  try {
    const kafka = createClient(creds);
    const options = params.options || {};
    const groupId = params.groupId || 'n8n-consumer-group';

    const consumer = kafka.consumer({
      groupId,
      sessionTimeout: options.sessionTimeout || 30000,
      maxBytesPerPartition: options.maxBytesPerPartition || 1048576,
    });

    await consumer.connect();
    await consumer.subscribe({
      topic: params.topic,
      fromBeginning: options.fromBeginning || false,
    });

    const messages: any[] = [];
    const maxMessages = params.limit || 100;

    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => resolve(), 5000);

      consumer.run({
        autoCommit: options.autoCommit !== false,
        autoCommitInterval: options.autoCommitInterval || 5000,
        eachMessage: async ({ topic, partition, message }: any) => {
          const value = message.value?.toString() || '';
          let parsed = value;

          if (options.parseJson !== false) {
            try { parsed = JSON.parse(value); } catch { /* keep string */ }
          }

          const item: any = options.onlyMessage
            ? parsed
            : {
                topic,
                partition,
                offset: message.offset,
                timestamp: message.timestamp,
                key: message.key?.toString() || null,
                value: parsed,
              };

          if (options.returnHeaders && message.headers) {
            item.headers = Object.fromEntries(
              Object.entries(message.headers).map(([k, v]: [string, any]) => [k, v?.toString()])
            );
          }

          messages.push(item);
          if (messages.length >= maxMessages) {
            clearTimeout(timeout);
            resolve();
          }
        },
      });
    });

    await consumer.disconnect();

    return {
      success: true,
      data: messages,
      meta: { consumed: messages.length, topic: params.topic, type: 'trigger' },
    };
  } catch (error: any) {
    return { success: false, error: `Kafka consume failed: ${error.message}` };
  }
}
