// ═══════════════════════════════════════════════════════════════════
// lib/services/awsDynamoDb/schema.ts — Fase 7.1
//
// Schema introspection para AWS DynamoDB. Tres capabilities expuestas:
//
//   · listTables(creds, region?)
//       Lista todas las tablas accesibles en el region. Pagina el
//       ListTablesCommand vía LastEvaluatedTableName hasta agotar.
//
//   · describeTable(creds, tableName, region?)
//       Devuelve KeySchema (HASH/RANGE) + AttributeDefinitions de las
//       keys + indexes (GSI + LSI). Schema "estructural" — NO incluye
//       los atributos de los items (esos viven dentro del item, son
//       dinámicos).
//
//   · sampleAttributes(creds, tableName, region?, sampleSize?)
//       Escanea hasta N items y agrega los attribute names + types
//       observados. Esto es lo que permite el autocomplete del
//       OutboundEditor / InboundEditor — sin esto, DynamoDB sería
//       free-text-only por la naturaleza dinámica de sus items.
//
// Los raw types de DynamoDB se traducen a `awsdynamodb:<X>` para que
// el catalog del adapter (Fase 7.2) los entienda.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';

const DDB = 'awsdynamodb:';

// ────────────────────────────────────────────────────────────────────
// Shapes returned by DynamoDB's API (subset que usamos)
// ────────────────────────────────────────────────────────────────────

export interface AwsDynamoDbTableInfo {
  /** Table name (DynamoDB no expone "id" separado). */
  name: string;
  /** ARN cuando lo conocemos (DescribeTable lo devuelve; ListTables no). */
  arn?: string;
}

export interface AwsDynamoDbKeySchema {
  /** Attribute name del partition key (HASH). Always present. */
  hashKey:    string;
  /** Attribute name del sort key (RANGE). Optional — only for composite tables. */
  rangeKey?:  string;
  /** Type del HASH key — uno de 'S' | 'N' | 'B'. */
  hashType:   'S' | 'N' | 'B';
  /** Type del RANGE key (cuando aplica). */
  rangeType?: 'S' | 'N' | 'B';
}

export interface AwsDynamoDbIndex {
  /** Index name. */
  name: string;
  type: 'GSI' | 'LSI';
  /** Key attribute names del index. */
  hashKey:   string;
  rangeKey?: string;
  /** Projection mode — KEYS_ONLY, INCLUDE, ALL. */
  projection?: 'KEYS_ONLY' | 'INCLUDE' | 'ALL';
}

export interface AwsDynamoDbTableSchema {
  /** Table name. */
  name:    string;
  /** ARN — único id estable de la tabla. */
  arn:     string;
  /** Aproximado del item count (DynamoDB lo actualiza ~6h). */
  itemCount?: number;
  /** Status de la tabla — útil para el wizard rechazar tables CREATING/DELETING. */
  status:  string;
  keySchema: AwsDynamoDbKeySchema;
  /** GSI + LSI combinados. */
  indexes:  AwsDynamoDbIndex[];
}

export interface AwsDynamoDbFieldInfo {
  /** Attribute name observed en los sample items. */
  name: string;
  /** Raw DynamoDB type ('S', 'N', 'B', 'BOOL', 'NULL', 'L', 'M', 'SS', 'NS', 'BS'). */
  type: DynamoDbAttributeType;
  /** Namespaced key — ej. 'awsdynamodb:string'. */
  nativeType: string;
  /** ¿Es part del key schema? Marcado para que el UI lo trate especial. */
  isKey: boolean;
  /** En cuántos sampled items se observó este attribute (sparse vs siempre presente). */
  occurrences: number;
}

export type DynamoDbAttributeType =
  | 'S' | 'N' | 'B'
  | 'BOOL' | 'NULL'
  | 'L' | 'M'
  | 'SS' | 'NS' | 'BS';

// ────────────────────────────────────────────────────────────────────
// Type translation — DynamoDB → namespaced native key
// ────────────────────────────────────────────────────────────────────
//
// Convención: el catalog del adapter usa `awsdynamodb:<lowercase>` como
// key. Este helper centraliza el mapping para que schema.ts y el
// adapter lo compartan vía single source of truth.

export function dynamoTypeToNativeKey(t: DynamoDbAttributeType): string {
  switch (t) {
    case 'S':    return `${DDB}string`;
    case 'N':    return `${DDB}number`;
    case 'B':    return `${DDB}binary`;
    case 'BOOL': return `${DDB}boolean`;
    case 'NULL': return `${DDB}null`;
    case 'L':    return `${DDB}list`;
    case 'M':    return `${DDB}map`;
    case 'SS':   return `${DDB}stringSet`;
    case 'NS':   return `${DDB}numberSet`;
    case 'BS':   return `${DDB}binarySet`;
  }
}

