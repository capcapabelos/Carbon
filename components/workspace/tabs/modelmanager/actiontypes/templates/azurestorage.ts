// ═══════════════════════════════════════════════════════════════════
// templates/azurestorage.ts — Connector template for Azure Storage
//
// 8 actions across two resources — Container and Blob.  No fields
// are pre-seeded — the user decides which attributes travel in
// each direction via the "Add custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const azureStorageTemplate: ConnectorTemplate = {
  service: 'azurestorage',
  displayName: 'Azure Storage',
  description: 'Manage containers and blob inventory in Azure Blob Storage — supports Shared Key and OAuth2 authentication',
  category: 'storage',
  nodeNameForIcon: 'azurestorage',

  actions: [
    // ─────────────────────────────────────────────────────────
    // CONTAINER
    // ─────────────────────────────────────────────────────────

    // ── 1. Create Container ────────────────────────────────
    {
      resource: 'container',
      operation: 'create',
      displayName: 'Create a Container',
      description: 'Provision a new blob container — add input columns for the container name and any access-level options',
      direction: 'write',
      fields: [],
    },

    // ── 2. Delete Container ────────────────────────────────
    {
      resource: 'container',
      operation: 'delete',
      displayName: 'Delete a Container',
      description: 'Remove an empty container — add input columns if you need to drive the container name from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get Container ───────────────────────────────────
    {
      resource: 'container',
      operation: 'get',
      displayName: 'Get a Container',
      description: 'Fetch container properties by name — add output columns for each property to read',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many Containers ─────────────────────────────
    {
      resource: 'container',
      operation: 'getAll',
      displayName: 'Get Many Containers',
      description: 'List containers in the storage account — add output columns for Name/LastModified/ETag to feed an inventory OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // BLOB
    // ─────────────────────────────────────────────────────────

    // ── 5. Create Blob ─────────────────────────────────────
    {
      resource: 'blob',
      operation: 'create',
      displayName: 'Create a Blob',
      description: 'Upload a blob into a container — add input columns for container/blobName/content and any optional ContentType',
      direction: 'write',
      fields: [],
    },

    // ── 6. Delete Blob ─────────────────────────────────────
    {
      resource: 'blob',
      operation: 'delete',
      displayName: 'Delete a Blob',
      description: 'Remove a blob by container+name — add input columns to drive both identifiers from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 7. Get Blob (Metadata) ─────────────────────────────
    {
      resource: 'blob',
      operation: 'get',
      displayName: 'Get a Blob',
      description: 'Fetch blob metadata (ContentType, ContentLength, LastModified, ETag). The executor does not stream the body into OT rows — use a dedicated compute path for binary transfers',
      direction: 'read',
      fields: [],
    },

    // ── 8. Get Many Blobs ──────────────────────────────────
    {
      resource: 'blob',
      operation: 'getAll',
      displayName: 'Get Many Blobs',
      description: 'List blobs in a container — add output columns for each property to capture into an inventory OT',
      direction: 'read',
      fields: [],
    },
  ],
};
