// lib/nodes/figma/FigmaTrigger.node.ts
import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';
import figmaIcon from './figma.svg';

export const figmaTriggerNode: INodeTypeDescription = {
  displayName: 'Figma Trigger (Beta)',
  name: 'figmaTrigger',
  icon: figmaIcon,
  group: ['trigger'],
  version: 1,
  subtitle: '={{$parameter["triggerOn"]}}',
  description: 'Starts the workflow when Figma events occur',
  defaults: { name: 'Figma Trigger (Beta)' },
  inputs: [],
  outputs: ['main'],
  credentials: [
    {
      name: 'figmaApi',
      required: true,
    },
  ],
  webhooks: [
    {
      name: 'default',
      httpMethod: 'POST',
      responseMode: 'onReceived',
      path: 'webhook',
    },
  ],
  properties: [
    {
      displayName: 'Team ID',
      name: 'teamId',
      type: 'string',
      required: true,
      default: '',
      description: 'Trigger will monitor this Figma Team for changes. Team ID can be found in the URL of a Figma Team page: figma.com/files/team/{TEAM-ID}/.',
    },
    {
      displayName: 'Trigger On',
      name: 'triggerOn',
      type: 'options',
      options: [
        {
          name: 'File Commented',
          value: 'fileComment',
          description: 'Triggers when someone comments on a file',
        },
        {
          name: 'File Deleted',
          value: 'fileDelete',
          description: 'Triggers whenever a file has been deleted. Does not trigger on all files within a folder if the folder is deleted.',
        },
        {
          name: 'File Updated',
          value: 'fileUpdate',
          description: 'Triggers whenever a file saves or is deleted. This occurs whenever a file is closed or within 30 seconds after changes.',
        },
        {
          name: 'File Version Updated',
          value: 'fileVersionUpdate',
          description: 'Triggers whenever a named version is created in the version history of a file',
        },
        {
          name: 'Library Publish',
          value: 'libraryPublish',
          description: 'Triggers whenever a library file is published',
        },
      ],
      default: '',
      required: true,
    },
  ],
};