/**
 * Inferir el type discriminator de un valor en formato DynamoDB.
 *   { "S": "abc" }      → 'S'
 *   { "N": "42" }       → 'N'
 *   { "L": [...] }      → 'L'
 *   { "M": { ... } }    → 'M'
 *   { "SS": [...] }     → 'SS'
 *   etc.
 *
 * Devuelve `null` si el value no tiene un discriminator reconocible —
 * raros casos defensivos (item con attribute en formato non-canonical).
 */
export function discriminatorOf(attrValue: unknown): DynamoDbAttributeType | null {
  if (!attrValue || typeof attrValue !== 'object') return null;
  const obj = attrValue as Record<string, unknown>;
  for (const t of ['S', 'N', 'B', 'BOOL', 'NULL', 'L', 'M', 'SS', 'NS', 'BS'] as const) {
    if (Object.prototype.hasOwnProperty.call(obj, t)) return t;
  }
  return null;
}

// ────────────────────────────────────────────────────────────────────
// SDK lazy loader — copy del executor (mantener single source para evitar
// double-loading y race del module cache)
// ────────────────────────────────────────────────────────────────────

let _sdk: any = null;

async function loadSdk(): Promise<any> {
  if (_sdk) return _sdk;
  try {
    _sdk = await import('@aws-sdk/client-dynamodb');
    return _sdk;
  } catch {
    throw new Error('AWS SDK not installed. Run: npm install @aws-sdk/client-dynamodb');
  }
}

function buildClient(ClientClass: any, creds: ServiceCredentials, regionOverride?: string): any {
  return new ClientClass({
    credentials: {
      accessKeyId:     creds.accessKeyId     || '',
      secretAccessKey: creds.secretAccessKey || '',
      ...(creds.sessionToken && { sessionToken: creds.sessionToken }),
    },
    region: regionOverride || creds.region || 'us-east-1',
  });
}

// ────────────────────────────────────────────────────────────────────
// Public helpers
// ────────────────────────────────────────────────────────────────────

/**
 * Lista todas las tables del region. ListTablesCommand devuelve hasta
 * 100 names por página; loopeamos vía LastEvaluatedTableName con cap
 * defensivo de 200 páginas (= 20.000 tables — ningún workspace real).
 */
export async function listTables(
  creds: ServiceCredentials,
  region?: string,
): Promise<AwsDynamoDbTableInfo[]> {
  const sdk = await loadSdk();
  const client = buildClient(sdk.DynamoDBClient, creds, region);

  const all: AwsDynamoDbTableInfo[] = [];
  let lastTable: string | undefined;
  const MAX_PAGES = 200;

  for (let page = 0; page < MAX_PAGES; page++) {
    const input: any = { Limit: 100 };
    if (lastTable) input.ExclusiveStartTableName = lastTable;

    const res = await client.send(new sdk.ListTablesCommand(input));
    const names: string[] = res.TableNames ?? [];
    for (const name of names) all.push({ name });

    lastTable = res.LastEvaluatedTableName;
    if (!lastTable) break;
  }

  return all;
}

/**
 * Describe una table — key schema, indexes, ARN, status. Es la única
 * fuente de verdad sobre la "shape estructural" de la tabla. Los
 * atributos no-key son dinámicos por item — usar `sampleAttributes`.
 */
export async function describeTable(
  creds: ServiceCredentials,
  tableName: string,
  region?: string,
): Promise<AwsDynamoDbTableSchema> {
  const sdk = await loadSdk();
  const client = buildClient(sdk.DynamoDBClient, creds, region);

  const res = await client.send(new sdk.DescribeTableCommand({ TableName: tableName }));
  const t = res.Table;
  if (!t) {
    throw new Error(`DynamoDB DescribeTable: empty response for ${tableName}`);
  }

  const keySchema: { AttributeName: string; KeyType: 'HASH' | 'RANGE' }[] = t.KeySchema ?? [];
  const attrDefs: { AttributeName: string; AttributeType: 'S' | 'N' | 'B' }[] =
    t.AttributeDefinitions ?? [];

  const hashKeyEntry  = keySchema.find((k) => k.KeyType === 'HASH');
  const rangeKeyEntry = keySchema.find((k) => k.KeyType === 'RANGE');

  if (!hashKeyEntry) {
    throw new Error(`DynamoDB DescribeTable: ${tableName} has no HASH key (corrupt response)`);
  }

  const hashAttr  = attrDefs.find((a) => a.AttributeName === hashKeyEntry.AttributeName);
  const rangeAttr = rangeKeyEntry
    ? attrDefs.find((a) => a.AttributeName === rangeKeyEntry.AttributeName)
    : undefined;

  // Indexes: GSI + LSI combinados
  const gsis = (t.GlobalSecondaryIndexes ?? []).map((idx: any): AwsDynamoDbIndex =>
    indexFromAws(idx, 'GSI'));
  const lsis = (t.LocalSecondaryIndexes  ?? []).map((idx: any): AwsDynamoDbIndex =>
    indexFromAws(idx, 'LSI'));

  return {
    name:      tableName,
    arn:       t.TableArn ?? '',
    itemCount: t.ItemCount,
    status:    t.TableStatus ?? 'UNKNOWN',
    keySchema: {
      hashKey:   hashKeyEntry.AttributeName,
      rangeKey:  rangeKeyEntry?.AttributeName,
      hashType:  hashAttr?.AttributeType  ?? 'S',
      rangeType: rangeAttr?.AttributeType,
    },
    indexes: [...gsis, ...lsis],
  };
}

