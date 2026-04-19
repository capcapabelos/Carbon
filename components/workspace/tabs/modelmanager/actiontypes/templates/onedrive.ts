// ═══════════════════════════════════════════════════════════════════
// templates/onedrive.ts — Connector template for Microsoft OneDrive
//
// 14 actions across two resources — File and Folder — via Microsoft
// Graph.  No fields are pre-seeded — the user decides which
// attributes travel in each direction via the "Add custom column"
// buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const onedriveTemplate: ConnectorTemplate = {
  service: 'onedrive',
  displayName: 'Microsoft OneDrive',
  description: 'Manage files and folders on OneDrive (personal or business) via Microsoft Graph — clean DriveItem id as stable PK',
  category: 'storage',
  nodeNameForIcon: 'onedrive',

  actions: [
    // ─────────────────────────────────────────────────────────
    // FILE
    // ─────────────────────────────────────────────────────────

    // ── 1. Copy File ───────────────────────────────────────
    {
      resource: 'file',
      operation: 'copy',
      displayName: 'Copy a File',
      description: 'Duplicate a file (optionally into a different folder and/or with a new name) — add input columns for fileId/parentId/newName, output columns to capture the returned new DriveItem id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete File ─────────────────────────────────────
    {
      resource: 'file',
      operation: 'delete',
      displayName: 'Delete a File',
      description: 'Remove a file by fileId — add input columns to drive the id from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Download File (Metadata) ────────────────────────
    {
      resource: 'file',
      operation: 'download',
      displayName: 'Download a File',
      description: 'Fetch file content + metadata (contentType, size, lastModifiedDateTime). For OT-row workflows prefer metadata-only mapping; binary bodies are better handled by dedicated compute paths',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get File ────────────────────────────────────────
    {
      resource: 'file',
      operation: 'get',
      displayName: 'Get a File',
      description: 'Fetch file metadata by fileId — add output columns for id/name/size/webUrl/parentReference/createdDateTime/lastModifiedDateTime',
      direction: 'read',
      fields: [],
    },

    // ── 5. Rename File ─────────────────────────────────────
    {
      resource: 'file',
      operation: 'rename',
      displayName: 'Rename a File',
      description: 'Update the display name of a file — add input columns for fileId and newName',
      direction: 'write',
      fields: [],
    },

    // ── 6. Search Files ────────────────────────────────────
    {
      resource: 'file',
      operation: 'search',
      displayName: 'Search Files',
      description: 'Full-text search over file metadata and content — add input columns for the query string, output columns per file field to feed a search-results OT',
      direction: 'read',
      fields: [],
    },

    // ── 7. Share File ──────────────────────────────────────
    {
      resource: 'file',
      operation: 'share',
      displayName: 'Share a File',
      description: 'Create a shareable link (view/edit/embed, anonymous or organization scoped) — add input columns for fileId/type/scope, output columns to capture the returned webLink for public-facing document_url fields',
      direction: 'readwrite',
      fields: [],
    },

    // ── 8. Upload File ─────────────────────────────────────
    {
      resource: 'file',
      operation: 'upload',
      displayName: 'Upload a File',
      description: 'Upload a file up to 4 MB inline (larger files need session-based upload, not exposed here) — add input columns for parentId/fileName/fileContent, output columns to capture the returned DriveItem id/webUrl',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // FOLDER
    // ─────────────────────────────────────────────────────────

    // ── 9. Create Folder ───────────────────────────────────
    {
      resource: 'folder',
      operation: 'create',
      displayName: 'Create a Folder',
      description: 'Create a new folder under a parent — add input columns for parentId/folderName (uses rename conflict behavior by default), output columns to capture the returned folder id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 10. Delete Folder ──────────────────────────────────
    {
      resource: 'folder',
      operation: 'delete',
      displayName: 'Delete a Folder',
      description: 'Remove a folder and all its contents by folderId — add input columns to drive the id from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 11. Get Folder Children ────────────────────────────
    {
      resource: 'folder',
      operation: 'getChildren',
      displayName: 'Get Folder Children',
      description: 'List items inside a folder with Graph `@odata.nextLink` pagination — add output columns per child field (id/name/folder/file/size/timestamps) to feed an inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 12. Rename Folder ──────────────────────────────────
    {
      resource: 'folder',
      operation: 'rename',
      displayName: 'Rename a Folder',
      description: 'Update the display name of a folder — add input columns for folderId and newName',
      direction: 'write',
      fields: [],
    },

    // ── 13. Search Folders ─────────────────────────────────
    {
      resource: 'folder',
      operation: 'search',
      displayName: 'Search Folders',
      description: 'Full-text search scoped to folder tree — add input columns for the query string, output columns per folder field',
      direction: 'read',
      fields: [],
    },

    // ── 14. Share Folder ───────────────────────────────────
    {
      resource: 'folder',
      operation: 'share',
      displayName: 'Share a Folder',
      description: 'Create a shareable link for a folder — add input columns for folderId/type/scope, output columns to capture the returned webLink',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
