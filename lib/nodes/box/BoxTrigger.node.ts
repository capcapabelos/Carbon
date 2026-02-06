// lib/nodes/box/BoxTrigger.node.ts
// Definición del nodo Box Trigger para n8n
// v1.0: Escucha eventos de archivos y carpetas en Box

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';



/**
 * Box Trigger Node - Inicia workflows cuando ocurren eventos en Box
 * Soporta: Webhooks sobre archivos y carpetas
 */
export const boxTriggerNode: INodeTypeDescription = {
  displayName: 'Box Trigger',
  name: 'n8n-nodes-base.boxTrigger',
  icon: 'file:box.png',
  iconColor: '#0061D5',
  group: ['trigger'],
  version: [1],
  defaultVersion: 1,
  description: 'Starts the workflow when Box events occur',
  defaults: {
    name: 'Box Trigger',
  },

  // Credentials
  credentials: [
    {
      name: 'boxOAuth2Api',
      displayName: 'Box OAuth2',
      required: true,
    },
  ],

  inputs: [],
  outputs: ['main'],

  codex: {
    categories: ['Data & Storage'],
    alias: ['file', 'folder', 'cloud', 'storage', 'webhook', 'trigger'],
  },

  webhooks: [
    {
      name: 'default',
      httpMethod: 'POST',
      responseMode: 'onReceived',
      path: 'webhook',
    },
  ],

  // ============================================================================
  // PROPERTIES
  // ============================================================================
  properties: [
    // ---------- Events ----------
    {
      displayName: 'Events',
      name: 'events',
      type: 'multiOptions',
      required: true,
      default: [],
      description: 'The events to listen to',
      options: [
        // Collaboration events
        { name: 'Collaboration Accepted', value: 'COLLABORATION.ACCEPTED', description: 'A collaboration has been accepted' },
        { name: 'Collaboration Created', value: 'COLLABORATION.CREATED', description: 'A collaboration is created' },
        { name: 'Collaboration Rejected', value: 'COLLABORATION.REJECTED', description: 'A collaboration has been rejected' },
        { name: 'Collaboration Removed', value: 'COLLABORATION.REMOVED', description: 'A collaboration has been removed' },
        { name: 'Collaboration Updated', value: 'COLLABORATION.UPDATED', description: 'A collaboration has been updated' },
        // Comment events
        { name: 'Comment Created', value: 'COMMENT.CREATED', description: 'A comment is created' },
        { name: 'Comment Deleted', value: 'COMMENT.DELETED', description: 'A comment is removed' },
        { name: 'Comment Updated', value: 'COMMENT.UPDATED', description: 'A comment is edited' },
        // File events
        { name: 'File Copied', value: 'FILE.COPIED', description: 'A file is copied' },
        { name: 'File Deleted', value: 'FILE.DELETED', description: 'A file is moved to trash' },
        { name: 'File Downloaded', value: 'FILE.DOWNLOADED', description: 'A file is downloaded' },
        { name: 'File Locked', value: 'FILE.LOCKED', description: 'A file is locked' },
        { name: 'File Moved', value: 'FILE.MOVED', description: 'A file is moved to another folder' },
        { name: 'File Previewed', value: 'FILE.PREVIEWED', description: 'A file is previewed' },
        { name: 'File Renamed', value: 'FILE.RENAMED', description: 'A file was renamed' },
        { name: 'File Restored', value: 'FILE.RESTORED', description: 'A file is restored from trash' },
        { name: 'File Trashed', value: 'FILE.TRASHED', description: 'A file is moved to trash' },
        { name: 'File Unlocked', value: 'FILE.UNLOCKED', description: 'A file is unlocked' },
        { name: 'File Uploaded', value: 'FILE.UPLOADED', description: 'A file is uploaded or moved to a folder' },
        // Folder events
        { name: 'Folder Copied', value: 'FOLDER.COPIED', description: 'A folder is copied' },
        { name: 'Folder Created', value: 'FOLDER.CREATED', description: 'A folder is created' },
        { name: 'Folder Deleted', value: 'FOLDER.DELETED', description: 'A folder is permanently removed' },
        { name: 'Folder Downloaded', value: 'FOLDER.DOWNLOADED', description: 'A folder is downloaded' },
        { name: 'Folder Moved', value: 'FOLDER.MOVED', description: 'A folder is moved' },
        { name: 'Folder Renamed', value: 'FOLDER.RENAMED', description: 'A folder was renamed' },
        { name: 'Folder Restored', value: 'FOLDER.RESTORED', description: 'A folder is restored from trash' },
        { name: 'Folder Trashed', value: 'FOLDER.TRASHED', description: 'A folder is moved to trash' },
        // Metadata events
        { name: 'Metadata Instance Created', value: 'METADATA_INSTANCE.CREATED', description: 'A metadata instance is created' },
        { name: 'Metadata Instance Deleted', value: 'METADATA_INSTANCE.DELETED', description: 'A metadata instance is deleted' },
        { name: 'Metadata Instance Updated', value: 'METADATA_INSTANCE.UPDATED', description: 'A metadata instance is updated' },
        // Shared link events
        { name: 'Shared Link Created', value: 'SHARED_LINK.CREATED', description: 'A shared link was created' },
        { name: 'Shared Link Deleted', value: 'SHARED_LINK.DELETED', description: 'A shared link was deleted' },
        { name: 'Shared Link Updated', value: 'SHARED_LINK.UPDATED', description: 'A shared link was updated' },
        // Task events
        { name: 'Task Assignment Created', value: 'TASK_ASSIGNMENT.CREATED', description: 'A task is created' },
        { name: 'Task Assignment Updated', value: 'TASK_ASSIGNMENT.UPDATED', description: 'A task is updated' },
        // Webhook events
        { name: 'Webhook Deleted', value: 'WEBHOOK.DELETED', description: 'A webhook is deleted' },
      ],
    },

    // ---------- Target ----------
    {
      displayName: 'Target Type',
      name: 'targetType',
      type: 'options',
      options: [
        { name: 'File', value: 'file' },
        { name: 'Folder', value: 'folder' },
      ],
      default: 'folder',
      description: 'The type of item to trigger a webhook',
    },
    {
      displayName: 'Target ID',
      name: 'targetId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789',
      description: 'The ID of the item to trigger a webhook',
    },
  ],
};

export default boxTriggerNode;