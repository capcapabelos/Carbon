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
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { extractOperationKeys } from '../utils/extract-operations';
import { awsS3Node } from '@/lib/nodes/aws/s3/AwsS3.node';

// Auto-extract valid operations from the node metadata
const AUTO_OPS = extractOperationKeys(awsS3Node);
// → ['bucket:create', 'bucket:delete', 'bucket:getAll', 'bucket:search',
//    'file:copy', 'file:delete', 'file:download', 'file:getAll', 'file:upload',
//    'folder:create', 'folder:delete', 'folder:getAll']

export const awsS3Executor: ServiceExecutor = {
  name: 'AWS S3',
  supportedOperations: AUTO_OPS,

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
        // FILE
        // ══════════════════════════════════════════════════════════════
        case 'file:getAll': {
          const cmd = new commands.ListObjectsV2Command({
            Bucket: bucket,
            MaxKeys: parameters.returnAll ? 1000 : (parameters.limit || 50),
            ...(parameters.options?.prefix && { Prefix: parameters.options.prefix }),
            ...(parameters.options?.fetchOwner && { FetchOwner: true }),
          });
          const data = await client.send(cmd);
          return { success: true, data: data.Contents || [] };
        }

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
        // FOLDER (S3 "folders" are just key prefixes)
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

        case 'folder:getAll': {
          const cmd = new commands.ListObjectsV2Command({
            Bucket: bucket,
            Delimiter: '/',
            MaxKeys: parameters.returnAll ? 1000 : (parameters.limit || 50),
            ...(parameters.options?.prefix && { Prefix: parameters.options.prefix }),
          });
          const data = await client.send(cmd);
          return {
            success: true,
            data: (data.CommonPrefixes || []).map((p: any) => ({ prefix: p.Prefix })),
          };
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
