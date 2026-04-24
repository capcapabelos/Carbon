// lib/executors/services/mongodb.executor.ts
// ============================================================================
// MongoDB Executor — find, insert, update, delete, aggregate, search indexes
// Uses MongoDB Data API (Atlas) or direct connection via mongodb driver
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const mongodbExecutor: ServiceExecutor = {
  name: 'MongoDB',

  supportedOperations: [
    ':aggregate', ':createSearchIndex', ':delete', ':dropSearchIndex',
    ':find', ':findOneAndReplace', ':findOneAndUpdate',
    ':insert', ':listSearchIndexes', ':update', ':updateSearchIndex',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // Reads
    ':find':      'inbound',
    ':aggregate': 'inbound',

    // Write-and-return (reciprocal nativo de MongoDB; returnDocument: 'after')
    ':findOneAndUpdate':  'reciprocal',
    ':findOneAndReplace': 'reciprocal',

    // Writes (OT-driven, response thin)
    ':insert': 'outbound',
    ':update': 'outbound',
    ':delete': 'outbound',

    // Search index admin
    ':createSearchIndex': 'governed',
    ':dropSearchIndex':   'governed',
    ':listSearchIndexes': 'governed',
    ':updateSearchIndex': 'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { operation, parameters, credentials } = request;

    switch (operation) {
      case 'aggregate':          return await mongoAggregate(parameters, credentials);
      case 'find':               return await mongoFind(parameters, credentials);
      case 'insert':             return await mongoInsert(parameters, credentials);
      case 'update':             return await mongoUpdate(parameters, credentials);
      case 'delete':             return await mongoDelete(parameters, credentials);
      case 'findOneAndReplace':  return await mongoFindOneAndReplace(parameters, credentials);
      case 'findOneAndUpdate':   return await mongoFindOneAndUpdate(parameters, credentials);
      case 'createSearchIndex':  return await mongoCreateSearchIndex(parameters, credentials);
      case 'dropSearchIndex':    return await mongoDropSearchIndex(parameters, credentials);
      case 'listSearchIndexes':  return await mongoListSearchIndexes(parameters, credentials);
      case 'updateSearchIndex':  return await mongoUpdateSearchIndex(parameters, credentials);
      default:
        return { success: false, error: `MongoDB: unsupported operation "${operation}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    let client: any;
    try {
      client = await getClient(credentials);
      const db = client.db(credentials.database || 'test');
      await db.command({ ping: 1 });
      await client.close();
      return { success: true };
    } catch (error: any) {
      if (client) try { await client.close(); } catch {}
      return { success: false, error: `MongoDB connection failed: ${error.message}` };
    }
  },
};

// ============================================================================
// CLIENT HELPER
// ============================================================================

async function getClient(creds: ResolvedCredentials): Promise<any> {
  const { MongoClient } = await import('mongodb');

  let connectionString: string;
  if (creds.configurationType === 'values') {
    const user = creds.user ? encodeURIComponent(creds.user) : '';
    const pass = creds.password ? encodeURIComponent(creds.password) : '';
    const host = creds.host || 'localhost';
    const port = creds.port || 27017;
    const auth = user ? `${user}:${pass}@` : '';
    connectionString = `mongodb://${auth}${host}:${port}`;
  } else {
    connectionString = creds.connectionString || '';
  }

  const options: any = {};
  if (creds.tls) {
    options.tls = true;
    if (creds.ca) options.tlsCAFile = creds.ca;
    if (creds.cert) options.tlsCertificateKeyFile = creds.cert;
    if (creds.passphrase) options.tlsCertificateKeyFilePassword = creds.passphrase;
  }

  const client = new MongoClient(connectionString, options);
  await client.connect();
  return client;
}

async function withMongo<T>(
  creds: ResolvedCredentials,
  fn: (db: any) => Promise<T>,
): Promise<ExecuteResponse> {
  let client: any;
  try {
    client = await getClient(creds);
    const db = client.db(creds.database || 'test');
    const result = await fn(db);
    await client.close();
    return { success: true, data: result as any };
  } catch (error: any) {
    if (client) try { await client.close(); } catch {}
    return { success: false, error: `MongoDB error: ${error.message}` };
  }
}

function parseJson(value: any, fallback: any = {}): any {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function mongoAggregate(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.collection) return { success: false, error: 'collection is required' };
  const pipeline = parseJson(params.query, []);

  return withMongo(creds, async (db) => {
    const col = db.collection(params.collection);
    return await col.aggregate(Array.isArray(pipeline) ? pipeline : [pipeline]).toArray();
  });
}

async function mongoFind(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.collection) return { success: false, error: 'collection is required' };
  const query = parseJson(params.query, {});
  const options = params.options || {};

  return withMongo(creds, async (db) => {
    const col = db.collection(params.collection);
    let cursor = col.find(query);

    if (options.sort) cursor = cursor.sort(parseJson(options.sort, {}));
    if (options.projection) cursor = cursor.project(parseJson(options.projection, {}));
    if (options.skip) cursor = cursor.skip(Number(options.skip));
    if (options.limit) cursor = cursor.limit(Number(options.limit));

    return await cursor.toArray();
  });
}

async function mongoInsert(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.collection) return { success: false, error: 'collection is required' };

  return withMongo(creds, async (db) => {
    const col = db.collection(params.collection);
    // Accept either fields (comma-separated field names with values from params)
    // or direct document(s) in the parameters
    const docs = params.documents || params.items || [params];
    const result = Array.isArray(docs)
      ? await col.insertMany(docs)
      : await col.insertOne(docs);
    return result;
  });
}

