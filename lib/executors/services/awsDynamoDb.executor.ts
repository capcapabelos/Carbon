// lib/executors/services/awsDynamoDb.executor.ts
// ============================================================================
// AWS DynamoDB Executor — items via AWS SDK
// Install: npm install @aws-sdk/client-dynamodb @aws-sdk/util-dynamodb
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials, StreamBatch } from '../types';

// Safety net for the streaming path — 100k pages × default 1000 items
// = ~100M items before we bail out.  Guards against runaway tokens.
const MAX_STREAM_PAGES = 100_000;

export const awsDynamoDbExecutor: ServiceExecutor = {
  name: 'AWS DynamoDB',

  supportedOperations: [
    'item:delete',
    'item:get',
    'item:getAll',
    'item:upsert',
  ],

  // Fase 8.8 — DynamoDB recalibrado bajo el mantra "elevar requiere
  // valor incremental dominante". Reverso del análisis previo:
  //   · Single-table app pattern (Storely as DB owner) — niche real
  //     (decenas de empresas, no miles). Composable con governed.
  //   · IoT ingestion read-side — único caso pivote dominante:
  //     scan/query masiva del bucket de events para enriquecer OT
  //     `SensorReading` con readings del día. Empresas IoT en GCP/AWS
  //     stack lo usan como pattern canónico.
  // Veredicto: solo inbound del getAll pasa el filtro estricto.
  supportedContracts: ['governed', 'inbound'],

  defaultContractPerOperation: {
    'item:getAll':  'inbound',  // IoT ingestion sync batch — único caso pivote dominante
    'item:get':     'governed', // hidratar OT individual es niche, composable
    'item:upsert':  'governed', // single-table app pattern es niche
    'item:delete':  'governed', // archive de items es niche, governed cubre
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'item:delete':  return await deleteItem(parameters, credentials);
      case 'item:get':     return await getItem(parameters, credentials);
      case 'item:getAll':  return await getAllItems(parameters, credentials);
      case 'item:upsert':  return await upsertItem(parameters, credentials);
      default:
        return { success: false, error: `DynamoDB: unsupported operation "${opKey}"` };
    }
  },

  /**
   * Streaming contract — paginates `item:getAll` via DynamoDB's
   * native `LastEvaluatedKey` → `ExclusiveStartKey` tokens.  Works
   * for both Scan (default) and Query (when a keyConditionExpression
   * is present).  Honors AbortSignal through the SDK's abortSignal
   * middleware.
   *
   * `total` is always `null` — DynamoDB has no cheap count primitive
   * (Select=COUNT still reads every item, and DescribeTable's
   * ItemCount is the whole table even when a filter narrows it).
   */
  async *streamBatches(request: ExecuteRequest, opts) {
    const { resource, operation, parameters, credentials } = request;
    if (resource !== 'item' || operation !== 'getAll') {
      throw new Error(`DynamoDB streamBatches supports only item:getAll, got ${resource}:${operation}`);
    }
    if (!parameters.tableName) throw new Error('tableName is required');

    const sdk = await loadSdk();
    if (!sdk) throw new Error('Run: npm install @aws-sdk/client-dynamodb');

    const client = buildClient(sdk.DynamoDBClient, credentials);
    const useScan = parameters.scan !== false;
    const CommandClass = useScan ? sdk.ScanCommand : sdk.QueryCommand;

    const baseInput: any = {
      TableName: parameters.tableName,
      Limit: Math.max(1, opts.pageSize),
    };

    if (parameters.select) baseInput.Select = parameters.select;

    const eav = buildExpressionAttributeValues(parameters.eavUi);
    if (eav) baseInput.ExpressionAttributeValues = eav;

    const options = parameters.options || {};
    if (options.indexName) baseInput.IndexName = options.indexName;
    if (options.projectionExpression) baseInput.ProjectionExpression = options.projectionExpression;

    if (useScan) {
      if (parameters.filterExpression) baseInput.FilterExpression = parameters.filterExpression;
    } else {
      if (!parameters.keyConditionExpression) {
        throw new Error('keyConditionExpression is required for Query');
      }
      baseInput.KeyConditionExpression = parameters.keyConditionExpression;
    }

    let lastKey: any;
    let pageIndex = 0;

    while (pageIndex < MAX_STREAM_PAGES) {
      if (opts.signal?.aborted) return;

      const input = { ...baseInput, ...(lastKey ? { ExclusiveStartKey: lastKey } : {}) };
      const data = await client.send(new CommandClass(input), { abortSignal: opts.signal });

      const rawItems: any[] = data.Items || [];
      const items = parameters.simple !== false ? rawItems.map(simplifyItem) : rawItems;

      lastKey = data.LastEvaluatedKey;
      const hasMore = Boolean(lastKey);

      const batch: StreamBatch = { items, pageIndex, total: null, hasMore };
      yield batch;

      if (!hasMore) return;
      pageIndex += 1;
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const sdk = await loadSdk();
      if (!sdk) return { success: false, error: 'Run: npm install @aws-sdk/client-dynamodb' };

      const client = buildClient(sdk.DynamoDBClient, credentials);
      await client.send(new sdk.ListTablesCommand({ Limit: 1 }));
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// SDK LOADER
// ============================================================================

let _sdk: any = null;
let _util: any = null;

async function loadSdk(): Promise<any> {
  if (_sdk) return _sdk;
  try {
    _sdk = await import('@aws-sdk/client-dynamodb');
    return _sdk;
  } catch {
    return null;
  }
}

async function loadUtil(): Promise<any> {
  if (_util) return _util;
  try {
    _util = await import('@aws-sdk/util-dynamodb');
    return _util;
  } catch {
    return null;
  }
}

function buildClient(ClientClass: any, creds: ResolvedCredentials): any {
  return new ClientClass({
    credentials: {
      accessKeyId: creds.accessKeyId || '',
      secretAccessKey: creds.secretAccessKey || '',
      ...(creds.sessionToken && { sessionToken: creds.sessionToken }),
    },
    region: creds.region || 'us-east-1',
  });
}

// ============================================================================
// HELPERS
// ============================================================================

function buildKeyFromUi(keysUi: any): Record<string, any> {
  const key: Record<string, any> = {};
  const keyValues = keysUi?.keyValues || [];
  for (const kv of keyValues) {
    if (!kv.key) continue;
    key[kv.key] = { [kv.type || 'S']: String(kv.value) };
  }
  return key;
}

function buildExpressionAttributeValues(eavUi: any): Record<string, any> | undefined {
  const eavValues = eavUi?.eavValues || [];
  if (eavValues.length === 0) return undefined;

  const eav: Record<string, any> = {};
  for (const av of eavValues) {
    if (!av.key) continue;
    const attrKey = av.key.startsWith(':') ? av.key : `:${av.key}`;
    if (av.type === 'BOOL') {
      eav[attrKey] = { BOOL: av.value === 'true' || av.value === true };
    } else {
      eav[attrKey] = { [av.type || 'S']: String(av.value) };
    }
  }
  return Object.keys(eav).length > 0 ? eav : undefined;
}

/**
 * Simplify DynamoDB item by stripping type descriptors.
 * { "id": { "S": "123" } } → { "id": "123" }
 */
function simplifyItem(item: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [key, val] of Object.entries(item)) {
    if (val && typeof val === 'object') {
      if ('S' in val) result[key] = val.S;
      else if ('N' in val) result[key] = Number(val.N);
      else if ('BOOL' in val) result[key] = val.BOOL;
      else if ('NULL' in val) result[key] = null;
      else if ('L' in val) result[key] = val.L.map((v: any) => simplifyItem({ _: v })._ );
      else if ('M' in val) result[key] = simplifyItem(val.M);
      else if ('SS' in val) result[key] = val.SS;
      else if ('NS' in val) result[key] = val.NS.map(Number);
      else if ('B' in val) result[key] = val.B;
      else if ('BS' in val) result[key] = val.BS;
      else result[key] = val;
    } else {
      result[key] = val;
    }
  }
  return result;
}

/**
 * Convert a plain JS object to DynamoDB attribute format.
 * { "id": "123", "count": 5 } → { "id": { "S": "123" }, "count": { "N": "5" } }
 */
function marshalItem(item: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [key, val] of Object.entries(item)) {
    if (val === null || val === undefined) {
      result[key] = { NULL: true };
    } else if (typeof val === 'string') {
      result[key] = { S: val };
    } else if (typeof val === 'number') {
      result[key] = { N: String(val) };
    } else if (typeof val === 'boolean') {
      result[key] = { BOOL: val };
    } else if (Array.isArray(val)) {
      result[key] = { L: val.map(v => marshalItem({ _: v })._ ) };
    } else if (typeof val === 'object') {
      // Check if already in DynamoDB format (has S, N, BOOL, etc.)
      if ('S' in val || 'N' in val || 'BOOL' in val || 'NULL' in val || 'L' in val || 'M' in val) {
        result[key] = val;
      } else {
        result[key] = { M: marshalItem(val) };
      }
    } else {
      result[key] = { S: String(val) };
    }
  }
  return result;
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function getItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.tableName) return { success: false, error: 'tableName is required' };

  const sdk = await loadSdk();
  if (!sdk) return { success: false, error: 'Run: npm install @aws-sdk/client-dynamodb' };

  const client = buildClient(sdk.DynamoDBClient, creds);
  const key = buildKeyFromUi(params.keysUi);
  if (Object.keys(key).length === 0) return { success: false, error: 'At least one key is required' };

  const input: any = {
    TableName: params.tableName,
    Key: key,
  };

  // Select
  if (params.select) input.Select = params.select;

  // Additional fields
  const additional = params.additionalFields || {};
  if (additional.readType === 'stronglyConsistentRead') input.ConsistentRead = true;
  if (additional.projectionExpression) input.ProjectionExpression = additional.projectionExpression;

  try {
    const data = await client.send(new sdk.GetItemCommand(input));
    const item = data.Item || {};
    const result = params.simple !== false ? simplifyItem(item) : item;

    return { success: true, data: result };
  } catch (error: any) {
    return { success: false, error: `DynamoDB GetItem: ${error.name || ''} ${error.message}` };
  }
}

