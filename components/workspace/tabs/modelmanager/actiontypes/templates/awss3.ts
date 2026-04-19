// ═══════════════════════════════════════════════════════════════════
// templates/awss3.ts — Connector template for AWS S3
//
// 12 actions across three resources — Bucket, File, Folder.  No
// fields are pre-seeded — the user decides which attributes travel
// in each direction via the "Add custom column" buttons.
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
