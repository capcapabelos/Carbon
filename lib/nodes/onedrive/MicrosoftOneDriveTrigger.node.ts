// lib/nodes/onedrive/MicrosoftOneDriveTrigger.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const microsoftOneDriveTriggerNode: INodeTypeDescription = {
  displayName: 'Microsoft OneDrive Trigger',
  name: 'n8n-nodes-base.microsoftOneDriveTrigger',
  icon: 'file:oneDrive.svg',
  group: ['trigger'],
  version: 1,
  subtitle: '={{$parameter["event"]}}',
  description: 'Trigger for Microsoft OneDrive API',
  defaults: {
    name: 'Microsoft OneDrive Trigger',
  },
  inputs: [],
  outputs: ['main'],
  polling: true,
  credentials: [
    {
      name: 'microsoftOneDriveOAuth2Api',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Trigger On',
      name: 'event',
      type: 'options',
      default: 'fileCreated',
      options: [
        {
          name: 'File Created',
          value: 'fileCreated',
          description: 'When a new file is created',
        },
        {
          name: 'File Updated',
          value: 'fileUpdated',
          description: 'When an existing file is modified',
        },
        {
          name: 'Folder Created',
          value: 'folderCreated',
          description: 'When a new folder is created',
        },
        {
          name: 'Folder Updated',
          value: 'folderUpdated',
          description: 'When an existing folder is modified',
        },
      ],
    },
    {
      displayName: 'Simplify',
      name: 'simple',
      type: 'boolean',
      default: true,
      description: 'Whether to return a simplified version of the response instead of the raw data',
    },
    // Watch Folder (File Created)
    {
      displayName: 'Watch Folder',
      name: 'watchFolder',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          event: ['fileCreated'],
        },
      },
      description: 'Whether to watch for the created file in a given folder, rather than the entire OneDrive',
    },
    // Watch (File Updated)
    {
      displayName: 'Watch',
      name: 'watch',
      type: 'options',
      default: 'anyFile',
      displayOptions: {
        show: {
          event: ['fileUpdated'],
        },
      },
      options: [
        {
          name: 'Any File',
          value: 'anyFile',
          description: 'Watch for updated files in the entire OneDrive',
        },
        {
          name: 'Inside a Folder',
          value: 'selectedFolder',
          description: 'Watch for updated files inside a selected folder',
        },
        {
          name: 'A Selected File',
          value: 'selectedFile',
          description: 'Watch a specific file for updates',
        },
      ],
    },
    // Watch Folder (Folder Created)
    {
      displayName: 'Watch Folder',
      name: 'watchFolder',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          event: ['folderCreated'],
        },
      },
      description: 'Whether to watch for the created folder in a given folder, rather than the entire OneDrive',
    },
    // Watch (Folder Updated)
    {
      displayName: 'Watch',
      name: 'watch',
      type: 'options',
      default: 'anyFolder',
      displayOptions: {
        show: {
          event: ['folderUpdated'],
        },
      },
      options: [
        {
          name: 'Any Folder',
          value: 'anyFolder',
          description: 'Watch for updated folders in the entire OneDrive',
        },
        {
          name: 'Inside a Folder',
          value: 'selectedFolder',
          description: 'Watch for updated folders inside a selected folder',
        },
        {
          name: 'A Selected Folder',
          value: 'oneSelectedFolder',
          description: 'Watch a specific folder for updates',
        },
      ],
    },
    // File ID (Selected File)
    {
      displayName: 'File',
      name: 'fileId',
      type: 'resourceLocator',
      default: { mode: 'id', value: '' },
      required: true,
      displayOptions: {
        show: {
          event: ['fileUpdated'],
          watch: ['selectedFile'],
        },
      },
      modes: [
        {
          displayName: 'Link',
          name: 'url',
          type: 'string',
          placeholder: 'e.g. https://onedrive.live.com/edit.aspx?resid=170B5C65E30736A3!257',
        },
        {
          displayName: 'ID',
          name: 'id',
          type: 'string',
          placeholder: 'e.g. 170B5C65E30736A3!257',
        },
      ],
      description: 'The file to watch for updates',
    },
    // Folder ID (Selected Folder / One Selected Folder)
    {
      displayName: 'Folder',
      name: 'folderId',
      type: 'resourceLocator',
      default: { mode: 'id', value: '' },
      required: true,
      displayOptions: {
        show: {
          watch: ['selectedFolder', 'oneSelectedFolder'],
        },
      },
      modes: [
        {
          displayName: 'Link',
          name: 'url',
          type: 'string',
          placeholder: 'e.g. https://onedrive.live.com/?id=170B5C65E30736A3%21103',
        },
        {
          displayName: 'ID',
          name: 'id',
          type: 'string',
          placeholder: 'e.g. 170B5C65E30736A3%21136',
        },
      ],
      description: 'The folder to watch',
    },
    // Folder ID (Watch Folder = true)
    {
      displayName: 'Folder',
      name: 'folderId',
      type: 'resourceLocator',
      default: { mode: 'id', value: '' },
      required: true,
      displayOptions: {
        show: {
          watchFolder: [true],
        },
      },
      modes: [
        {
          displayName: 'Link',
          name: 'url',
          type: 'string',
          placeholder: 'e.g. https://onedrive.live.com/?id=170B5C65E30736A3%21103',
        },
        {
          displayName: 'ID',
          name: 'id',
          type: 'string',
          placeholder: 'e.g. 170B5C65E30736A3%21136',
        },
      ],
      description: 'The folder to watch',
    },
    // Options (Selected Folder)
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          watch: ['selectedFolder'],
        },
      },
      options: [
        {
          displayName: 'Watch Nested Folders',
          name: 'folderChild',
          type: 'boolean',
          default: false,
          description: 'Whether to look for modified files/folders in all nested folders, rather than only direct descendants',
        },
      ],
    },
    // Options (Watch Folder = true)
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          watchFolder: [true],
        },
      },
      options: [
        {
          displayName: 'Watch Nested Folders',
          name: 'folderChild',
          type: 'boolean',
          default: false,
          description: 'Whether to look for modified files/folders in all nested folders, rather than only direct descendants',
        },
      ],
    },
  ],
  codex: {
    categories: ['Data & Storage'],
    subcategories: {
      'Data & Storage': ['Cloud Storage'],
    },
    alias: ['onedrive', 'microsoft', 'drive', 'cloud', 'storage', 'file', 'trigger'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.microsoftonedrivetrigger/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/' },
      ],
    },
  },
};

export default microsoftOneDriveTriggerNode;