// lib/executors/services/redis.executor.ts
// ============================================================================
// Redis Executor — get, set, delete, incr, keys, push, pop, publish, info, llen
// Requires: npm install ioredis
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const redisExecutor: ServiceExecutor = {
  name: 'Redis',

  supportedOperations: [
    ':delete', ':get', ':incr', ':info', ':keys', ':llen', ':pop', ':publish', ':push', ':set',
  ],

  // Fase 8.7 — Redis es infra volátil (cache/KV/pub-sub). Ninguna operation
  // tiene afinidad ontológica ni necesita mapping $step-scoped — los params
  // los resuelve el canvas worker antes de invocar. `governed` los cubre
  // todos como policy envelope (audit + versioning + submission + chains).
  supportedContracts: ['governed'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { operation, parameters, credentials } = request;

    switch (operation) {
      case 'delete':  return await redisDelete(parameters, credentials);
      case 'get':     return await redisGet(parameters, credentials);
      case 'incr':    return await redisIncr(parameters, credentials);
      case 'info':    return await redisInfo(credentials);
      case 'keys':    return await redisKeys(parameters, credentials);
      case 'llen':    return await redisLlen(parameters, credentials);
      case 'pop':     return await redisPop(parameters, credentials);
      case 'publish': return await redisPublish(parameters, credentials);
      case 'push':    return await redisPush(parameters, credentials);
      case 'set':     return await redisSet(parameters, credentials);
      default:
        return { success: false, error: `Redis: unsupported operation "${operation}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const client = await getClient(credentials);
      await client.ping();
      await client.quit();
      return { success: true };
    } catch (error: any) {
      return { success: false, error: `Redis connection failed: ${error.message}` };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

async function getClient(creds: ResolvedCredentials): Promise<any> {
  const Redis = (await import('ioredis')).default;

  const config: any = {
    host: creds.host || 'localhost',
    port: parseInt(creds.port as string) || 6379,
    db: parseInt(creds.database as string) || 0,
  };

  if (creds.password) config.password = creds.password;
  if (creds.tls || creds.ssl) config.tls = {};

  return new Redis(config);
}

async function withClient<T>(creds: ResolvedCredentials, fn: (client: any) => Promise<T>): Promise<ExecuteResponse> {
  let client: any;
  try {
    client = await getClient(creds);
    const result = await fn(client);
    await client.quit();
    return { success: true, data: result as any };
  } catch (error: any) {
    if (client) try { await client.quit(); } catch {}
    return { success: false, error: `Redis error: ${error.message}` };
  }
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function redisDelete(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.key) return { success: false, error: 'key is required' };
  return withClient(creds, async (client) => {
    const deleted = await client.del(params.key);
    return { deleted };
  });
}

async function redisGet(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.key) return { success: false, error: 'key is required' };

  return withClient(creds, async (client) => {
    let keyType = params.keyType || 'automatic';

    if (keyType === 'automatic') {
      keyType = await client.type(params.key);
    }

    let value: any;
    switch (keyType) {
      case 'hash':
        value = await client.hgetall(params.key);
        break;
      case 'list':
        value = await client.lrange(params.key, 0, -1);
        break;
      case 'sets':
      case 'set':
        value = await client.smembers(params.key);
        break;
      default:
        value = await client.get(params.key);
        // Try JSON parse
        if (value) {
          try { value = JSON.parse(value); } catch {}
        }
    }

    const propertyName = params.propertyName || 'propertyName';
    return { [propertyName]: value };
  });
}

async function redisIncr(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.key) return { success: false, error: 'key is required' };

  return withClient(creds, async (client) => {
    const newValue = await client.incr(params.key);
    if (params.expire && params.ttl) {
      await client.expire(params.key, params.ttl);
    }
    return { key: params.key, value: newValue };
  });
}

async function redisInfo(creds: ResolvedCredentials): Promise<ExecuteResponse> {
  return withClient(creds, async (client) => {
    const info = await client.info();
    return { info };
  });
}

async function redisKeys(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.keyPattern) return { success: false, error: 'keyPattern is required' };

  return withClient(creds, async (client) => {
    const keys = await client.keys(params.keyPattern);

    if (params.getValues && keys.length > 0) {
      const results: any[] = [];
      for (const key of keys) {
        const type = await client.type(key);
        let value: any;
        switch (type) {
          case 'string': value = await client.get(key); break;
          case 'hash':   value = await client.hgetall(key); break;
          case 'list':   value = await client.lrange(key, 0, -1); break;
          case 'set':    value = await client.smembers(key); break;
          default:       value = null;
        }
        results.push({ key, type, value });
      }
      return results;
    }

    return keys;
  });
}

async function redisLlen(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.list) return { success: false, error: 'list name is required' };
  return withClient(creds, async (client) => {
    const length = await client.llen(params.list);
    return { list: params.list, length };
  });
}

async function redisPop(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.list) return { success: false, error: 'list name is required' };

  return withClient(creds, async (client) => {
    const value = params.tail
      ? await client.rpop(params.list)
      : await client.lpop(params.list);

    let parsed = value;
    if (value) { try { parsed = JSON.parse(value); } catch {} }

    const propertyName = params.propertyName || 'propertyName';
    return { [propertyName]: parsed };
  });
}

async function redisPublish(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.channel) return { success: false, error: 'channel is required' };
  if (!params.messageData) return { success: false, error: 'messageData is required' };

  return withClient(creds, async (client) => {
    const receivers = await client.publish(params.channel, params.messageData);
    return { channel: params.channel, receivers };
  });
}

async function redisPush(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.list) return { success: false, error: 'list name is required' };
  if (!params.messageData) return { success: false, error: 'messageData is required' };

  return withClient(creds, async (client) => {
    const length = params.tail
      ? await client.rpush(params.list, params.messageData)
      : await client.lpush(params.list, params.messageData);
    return { list: params.list, length };
  });
}

async function redisSet(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.key) return { success: false, error: 'key is required' };

  return withClient(creds, async (client) => {
    let keyType = params.keyType || 'automatic';
    const value = params.value || '';

    if (keyType === 'automatic') {
      try {
        const parsed = JSON.parse(value);
        if (Array.isArray(parsed)) keyType = 'list';
        else if (typeof parsed === 'object' && parsed !== null) keyType = 'hash';
        else keyType = 'string';
      } catch {
        keyType = 'string';
      }
    }

    switch (keyType) {
      case 'hash': {
        const obj = typeof value === 'string' ? JSON.parse(value) : value;
        await client.del(params.key);
        await client.hset(params.key, obj);
        break;
      }
      case 'list': {
        const arr = typeof value === 'string' ? JSON.parse(value) : value;
        await client.del(params.key);
        if (Array.isArray(arr) && arr.length > 0) await client.rpush(params.key, ...arr.map(String));
        break;
      }
      case 'sets': {
        const arr = typeof value === 'string' ? JSON.parse(value) : value;
        await client.del(params.key);
        if (Array.isArray(arr) && arr.length > 0) await client.sadd(params.key, ...arr.map(String));
        break;
      }
      default:
        await client.set(params.key, typeof value === 'string' ? value : JSON.stringify(value));
    }

    if (params.expire && params.ttl) {
      await client.expire(params.key, params.ttl);
    }

    return { key: params.key, set: true };
  });
}
