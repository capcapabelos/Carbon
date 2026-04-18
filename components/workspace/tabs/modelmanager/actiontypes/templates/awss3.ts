// ═══════════════════════════════════════════════════════════════════
// templates/awss3.ts — Connector template for AWS S3
//
// 12 actions across three resources — Bucket, File, Folder — that
// mirror what the S3 node exposes today.  No fields are pre-seeded
// — the user decides which attributes travel in each direction via
// the "Add custom column" buttons.
//
// ── Nature of this service ──
// S3 is an *object store*, not a relational database.  Ontology
// fit is strongest when S3 content is modelled as INVENTORY:
// buckets and file metadata (Key, Size, LastModified, ETag) feed
// OT rows via the read actions, and mutations stay write-heavy
// with minimal data coming back.  Streaming binary payloads
// through OT rows is awkward — the executor's `file:download`
// deliberately returns metadata only, leaving body transfers for
// a dedicated compute path.
//
// ── Identity — composite File PK ──
// Buckets are identified by `Name` (globally unique, single PK).
// Files, however, are identified by the composite **(Bucket, Key)**
// — same gap we flagged for DynamoDB.  Until the OT schema models
// composite keys natively, users have two options:
//
//   • Synthetic PK column in the OT (e.g. `s3_path = bucket/key`)
//     and map THAT as the primary_key_column.
//   • Use `Key` alone as PK and carry `Bucket` as a regular column
//     — acceptable when the downstream workflow only touches one
//     bucket.
//
// Folders are virtual S3 prefixes (keys ending in `/`); they are
// rarely useful as OTs in their own right, but the actions are
// exposed because some workflows need to create/inspect them.
//
// ── Pagination caveat ──
// `file:getAll` and `folder:getAll` both wrap `ListObjectsV2`
// which pages via `ContinuationToken` — the executor does not yet
// iterate the token, so results are capped at one page.  This is
// addressed separately in the executor layer.  `bucket:getAll`
// uses `ListBuckets`, which has no pagination and always returns
// everything.
//
// ── S3-compatible endpoints ──
// The executor accepts `endpoint` + `forcePathStyle` credentials
// so this template also works against MinIO, DigitalOcean Spaces,
// Cloudflare R2, and other S3-protocol stores.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const awsS3Template: ConnectorTemplate = {
  service: 'awss3',
  displayName: 'AWS S3',
  description: 'Manage buckets, folders and file inventory in AWS S3 (or S3-compatible stores such as MinIO, R2, Spaces)',
  category: 'storage',
  nodeNameForIcon: 'awss3',

  actions: [
    // ─────────────────────────────────────────────────────────
    // BUCKET
    // ─────────────────────────────────────────────────────────

    // ── 1. Create Bucket ───────────────────────────────────
    {
      resource: 'bucket',
      operation: 'create',
      displayName: 'Create a Bucket',
      description: 'Provision a new bucket — add input columns for name/region/ACL, output columns to capture the returned Location',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete Bucket ───────────────────────────────────
    {
      resource: 'bucket',
      operation: 'delete',
      displayName: 'Delete a Bucket',
      description: 'Remove an empty bucket — add input columns if you need to drive the bucket name from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get Many Buckets ────────────────────────────────
    {
      resource: 'bucket',
      operation: 'getAll',
      displayName: 'Get Many Buckets',
      description: 'List all buckets in the account — add output columns for Name/CreationDate/Owner to feed an inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 4. Search Buckets ──────────────────────────────────
    {
      resource: 'bucket',
      operation: 'search',
      displayName: 'Search Buckets',
      description: 'Filter buckets by a name substring — add input columns for the query, output columns to capture matches',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // FILE
    // ─────────────────────────────────────────────────────────

    // ── 5. Copy File ───────────────────────────────────────
    {
      resource: 'file',
      operation: 'copy',
      displayName: 'Copy a File',
      description: 'Duplicate an object from one key (or bucket) to another — add input columns for source bucket/key and destination bucket/key',
      direction: 'write',
      fields: [],
    },

    // ── 6. Delete File ─────────────────────────────────────
    {
      resource: 'file',
      operation: 'delete',
      displayName: 'Delete a File',
      description: 'Remove an object by bucket+key — add input columns to drive the bucket and key from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 7. Download File (Metadata) ────────────────────────
    {
      resource: 'file',
      operation: 'download',
      displayName: 'Download a File',
      description: 'Fetch object metadata (ContentType, ContentLength, LastModified, ETag, custom metadata). The executor does not stream the body into OT rows — use a dedicated compute path for binary transfers',
      direction: 'read',
      fields: [],
    },

    // ── 8. Get Many Files ──────────────────────────────────
    {
      resource: 'file',
      operation: 'getAll',
      displayName: 'Get Many Files',
      description: 'List objects in a bucket (optionally by prefix) — add output columns for Key/Size/LastModified/ETag/StorageClass to feed an inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 9. Upload File ─────────────────────────────────────
    {
      resource: 'file',
      operation: 'upload',
      displayName: 'Upload a File',
      description: 'Put an object into a bucket — add input columns for bucket/key/content, output columns to capture the ETag AWS returns',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // FOLDER (virtual prefixes)
    // ─────────────────────────────────────────────────────────

    // ── 10. Create Folder ──────────────────────────────────
    {
      resource: 'folder',
      operation: 'create',
      displayName: 'Create a Folder',
      description: 'Write an empty marker object whose key ends in `/` — add input columns for the bucket and folder key',
      direction: 'write',
      fields: [],
    },

    // ── 11. Delete Folder ──────────────────────────────────
    {
      resource: 'folder',
      operation: 'delete',
      displayName: 'Delete a Folder',
      description: 'Remove the folder marker object — add input columns to drive the bucket and folder key from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 12. Get Many Folders ───────────────────────────────
    {
      resource: 'folder',
      operation: 'getAll',
      displayName: 'Get Many Folders',
      description: 'List common prefixes (virtual folders) inside a bucket — add output columns to capture each prefix',
      direction: 'read',
      fields: [],
    },
  ],
};
