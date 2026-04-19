// ═══════════════════════════════════════════════════════════════════
// templates/dropbox.ts — Connector template for Dropbox
//
// 11 actions across three resources — File, Folder and Search.
// No fields are pre-seeded — the user decides which attributes
// travel in each direction via the "Add custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const dropboxTemplate: ConnectorTemplate = {
  service: 'dropbox',
  displayName: 'Dropbox',
  description: 'Manage files, folders and search inventories on Dropbox — upload/download, move/copy, and feed cloud-file OTs',
  category: 'storage',
  nodeNameForIcon: 'dropbox',

  actions: [
    // ─────────────────────────────────────────────────────────
    // FILE
    // ─────────────────────────────────────────────────────────

    // ── 1. Upload File ─────────────────────────────────────
    {
      resource: 'file',
      operation: 'upload',
      displayName: 'Upload a File',
      description: 'Upload a file to Dropbox — add input columns for path/content, output columns to capture id/rev/size/content_hash for reconciliation',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Download File (Metadata) ────────────────────────
    {
      resource: 'file',
      operation: 'download',
      displayName: 'Download a File',
      description: 'Fetch file metadata by path (contentType, size, modified timestamps, rev). The executor returns metadata only — binary body transfers belong in a dedicated compute path',
      direction: 'read',
      fields: [],
    },

    // ── 3. Delete File ─────────────────────────────────────
    {
      resource: 'file',
      operation: 'delete',
      displayName: 'Delete a File',
      description: 'Remove a file by path — add input columns to drive the path from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 4. Copy File ───────────────────────────────────────
    {
      resource: 'file',
      operation: 'copy',
      displayName: 'Copy a File',
      description: 'Duplicate a file to a new path — add input columns for source/destination paths, output columns to capture the new file id and metadata',
      direction: 'readwrite',
      fields: [],
    },

    // ── 5. Move File ───────────────────────────────────────
    {
      resource: 'file',
      operation: 'move',
      displayName: 'Move a File',
      description: 'Relocate a file to a new path — add input columns for source/destination, output columns to capture the refreshed path_display and metadata',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // FOLDER
    // ─────────────────────────────────────────────────────────

    // ── 6. Create Folder ───────────────────────────────────
    {
      resource: 'folder',
      operation: 'create',
      displayName: 'Create a Folder',
      description: 'Create a new folder at a given path — add input columns for the path, output columns to capture the returned id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 7. Delete Folder ───────────────────────────────────
    {
      resource: 'folder',
      operation: 'delete',
      displayName: 'Delete a Folder',
      description: 'Remove a folder (and everything in it) by path — add input columns to drive the path from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 8. List Folder ─────────────────────────────────────
    {
      resource: 'folder',
      operation: 'list',
      displayName: 'List a Folder',
      description: 'List entries in a folder — add output columns for each entry field (id, name, path_display, size, server_modified, .tag) to feed an inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 9. Copy Folder ─────────────────────────────────────
    {
      resource: 'folder',
      operation: 'copy',
      displayName: 'Copy a Folder',
      description: 'Duplicate a folder (with contents) to a new path — add input columns for source/destination, output columns to capture the new folder metadata',
      direction: 'readwrite',
      fields: [],
    },

    // ── 10. Move Folder ────────────────────────────────────
    {
      resource: 'folder',
      operation: 'move',
      displayName: 'Move a Folder',
      description: 'Relocate a folder to a new path — add input columns for source/destination, output columns to capture the refreshed metadata',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // SEARCH
    // ─────────────────────────────────────────────────────────

    // ── 11. Search ─────────────────────────────────────────
    {
      resource: 'search',
      operation: 'query',
      displayName: 'Search',
      description: 'Run a Dropbox search query — add input columns for the query string, output columns to capture each matched entry\'s fields',
      direction: 'read',
      fields: [],
    },
  ],
};