async function mongoUpdate(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.collection) return { success: false, error: 'collection is required' };

  const updateKey = params.updateKey || 'id';

  return withMongo(creds, async (db) => {
    const col = db.collection(params.collection);
    const filter = updateKey === '_id'
      ? { _id: params[updateKey] }
      : { [updateKey]: params[updateKey] };
    const update = { $set: params.updateFields || params };
    const options = { upsert: !!params.upsert };

    const result = await col.updateMany(filter, update, options);
    return { matchedCount: result.matchedCount, modifiedCount: result.modifiedCount, upsertedCount: result.upsertedCount };
  });
}

async function mongoDelete(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.collection) return { success: false, error: 'collection is required' };
  const query = parseJson(params.query, {});

  return withMongo(creds, async (db) => {
    const col = db.collection(params.collection);
    const result = await col.deleteMany(query);
    return { deletedCount: result.deletedCount };
  });
}

async function mongoFindOneAndReplace(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.collection) return { success: false, error: 'collection is required' };
  const updateKey = params.updateKey || 'id';

  return withMongo(creds, async (db) => {
    const col = db.collection(params.collection);
    const filter = { [updateKey]: params[updateKey] };
    const replacement = params.replacement || params;
    const options = { upsert: !!params.upsert, returnDocument: 'after' as const };

    const result = await col.findOneAndReplace(filter, replacement, options);
    return result;
  });
}

async function mongoFindOneAndUpdate(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.collection) return { success: false, error: 'collection is required' };
  const updateKey = params.updateKey || 'id';

  return withMongo(creds, async (db) => {
    const col = db.collection(params.collection);
    const filter = { [updateKey]: params[updateKey] };
    const update = { $set: params.updateFields || params };
    const options = { upsert: !!params.upsert, returnDocument: 'after' as const };

    const result = await col.findOneAndUpdate(filter, update, options);
    return result;
  });
}

async function mongoCreateSearchIndex(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.collection) return { success: false, error: 'collection is required' };
  if (!params.indexNameRequired) return { success: false, error: 'index name is required' };

  const definition = parseJson(params.indexDefinition, {});

  return withMongo(creds, async (db) => {
    const col = db.collection(params.collection);
    const result = await col.createSearchIndex({
      name: params.indexNameRequired,
      type: params.indexType || 'search',
      definition,
    });
    return result;
  });
}

async function mongoDropSearchIndex(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.collection) return { success: false, error: 'collection is required' };
  if (!params.indexNameRequired) return { success: false, error: 'index name is required' };

  return withMongo(creds, async (db) => {
    const col = db.collection(params.collection);
    await col.dropSearchIndex(params.indexNameRequired);
    return { dropped: params.indexNameRequired };
  });
}

async function mongoListSearchIndexes(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.collection) return { success: false, error: 'collection is required' };

  return withMongo(creds, async (db) => {
    const col = db.collection(params.collection);
    const options = params.indexName ? { name: params.indexName } : {};
    return await col.listSearchIndexes(options).toArray();
  });
}

async function mongoUpdateSearchIndex(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.collection) return { success: false, error: 'collection is required' };
  if (!params.indexNameRequired) return { success: false, error: 'index name is required' };

  const definition = parseJson(params.indexDefinition, {});

  return withMongo(creds, async (db) => {
    const col = db.collection(params.collection);
    await col.updateSearchIndex(params.indexNameRequired, definition);
    return { updated: params.indexNameRequired };
  });
}
