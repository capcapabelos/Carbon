// lib/workers/adapters/cloud/s3-source.ts
// ============================================================================
// S3 source helpers — shared by the S3 polling adapter and the discovery route.
// ============================================================================
//
// Mapping model (Foundry-style): a PREFIX (folder) under the bucket = one
// dataset. Every parseable file under that prefix is a partition; their rows
// are concatenated into the dataset. Supported formats: CSV, JSON (array),
// JSONL/NDJSON. Parquet is deferred (no pure-JS reader wired yet).
// ============================================================================

import Papa from 'papaparse';

export interface S3SourceCreds {
  url?: string;
  endpoint?: string;
  region?: string;
  authMethod?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle?: boolean;
  ignoreSSLIssues?: boolean;
}

export interface S3ObjectRef {
  Key: string;
  Size: number;
}

export interface InferredColumn {
  name: string;
  type: string;
  nullable: boolean;
  isPrimaryKey: boolean;
}

const PARSEABLE_EXT = ['.csv', '.json', '.jsonl', '.ndjson'];

export function isParseableKey(key: string): boolean {
  const lower = key.toLowerCase();
  // Skip "folder marker" zero-byte keys and non-data files.
  if (lower.endsWith('/')) return false;
  return PARSEABLE_EXT.some(ext => lower.endsWith(ext));
}

/** Splits a credential URL (s3://bucket/prefix/…) into bucket + base prefix. */
export function parseBucketUrl(url?: string): { bucket: string; prefix: string } {
  const raw = String(url || '').trim().replace(/^s3a?:\/\//i, '').replace(/^\/+/, '');
  if (!raw) return { bucket: '', prefix: '' };
  const slash = raw.indexOf('/');
  if (slash < 0) return { bucket: raw, prefix: '' };
  return { bucket: raw.slice(0, slash), prefix: raw.slice(slash + 1) };
}

export async function loadS3Sdk(): Promise<any> {
  return import('@aws-sdk/client-s3' as string);
}

export function buildS3Client(sdk: any, creds: S3SourceCreds): any {
  const config: any = { region: creds.region || 'us-east-1' };

  let endpoint = (creds.endpoint || '').trim();
  if (endpoint && !/^https?:\/\//i.test(endpoint)) endpoint = `https://${endpoint}`;
  if (endpoint) {
    config.endpoint = endpoint;
    config.forcePathStyle = creds.forcePathStyle ?? true;
  }

  // 'accessKey' → explicit static credentials. 'none' → fall through to the
  // SDK's default provider chain (env / instance role), matching Foundry's
  // "None = use the platform's own identity" semantics.
  if ((creds.authMethod || 'none') === 'accessKey' && creds.accessKeyId) {
    config.credentials = {
      accessKeyId: creds.accessKeyId,
      secretAccessKey: creds.secretAccessKey || '',
    };
  }

  return new sdk.S3Client(config);
}

/** AWS SDK v3 stream → string, resilient across SDK minor versions. */
async function streamToString(body: any): Promise<string> {
  if (!body) return '';
  if (typeof body.transformToString === 'function') {
    return body.transformToString('utf-8');
  }
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<any>) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf-8');
}

/**
 * Lists the immediate "folders" under `basePrefix`, each a candidate dataset.
 * If parseable files sit directly under `basePrefix` (no sub-folder), the base
 * prefix itself is included as a root dataset.
 */
export async function listDatasetPrefixes(
  client: any, sdk: any, bucket: string, basePrefix: string
): Promise<string[]> {
  const norm = basePrefix && !basePrefix.endsWith('/') ? `${basePrefix}/` : basePrefix;
  const res = await client.send(new sdk.ListObjectsV2Command({
    Bucket: bucket,
    ...(norm ? { Prefix: norm } : {}),
    Delimiter: '/',
    MaxKeys: 1000,
  }));

  const prefixes: string[] = (res.CommonPrefixes || [])
    .map((p: any) => p.Prefix)
    .filter(Boolean);

  const hasLooseFiles = (res.Contents || []).some((o: any) => isParseableKey(o.Key));
  if (hasLooseFiles) prefixes.unshift(norm || '');

  return prefixes;
}

/** Lists every parseable object under `prefix` (recursive), sorted by key. */
export async function listFilesUnderPrefix(
  client: any, sdk: any, bucket: string, prefix: string,
  opts: { maxFiles?: number } = {}
): Promise<S3ObjectRef[]> {
  const maxFiles = opts.maxFiles ?? 100_000;
  const out: S3ObjectRef[] = [];
  let token: string | undefined;

  do {
    const res = await client.send(new sdk.ListObjectsV2Command({
      Bucket: bucket,
      ...(prefix ? { Prefix: prefix } : {}),
      MaxKeys: 1000,
      ...(token ? { ContinuationToken: token } : {}),
    }));
    for (const o of (res.Contents || [])) {
      if (isParseableKey(o.Key)) out.push({ Key: o.Key, Size: o.Size || 0 });
      if (out.length >= maxFiles) break;
    }
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token && out.length < maxFiles);

  out.sort((a, b) => a.Key.localeCompare(b.Key));
  return out;
}

export async function getObjectText(
  client: any, sdk: any, bucket: string, key: string,
  opts: { range?: string } = {}
): Promise<string> {
  const res = await client.send(new sdk.GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ...(opts.range ? { Range: opts.range } : {}),
  }));
  return streamToString(res.Body);
}

/** Parses a file body into records, dispatching by extension. */
export function parseObject(key: string, text: string): Record<string, any>[] {
  const lower = key.toLowerCase();

  if (lower.endsWith('.jsonl') || lower.endsWith('.ndjson')) {
    return text
      .split(/\r?\n/)
      .filter(l => l.trim())
      .map(l => { try { return JSON.parse(l); } catch { return null; } })
      .filter((r): r is Record<string, any> => r !== null);
  }

  if (lower.endsWith('.json')) {
    try {
      const data = JSON.parse(text);
      if (Array.isArray(data)) return data;
      if (data && typeof data === 'object') return [data];
    } catch { /* truncated/invalid → no rows */ }
    return [];
  }

  // CSV (default)
  const parsed = Papa.parse<Record<string, any>>(text, {
    header: true,
    skipEmptyLines: true,
    dynamicTyping: false,
  });
  return (parsed.data || []).filter(r => r && typeof r === 'object');
}

function jsType(v: any): string {
  if (v === null || v === undefined) return 'string';
  if (typeof v === 'number') return 'number';
  if (typeof v === 'boolean') return 'boolean';
  return 'string';
}

/** Infers a column list from sample records (first 50 rows). */
export function inferColumns(records: Record<string, any>[]): InferredColumn[] {
  const seen = new Map<string, string>();
  for (const r of records.slice(0, 50)) {
    if (!r || typeof r !== 'object') continue;
    for (const [k, v] of Object.entries(r)) {
      if (!seen.has(k) || seen.get(k) === 'string') seen.set(k, jsType(v));
    }
  }
  return [...seen.entries()].map(([name, type]) => ({
    name, type, nullable: true, isPrimaryKey: false,
  }));
}