async function getAllItems(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.tableName) return { success: false, error: 'tableName is required' };

  const sdk = await loadSdk();
  if (!sdk) return { success: false, error: 'Run: npm install @aws-sdk/client-dynamodb' };

  const client = buildClient(sdk.DynamoDBClient, creds);
  const useScan = params.scan !== false;
  const limit = params.returnAll ? undefined : (params.limit || 50);

  const input: any = { TableName: params.tableName };

  if (params.select) input.Select = params.select;

  // Expression attribute values
  const eav = buildExpressionAttributeValues(params.eavUi);
  if (eav) input.ExpressionAttributeValues = eav;

  // Options
  const options = params.options || {};
  if (options.indexName) input.IndexName = options.indexName;
  if (options.projectionExpression) input.ProjectionExpression = options.projectionExpression;

  if (useScan) {
    if (params.filterExpression) input.FilterExpression = params.filterExpression;
    if (limit && !params.returnAll) input.Limit = limit;
  } else {
    if (!params.keyConditionExpression) return { success: false, error: 'keyConditionExpression is required for Query' };
    input.KeyConditionExpression = params.keyConditionExpression;
    if (limit && !params.returnAll) input.Limit = limit;
  }

  try {
    const allItems: any[] = [];
    let lastKey: any = undefined;
    let pages = 0;
    const CommandClass = useScan ? sdk.ScanCommand : sdk.QueryCommand;

    do {
      if (lastKey) input.ExclusiveStartKey = lastKey;

      const data = await client.send(new CommandClass(input));
      const items = data.Items || [];
      allItems.push(...items);

      lastKey = data.LastEvaluatedKey;
      pages++;

      // Stop if we have enough and not returnAll
      if (!params.returnAll && allItems.length >= (limit || 50)) {
        lastKey = undefined;
      }
    } while (lastKey && pages < 100);

    const simplified = params.simple !== false
      ? allItems.map(simplifyItem)
      : allItems;

    const trimmed = params.returnAll ? simplified : simplified.slice(0, limit);

    return {
      success: true,
      data: trimmed,
      meta: { totalItems: trimmed.length, pages, scanned: allItems.length },
    };
  } catch (error: any) {
    return { success: false, error: `DynamoDB ${useScan ? 'Scan' : 'Query'}: ${error.name || ''} ${error.message}` };
  }
}