function indexFromAws(idx: any, type: 'GSI' | 'LSI'): AwsDynamoDbIndex {
  const ks: { AttributeName: string; KeyType: 'HASH' | 'RANGE' }[] = idx.KeySchema ?? [];
  const hash  = ks.find((k) => k.KeyType === 'HASH');
  const range = ks.find((k) => k.KeyType === 'RANGE');
  return {
    name:       idx.IndexName ?? '',
    type,
    hashKey:    hash?.AttributeName  ?? '',
    rangeKey:   range?.AttributeName,
    projection: idx.Projection?.ProjectionType,
  };
}

/**
 * Escanea hasta `sampleSize` items y agrega los attribute names + types
 * observados. Para cada attribute, registra el primer type encontrado
 * y cuántas veces apareció (sparse vs siempre presente).
 *
 * Tradeoffs:
 *   · Scan barato: usa `Limit` para no traer toda la tabla.
 *   · Si la tabla está vacía → devuelve [] (caller debe usar describeTable
 *     para obtener al menos las keys).
 *   · Si dos items tienen el mismo attribute con tipos distintos
 *     (caso raro pero válido en DynamoDB), se queda con el primero
 *     visto. La realidad es que las tablas bien diseñadas no tienen
 *     polymorphic attributes.
 *   · No usa retryFetch — la AWS SDK ya tiene `retryMode: 'standard'`
 *     built-in (ver lib/executors/utils/rate-limit.ts:13-17).
 */
export async function sampleAttributes(
  creds: ServiceCredentials,
  tableName: string,
  region?: string,
  sampleSize: number = 50,
): Promise<AwsDynamoDbFieldInfo[]> {
  if (sampleSize < 1) return [];

  const sdk = await loadSdk();
  const client = buildClient(sdk.DynamoDBClient, creds, region);

  // Sample con Scan + Limit. No usamos pagination — un solo round trip
  // basta para inferir el shape. Tables grandes con shape consistente
  // se cubren con sampleSize=50 sin problema; tables polymorphic
  // requieren un sample mayor (futuro: callers pasan sampleSize=200+).
  const res = await client.send(new sdk.ScanCommand({
    TableName: tableName,
    Limit:     Math.min(1000, Math.max(1, sampleSize)),
  }));

  const items: any[] = res.Items ?? [];
  if (items.length === 0) return [];

  // Aggregate: name → { type (first seen), count }.
  const seen = new Map<string, { type: DynamoDbAttributeType; count: number }>();
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    for (const [attrName, attrVal] of Object.entries(item)) {
      const existing = seen.get(attrName);
      if (existing) {
        existing.count++;
        continue;
      }
      const t = discriminatorOf(attrVal);
      if (!t) continue;
      seen.set(attrName, { type: t, count: 1 });
    }
  }

  // Resolver isKey con un describeTable call para marcar PK/SK fields.
  // Caller puede saltarse este pase si solo quiere los names crudos.
  let keyNames = new Set<string>();
  try {
    const schema = await describeTable(creds, tableName, region);
    keyNames.add(schema.keySchema.hashKey);
    if (schema.keySchema.rangeKey) keyNames.add(schema.keySchema.rangeKey);
  } catch {
    // Best-effort — sample sin marcar keys aún funciona.
  }

  const out: AwsDynamoDbFieldInfo[] = [];
  for (const [name, { type, count }] of seen) {
    out.push({
      name,
      type,
      nativeType:  dynamoTypeToNativeKey(type),
      isKey:       keyNames.has(name),
      occurrences: count,
    });
  }

  // Order: keys first, then alphabetical.
  out.sort((a, b) => {
    if (a.isKey !== b.isKey) return a.isKey ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return out;
}
