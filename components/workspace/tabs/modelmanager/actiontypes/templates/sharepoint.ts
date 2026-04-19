// ═══════════════════════════════════════════════════════════════════
// templates/sharepoint.ts — Connector template for Microsoft SharePoint
//
// 13 actions across three resources — File, List and ListItem — via
// Microsoft Graph.  Dual-pattern node: file-storage semantics (like
// OneDrive) + structured Lists with typed columns (closer to
// Airtable / Sheets).  No fields are pre-seeded — the user decides
// which attributes travel in each direction via the "Add custom
// column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const sharepointTemplate: ConnectorTemplate = {
  service: 'sharepoint',
  displayName: 'Microsoft SharePoint',
  description: 'Manage files in document libraries and structured list items across SharePoint sites via Microsoft Graph',
  category: 'storage',
  nodeNameForIcon: 'sharepoint',

  actions: [
    // ─────────────────────────────────────────────────────────
    // FILE — document library (OneDrive-like)
    // ─────────────────────────────────────────────────────────

    // ── 1. Get File ────────────────────────────────────────
    {
      resource: 'file',
      operation: 'get',
      displayName: 'Get a File',
      description: 'Fetch file metadata by siteId/driveId/fileId — add output columns for id/name/size/webUrl/createdBy/lastModifiedDateTime to feed a document-inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 2. Get Many Files ──────────────────────────────────
    {
      resource: 'file',
      operation: 'getMany',
      displayName: 'Get Many Files',
      description: 'List files in a drive/folder with Graph `@odata.nextLink` pagination — add output columns per file field to feed an inventory OT scoped to a SharePoint site',
      direction: 'read',
      fields: [],
    },

    // ── 3. Download File ───────────────────────────────────
    {
      resource: 'file',
      operation: 'download',
      displayName: 'Download a File',
      description: 'Fetch file binary content (base64) + metadata — natural source for a Document OT within the enterprise Microsoft 365 perimeter',
      direction: 'read',
      fields: [],
    },

    // ── 4. Upload File ─────────────────────────────────────
    {
      resource: 'file',
      operation: 'upload',
      displayName: 'Upload a File',
      description: 'Upload a file to a drive/folder within a site — add input columns for siteId/driveId/parentId/fileName/content, output columns to capture the returned DriveItem id and webUrl',
      direction: 'readwrite',
      fields: [],
    },

    // ── 5. Delete File ─────────────────────────────────────
    {
      resource: 'file',
      operation: 'delete',
      displayName: 'Delete a File',
      description: 'Remove a file by siteId/driveId/fileId — add input columns to drive the ids from upstream data',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // LIST — schema container (site-scoped "table" definitions)
    // ─────────────────────────────────────────────────────────

    // ── 6. Get List ────────────────────────────────────────
    {
      resource: 'list',
      operation: 'get',
      displayName: 'Get a List',
      description: 'Fetch list metadata + column schema by siteId/listId — add output columns for displayName/columns/createdDateTime. Use the returned schema to drive dynamic field mapping on listItem ops',
      direction: 'read',
      fields: [],
    },

    // ── 7. Get Many Lists ──────────────────────────────────
    {
      resource: 'list',
      operation: 'getMany',
      displayName: 'Get Many Lists',
      description: 'List all lists within a site (paginated) — add output columns per list field to feed a list-catalog OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // LIST ITEM — genuine entities with typed schema
    // ─────────────────────────────────────────────────────────

    // ── 8. Create List Item ────────────────────────────────
    {
      resource: 'listItem',
      operation: 'create',
      displayName: 'Create a List Item',
      description: 'Add a row to a SharePoint list — add input columns per target list column (fields.*), output columns to capture the returned item id and fields',
      direction: 'readwrite',
      fields: [],
    },

    // ── 9. Get List Item ───────────────────────────────────
    {
      resource: 'listItem',
      operation: 'get',
      displayName: 'Get a List Item',
      description: 'Fetch a single list item with expanded fields — add output columns per field to read, using the list\'s schema as guide',
      direction: 'read',
      fields: [],
    },

    // ── 10. Get Many List Items ────────────────────────────
    {
      resource: 'listItem',
      operation: 'getMany',
      displayName: 'Get Many List Items',
      description: 'Query items in a list with pagination and $expand=fields — this is the canonical ontology-sync action for SharePoint structured data, PK = item id (scoped to list)',
      direction: 'read',
      fields: [],
    },

    // ── 11. Update List Item ───────────────────────────────
    {
      resource: 'listItem',
      operation: 'update',
      displayName: 'Update a List Item',
      description: 'Modify fields of an existing list item — add input columns to drive the changes, output columns to capture the refreshed item',
      direction: 'readwrite',
      fields: [],
    },

    // ── 12. Delete List Item ───────────────────────────────
    {
      resource: 'listItem',
      operation: 'delete',
      displayName: 'Delete a List Item',
      description: 'Remove an item by siteId/listId/itemId — add input columns to drive the ids from upstream data',
      direction: 'write',
      fields: [],
    },
  ],
};