async function upsertItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.tableName) return { success: false, error: 'tableName is required' };

  const sdk = await loadSdk();
  if (!sdk) return { success: false, error: 'Run: npm install @aws-sdk/client-dynamodb' };

  const client = buildClient(sdk.DynamoDBClient, creds);

  // Build item from params
  let item: Record<string, any>;

  if (params.dataToSend === 'defineBelow') {
    item = {};
    const fieldValues = params.fieldsUi?.fieldValues || [];
    for (const fv of fieldValues) {
      if (fv.fieldId) item[fv.fieldId] = fv.fieldValue;
    }
  } else {
    // autoMapInputData — use all params except control fields
    item = { ...params };
    const controlFields = ['tableName', 'dataToSend', 'inputsToIgnore', 'fieldsUi', 'additionalFields', 'resource', 'operation'];
    for (const cf of controlFields) delete item[cf];

    // Remove ignored fields
    if (params.inputsToIgnore) {
      const ignoreList = params.inputsToIgnore.split(',').map((s: string) => s.trim());
      for (const ig of ignoreList) delete item[ig];
    }
  }

  const marshaledItem = marshalItem(item);

  const input: any = {
    TableName: params.tableName,
    Item: marshaledItem,
  };

  const additional = params.additionalFields || {};
  if (additional.conditionExpression) input.ConditionExpression = additional.conditionExpression;

  try {
    await client.send(new sdk.PutItemCommand(input));
    return { success: true, data: { item: params.simple !== false ? item : marshaledItem } };
  } catch (error: any) {
    return { success: false, error: `DynamoDB PutItem: ${error.name || ''} ${error.message}` };
  }
}

async function deleteItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.tableName) return { success: false, error: 'tableName is required' };

  const sdk = await loadSdk();
  if (!sdk) return { success: false, error: 'Run: npm install @aws-sdk/client-dynamodb' };

  const client = buildClient(sdk.DynamoDBClient, creds);
  const key = buildKeyFromUi(params.keysUi);
  if (Object.keys(key).length === 0) return { success: false, error: 'At least one key is required' };

  const input: any = {
    TableName: params.tableName,
    Key: key,
    ReturnValues: params.returnValues || 'NONE',
  };

  const additional = params.additionalFields || {};
  if (additional.conditionExpression) input.ConditionExpression = additional.conditionExpression;

  try {
    const data = await client.send(new sdk.DeleteItemCommand(input));
    const result: any = { deleted: true };

    if (data.Attributes && params.returnValues === 'ALL_OLD') {
      result.oldItem = params.simple !== false ? simplifyItem(data.Attributes) : data.Attributes;
    }

    return { success: true, data: result };
  } catch (error: any) {
    return { success: false, error: `DynamoDB DeleteItem: ${error.name || ''} ${error.message}` };
  }
}
