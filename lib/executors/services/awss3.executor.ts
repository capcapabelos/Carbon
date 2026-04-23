// lib/executors/services/awss3.executor.ts
// ============================================================================
// AWS S3 Executor
// ============================================================================
//
// Unlike Discord/Slack (simple REST), S3 requires AWS Signature V4 signing.
// We use the @aws-sdk/client-s3 package which handles signing automatically.
//
// Install: npm install @aws-sdk/client-s3
//
// Pagination model:
//   Both `file:getAll` and `folder:getAll` wrap `ListObjectsV2Command`,
//   which pages via `ContinuationToken` (input) → `NextContinuationToken`
//   (output) + `IsTruncated` bool, with `MaxKeys` (1–1000) capping per
//   request.  We centralise it in `getS3ListSpec()` and share a single
//   `paginateS3Objects()` generator between the sync `execute()` path
//   (for returnAll / limit) and the streaming path (`streamBatches`).
//
//   `ListBuckets` has no pagination — it always returns every bucket —
//   so `bucket:getAll` and `bucket:search` stay outside this loop.
//
// ============================================================================

import type {
  ServiceExecutor,
  ExecuteRequest,
  ExecuteResponse,
  ResolvedCredentials,
  StreamBatch,
} from '../types';
import { extractOperationKeys } from '../utils/extract-operations';
import { awsS3Node } from '@/lib/nodes/aws/s3/AwsS3.node';

// Auto-extract valid operations from the node metadata
const AUTO_OPS = extractOperationKeys(awsS3Node);
// → ['bucket:create', 'bucket:delete', 'bucket:getAll', 'bucket:search',
//    'file:copy', 'file:delete', 'file:download', 'file:getAll', 'file:upload',
//    'folder:create', 'folder:delete', 'folder:getAll']

// S3 hard-caps MaxKeys at 1000 per request.
const S3_MAX_PAGE_SIZE = 1000;
const S3_DEFAULT_PAGE_SIZE = 50;
// Safety net for the page loop — ≈100M objects before we bail out.
const MAX_PAGES = 100_000;

interface S3ListSpec {
  /** Which array on the response holds the items. */
  itemsField: 'Contents' | 'CommonPrefixes';
  /** Optional post-processor — folder:getAll reshapes `{Prefix}` → `{prefix}`. */
  mapItem?: (item: any) => any;
  /** Builds the base input (excluding MaxKeys / ContinuationToken). */
  buildInput(params: Record<string, any>, bucket: string): Record<string, any>;
}

function getS3ListSpec(opKey: string): S3ListSpec | null {
  switch (opKey) {
    case 'file:getAll':
      return {
        itemsField: 'Contents',
        buildInput: (p, bucket) => ({
          Bucket: bucket,
          ...(p.options?.prefix && { Prefix: p.options.prefix }),
          ...(p.options?.fetchOwner && { FetchOwner: true }),
        }),
      };
    case 'folder:getAll':
      return {
        itemsField: 'CommonPrefixes',
        mapItem: (p: any) => ({ prefix: p.Prefix }),
        buildInput: (p, bucket) => ({
          Bucket: bucket,
          Delimiter: '/',
          ...(p.options?.prefix && { Prefix: p.options.prefix }),
        }),
      };
    default:
      return null;
  }
}

/**
 * Shared ContinuationToken-based pagination for S3 ListObjectsV2.
 *
 * Stops when `IsTruncated` is false OR no `NextContinuationToken`
 * is returned — whichever first — so a malformed response can't
 * drive an infinite loop.  Honors AbortSignal via the AWS SDK v3
 * abortSignal middleware.
 */
async function* paginateS3Objects(
  client: any,
  commands: any,
  spec: S3ListSpec,
  baseInput: Record<string, any>,
  pageSize: number,
  opts: { signal?: AbortSignal; maxPages?: number } = {},
): AsyncGenerator<{ items: any[]; pageIndex: number; hasMore: boolean }, void, void> {
  const clamped = Math.min(S3_MAX_PAGE_SIZE, Math.max(1, pageSize));
  const maxPages = opts.maxPages ?? MAX_PAGES;

  let continuationToken: string | undefined;
  let pageIndex = 0;

  while (pageIndex < maxPages) {
    if (opts.signal?.aborted) return;

    const input: Record<string, any> = {
      ...baseInput,
      MaxKeys: clamped,
      ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
    };

    const cmd = new commands.ListObjectsV2Command(input);
    const res = await client.send(cmd, { abortSignal: opts.signal });

    let items: any[] = res[spec.itemsField] || [];
    if (spec.mapItem) items = items.map(spec.mapItem);

    const isTruncated = Boolean(res.IsTruncated);
    const nextToken: string | undefined = res.NextContinuationToken;
    const hasMore = isTruncated && Boolean(nextToken);

    yield { items, pageIndex, hasMore };

    if (!hasMore) return;
    continuationToken = nextToken;
    pageIndex += 1;
  }
}

export const awsS3Executor: ServiceExecutor = {
  name: 'AWS S3',
  supportedOperations: AUTO_OPS,

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // Lazy-load the SDK to avoid bloating cold starts for other executors
    let S3Client: any, commands: any;
    try {
      const sdk = await import('@aws-sdk/client-s3');
      S3Client = sdk.S3Client;
      commands = sdk;
    } catch {
      return {
        success: false,
        error: 'AWS SDK not installed. Run: npm install @aws-sdk/client-s3',
      };
    }

    // Build S3 client from credentials
    const client = createClient(S3Client, credentials);
    const bucket = parameters.bucketName;

    try {
      // ── Unified list path for ListObjectsV2-backed ops ────────
      const listSpec = getS3ListSpec(opKey);
      if (listSpec) {
        const baseInput = listSpec.buildInput(parameters, bucket);
        const returnAll = Boolean(parameters.returnAll);
        const requestedLimit = Number(parameters.limit) || S3_DEFAULT_PAGE_SIZE;
        const pageSize = returnAll
          ? S3_MAX_PAGE_SIZE
          : Math.min(S3_MAX_PAGE_SIZE, Math.max(1, requestedLimit));

        const all: any[] = [];
        for await (const page of paginateS3Objects(client, commands, listSpec, baseInput, pageSize)) {
          all.push(...page.items);
          if (!returnAll && all.length >= requestedLimit) break;
        }

        const data = returnAll ? all : all.slice(0, requestedLimit);
        return {
          success: true,
          data,
          meta: {
            total: data.length,
            truncated: !returnAll && all.length >= requestedLimit,
          },
        };
      }

      switch (opKey) {
        // ══════════════════════════════════════════════════════════════
        // BUCKET
        // ══════════════════════════════════════════════════════════════
        case 'bucket:create': {
          const cmd = new commands.CreateBucketCommand({
            Bucket: bucket,
            ...(parameters.additionalFields?.acl && {
              ACL: parameters.additionalFields.acl,
            }),
            ...(parameters.additionalFields?.region && {
              CreateBucketConfiguration: {
                LocationConstraint: parameters.additionalFields.region,
              },
            }),
          });
          const data = await client.send(cmd);
          return { success: true, data: { location: data.Location, bucket } };
        }

        case 'bucket:delete': {
          const cmd = new commands.DeleteBucketCommand({ Bucket: bucket });
          await client.send(cmd);
          return { success: true, data: { deleted: true, bucket } };
        }

        case 'bucket:getAll': {
          const cmd = new commands.ListBucketsCommand({});
          const data = await client.send(cmd);
          const buckets = data.Buckets || [];
          const limit = parameters.returnAll ? buckets.length : (parameters.limit || 50);
          return { success: true, data: buckets.slice(0, limit) };
        }

        case 'bucket:search': {
          const cmd = new commands.ListBucketsCommand({});
          const data = await client.send(cmd);
          const query = (parameters.searchTerm || parameters.query || '').toLowerCase();
          const filtered = (data.Buckets || []).filter(
            (b: any) => b.Name?.toLowerCase().includes(query)
          );
          return { success: true, data: filtered };
        }

        // ══════════════════════════════════════════════════════════════
        // FILE (non-list ops)
        // ══════════════════════════════════════════════════════════════
        case 'file:download': {
          const cmd = new commands.GetObjectCommand({
            Bucket: bucket,
            Key: parameters.fileKey,
          });
          const data = await client.send(cmd);
          // For test execution, return metadata rather than streaming the body
          return {
            success: true,
            data: {
              key: parameters.fileKey,
              contentType: data.ContentType,
              contentLength: data.ContentLength,
              lastModified: data.LastModified,
              eTag: data.ETag,
              metadata: data.Metadata,
            },
          };
        }

        case 'file:upload': {
          const body = parameters.fileContent || '';
          const additionalFields = parameters.additionalFields || {};

          const cmd = new commands.PutObjectCommand({
            Bucket: bucket,
            Key: parameters.fileKey,
            Body: body,
            ...(additionalFields.contentType && { ContentType: additionalFields.contentType }),
            ...(additionalFields.acl && { ACL: additionalFields.acl }),
            ...(additionalFields.serverSideEncryption && {
              ServerSideEncryption: additionalFields.serverSideEncryption,
            }),
            ...(additionalFields.storageClass && {
              StorageClass: additionalFields.storageClass,
            }),
          });
          const data = await client.send(cmd);
          return {
            success: true,
            data: { key: parameters.fileKey, bucket, eTag: data.ETag },
          };
        }

        case 'file:copy': {
          const destBucket = parameters.destinationBucket || bucket;
          const cmd = new commands.CopyObjectCommand({
            Bucket: destBucket,
            Key: parameters.destinationKey,
            CopySource: `${bucket}/${parameters.fileKey}`,
          });
          const data = await client.send(cmd);
          return {
            success: true,
            data: {
              source: `${bucket}/${parameters.fileKey}`,
              destination: `${destBucket}/${parameters.destinationKey}`,
              eTag: data.CopyObjectResult?.ETag,
            },
          };
        }

        case 'file:delete': {
          const cmd = new commands.DeleteObjectCommand({
            Bucket: bucket,
            Key: parameters.fileKey,
          });
          await client.send(cmd);
          return { success: true, data: { deleted: true, key: parameters.fileKey, bucket } };
        }

        // ══════════════════════════════════════════════════════════════
        // FOLDER (non-list ops) — S3 "folders" are just key prefixes
        // ══════════════════════════════════════════════════════════════
        case 'folder:create': {
          const folderKey = parameters.folderKey?.endsWith('/')
            ? parameters.folderKey
            : `${parameters.folderKey}/`;
          const cmd = new commands.PutObjectCommand({
            Bucket: bucket,
            Key: folderKey,
            Body: '',
          });
          await client.send(cmd);
          return { success: true, data: { created: true, key: folderKey, bucket } };
        }

        case 'folder:delete': {
          const folderKey = parameters.folderKey?.endsWith('/')
            ? parameters.folderKey
            : `${parameters.folderKey}/`;
          const cmd = new commands.DeleteObjectCommand({
            Bucket: bucket,
            Key: folderKey,
          });
          await client.send(cmd);
          return { success: true, data: { deleted: true, key: folderKey, bucket } };
        }

        default:
          return { success: false, error: `AWS S3: unsupported operation "${opKey}"` };
      }
    } catch (error: any) {
      return {
        success: false,
        error: `AWS S3 ${opKey} failed: ${error.name || ''} ${error.message}`,
      };
    }
  },

  /**
   * Streaming contract — iterates `file:getAll` and `folder:getAll`
   * via S3's native `ContinuationToken`.  Honors AbortSignal so the
   * wrapper can cancel mid-flight.
   *
   * `pageSize` is clamped to 1000 (AWS hard cap).  `total` is
   * always `null` — S3 has no cheap count primitive.
   */
  async *streamBatches(request: ExecuteRequest, opts) {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    const spec = getS3ListSpec(opKey);
    if (!spec) {
      throw new Error(`S3 streamBatches does not support ${opKey}`);
    }

    const sdk = await import('@aws-sdk/client-s3');
    const client = createClient(sdk.S3Client, credentials);
    const bucket = parameters.bucketName;
    const baseInput = spec.buildInput(parameters, bucket);

    for await (const page of paginateS3Objects(client, sdk, spec, baseInput, opts.pageSize, { signal: opts.signal })) {
      const batch: StreamBatch = {
        items: page.items,
        pageIndex: page.pageIndex,
        total: null,
        hasMore: page.hasMore,
      };
      yield batch;
    }
  },

  /**
   * S3 has no cheap count primitive for object listings (CloudWatch
   * metrics exist but are delayed ~24h and require separate API
   * access).  Returning `null` tells the wrapper to fall back to
   * heuristics (returnAll / limit) when picking the tier.
   */
  async probeSize(): Promise<{ total: number | null }> {
    return { total: null };
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const sdk = await import('@aws-sdk/client-s3');
      const client = createClient(sdk.S3Client, credentials);
      await client.send(new sdk.ListBucketsCommand({}));
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function createClient(S3Client: any, credentials: ResolvedCredentials) {
  const config: any = {
    credentials: {
      accessKeyId: credentials.accessKeyId || '',
      secretAccessKey: credentials.secretAccessKey || '',
      ...(credentials.sessionToken && { sessionToken: credentials.sessionToken }),
    },
    region: credentials.region || 'us-east-1',
  };

  // S3-compatible endpoints (MinIO, DigitalOcean Spaces, etc.)
  if (credentials.endpoint) {
    config.endpoint = credentials.endpoint;
    config.forcePathStyle = credentials.forcePathStyle ?? true;
  }

  if (credentials.ignoreSSLIssues) {
    config.tls = false;
  }

  return new S3Client(config);
}
