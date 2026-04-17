// lib/nodes/microsoft-teams/MicrosoftTeams.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// Channel Operations
const channelOperations = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['channel'],
      },
    },
    options: [
      {
        name: 'Create',
        value: 'create',
        description: 'Create a channel',
        action: 'Create a channel',
      },
      {
        name: 'Delete',
        value: 'delete',
        description: 'Delete a channel',
        action: 'Delete a channel',
      },
      {
        name: 'Get',
        value: 'get',
        description: 'Get a channel',
        action: 'Get a channel',
      },
      {
        name: 'Get Many',
        value: 'getAll',
        description: 'Get many channels',
        action: 'Get many channels',
      },
      {
        name: 'Update',
        value: 'update',
        description: 'Update a channel',
        action: 'Update a channel',
      },
    ],
    default: 'create',
  },
];

const channelFields = [
  {
    displayName: 'Team',
    name: 'teamId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    description: 'Select a team from the list',
    displayOptions: {
      show: {
        resource: ['channel'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        placeholder: 'Select a team...',
        typeOptions: {
          searchListMethod: 'getTeams',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
        placeholder: 'e.g., 61165b04-e4cc-4026-b43f-926b4e2a7182',
      },
    ],
  },
  {
    displayName: 'Channel',
    name: 'channelId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    description: 'Select a channel from the list',
    displayOptions: {
      show: {
        resource: ['channel'],
        operation: ['delete', 'get', 'update'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        placeholder: 'Select a channel...',
        typeOptions: {
          searchListMethod: 'getChannels',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
        placeholder: 'e.g., 19:-xlxyqXNSCxpI1SDzgQ_L9ZvzSR26pgphq1BJ9y7QJE1@thread.tacv2',
      },
    ],
  },
  {
    displayName: 'Name',
    name: 'name',
    type: 'string',
    default: '',
    required: true,
    displayOptions: {
      show: {
        resource: ['channel'],
        operation: ['create'],
      },
    },
    description: 'The name of the channel',
  },
  {
    displayName: 'Options',
    name: 'options',
    type: 'collection',
    placeholder: 'Add Option',
    default: {},
    displayOptions: {
      show: {
        resource: ['channel'],
        operation: ['create'],
      },
    },
    options: [
      {
        displayName: 'Description',
        name: 'description',
        type: 'string',
        default: '',
        description: 'The description of the channel',
      },
      {
        displayName: 'Type',
        name: 'membershipType',
        type: 'options',
        options: [
          { name: 'Private', value: 'private' },
          { name: 'Standard', value: 'standard' },
        ],
        default: 'standard',
        description: 'The type of the channel',
      },
    ],
  },
  {
    displayName: 'Update Fields',
    name: 'updateFields',
    type: 'collection',
    placeholder: 'Add Field',
    default: {},
    displayOptions: {
      show: {
        resource: ['channel'],
        operation: ['update'],
      },
    },
    options: [
      {
        displayName: 'Name',
        name: 'displayName',
        type: 'string',
        default: '',
        description: 'The new name for the channel',
      },
      {
        displayName: 'Description',
        name: 'description',
        type: 'string',
        default: '',
        description: 'The new description for the channel',
      },
    ],
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    default: false,
    displayOptions: {
      show: {
        resource: ['channel'],
        operation: ['getAll'],
      },
    },
    description: 'Whether to return all results or only up to a given limit',
  },
  {
    displayName: 'Limit',
    name: 'limit',
    type: 'number',
    default: 50,
    typeOptions: { minValue: 1 },
    displayOptions: {
      show: {
        resource: ['channel'],
        operation: ['getAll'],
        returnAll: [false],
      },
    },
    description: 'Max number of results to return',
  },
];

// Channel Message Operations
const channelMessageOperations = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['channelMessage'],
      },
    },
    options: [
      {
        name: 'Create',
        value: 'create',
        description: 'Send a message to a channel',
        action: 'Send a message to a channel',
      },
      {
        name: 'Get Many',
        value: 'getAll',
        description: 'Get many messages from a channel',
        action: 'Get many messages from a channel',
      },
    ],
    default: 'create',
  },
];

const channelMessageFields = [
  {
    displayName: 'Team',
    name: 'teamId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    displayOptions: {
      show: {
        resource: ['channelMessage'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        placeholder: 'Select a team...',
        typeOptions: {
          searchListMethod: 'getTeams',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
      },
    ],
  },
  {
    displayName: 'Channel',
    name: 'channelId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    displayOptions: {
      show: {
        resource: ['channelMessage'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        placeholder: 'Select a channel...',
        typeOptions: {
          searchListMethod: 'getChannels',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
      },
    ],
  },
  {
    displayName: 'Message Type',
    name: 'messageType',
    type: 'options',
    options: [
      { name: 'Text', value: 'text' },
      { name: 'HTML', value: 'html' },
    ],
    default: 'text',
    displayOptions: {
      show: {
        resource: ['channelMessage'],
        operation: ['create'],
      },
    },
  },
  {
    displayName: 'Message',
    name: 'message',
    type: 'string',
    typeOptions: { rows: 4 },
    default: '',
    required: true,
    displayOptions: {
      show: {
        resource: ['channelMessage'],
        operation: ['create'],
      },
    },
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    default: false,
    displayOptions: {
      show: {
        resource: ['channelMessage'],
        operation: ['getAll'],
      },
    },
  },
  {
    displayName: 'Limit',
    name: 'limit',
    type: 'number',
    default: 50,
    typeOptions: { minValue: 1 },
    displayOptions: {
      show: {
        resource: ['channelMessage'],
        operation: ['getAll'],
        returnAll: [false],
      },
    },
  },
];

// Chat Operations
const chatOperations = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['chat'],
      },
    },
    options: [
      {
        name: 'Create',
        value: 'create',
        description: 'Create a chat',
        action: 'Create a chat',
      },
      {
        name: 'Get',
        value: 'get',
        description: 'Get a chat',
        action: 'Get a chat',
      },
      {
        name: 'Get Many',
        value: 'getAll',
        description: 'Get many chats',
        action: 'Get many chats',
      },
    ],
    default: 'create',
  },
];

const chatFields = [
  {
    displayName: 'Chat Type',
    name: 'chatType',
    type: 'options',
    options: [
      { name: 'One on One', value: 'oneOnOne' },
      { name: 'Group', value: 'group' },
    ],
    default: 'oneOnOne',
    required: true,
    displayOptions: {
      show: {
        resource: ['chat'],
        operation: ['create'],
      },
    },
  },
  {
    displayName: 'Members',
    name: 'members',
    type: 'string',
    default: '',
    required: true,
    displayOptions: {
      show: {
        resource: ['chat'],
        operation: ['create'],
      },
    },
    description: 'Comma-separated list of user IDs to add to the chat',
  },
  {
    displayName: 'Chat',
    name: 'chatId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    displayOptions: {
      show: {
        resource: ['chat'],
        operation: ['get'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        placeholder: 'Select a chat...',
        typeOptions: {
          searchListMethod: 'getChats',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
      },
    ],
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    default: false,
    displayOptions: {
      show: {
        resource: ['chat'],
        operation: ['getAll'],
      },
    },
  },
  {
    displayName: 'Limit',
    name: 'limit',
    type: 'number',
    default: 50,
    typeOptions: { minValue: 1 },
    displayOptions: {
      show: {
        resource: ['chat'],
        operation: ['getAll'],
        returnAll: [false],
      },
    },
  },
];

// Chat Message Operations
const chatMessageOperations = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['chatMessage'],
      },
    },
    options: [
      {
        name: 'Create',
        value: 'create',
        description: 'Send a message to a chat',
        action: 'Send a message to a chat',
      },
      {
        name: 'Get',
        value: 'get',
        description: 'Get a message from a chat',
        action: 'Get a message from a chat',
      },
      {
        name: 'Get Many',
        value: 'getAll',
        description: 'Get many messages from a chat',
        action: 'Get many messages from a chat',
      },
    ],
    default: 'create',
  },
];

const chatMessageFields = [
  {
    displayName: 'Chat',
    name: 'chatId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    displayOptions: {
      show: {
        resource: ['chatMessage'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        placeholder: 'Select a chat...',
        typeOptions: {
          searchListMethod: 'getChats',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
      },
    ],
  },
  {
    displayName: 'Message Type',
    name: 'messageType',
    type: 'options',
    options: [
      { name: 'Text', value: 'text' },
      { name: 'HTML', value: 'html' },
    ],
    default: 'text',
    displayOptions: {
      show: {
        resource: ['chatMessage'],
        operation: ['create'],
      },
    },
  },
  {
    displayName: 'Message',
    name: 'message',
    type: 'string',
    typeOptions: { rows: 4 },
    default: '',
    required: true,
    displayOptions: {
      show: {
        resource: ['chatMessage'],
        operation: ['create'],
      },
    },
  },
  {
    displayName: 'Message ID',
    name: 'messageId',
    type: 'string',
    default: '',
    required: true,
    displayOptions: {
      show: {
        resource: ['chatMessage'],
        operation: ['get'],
      },
    },
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    default: false,
    displayOptions: {
      show: {
        resource: ['chatMessage'],
        operation: ['getAll'],
      },
    },
  },
  {
    displayName: 'Limit',
    name: 'limit',
    type: 'number',
    default: 50,
    typeOptions: { minValue: 1 },
    displayOptions: {
      show: {
        resource: ['chatMessage'],
        operation: ['getAll'],
        returnAll: [false],
      },
    },
  },
];

// Team Operations
const teamOperations = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['team'],
      },
    },
    options: [
      {
        name: 'Get',
        value: 'get',
        description: 'Get a team',
        action: 'Get a team',
      },
      {
        name: 'Get Many',
        value: 'getAll',
        description: 'Get many teams',
        action: 'Get many teams',
      },
    ],
    default: 'get',
  },
];

const teamFields = [
  {
    displayName: 'Team',
    name: 'teamId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    displayOptions: {
      show: {
        resource: ['team'],
        operation: ['get'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        placeholder: 'Select a team...',
        typeOptions: {
          searchListMethod: 'getTeams',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
      },
    ],
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    default: false,
    displayOptions: {
      show: {
        resource: ['team'],
        operation: ['getAll'],
      },
    },
  },
  {
    displayName: 'Limit',
    name: 'limit',
    type: 'number',
    default: 50,
    typeOptions: { minValue: 1 },
    displayOptions: {
      show: {
        resource: ['team'],
        operation: ['getAll'],
        returnAll: [false],
      },
    },
  },
];

// Team Member Operations
const teamMemberOperations = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['teamMember'],
      },
    },
    options: [
      {
        name: 'Add',
        value: 'add',
        description: 'Add a member to a team',
        action: 'Add a member to a team',
      },
      {
        name: 'Get Many',
        value: 'getAll',
        description: 'Get many team members',
        action: 'Get many team members',
      },
    ],
    default: 'add',
  },
];

const teamMemberFields = [
  {
    displayName: 'Team',
    name: 'teamId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    displayOptions: {
      show: {
        resource: ['teamMember'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        placeholder: 'Select a team...',
        typeOptions: {
          searchListMethod: 'getTeams',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
      },
    ],
  },
  {
    displayName: 'User ID',
    name: 'userId',
    type: 'string',
    default: '',
    required: true,
    displayOptions: {
      show: {
        resource: ['teamMember'],
        operation: ['add'],
      },
    },
    description: 'The ID of the user to add to the team',
  },
  {
    displayName: 'Role',
    name: 'role',
    type: 'options',
    options: [
      { name: 'Member', value: 'member' },
      { name: 'Owner', value: 'owner' },
    ],
    default: 'member',
    displayOptions: {
      show: {
        resource: ['teamMember'],
        operation: ['add'],
      },
    },
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    default: false,
    displayOptions: {
      show: {
        resource: ['teamMember'],
        operation: ['getAll'],
      },
    },
  },
  {
    displayName: 'Limit',
    name: 'limit',
    type: 'number',
    default: 50,
    typeOptions: { minValue: 1 },
    displayOptions: {
      show: {
        resource: ['teamMember'],
        operation: ['getAll'],
        returnAll: [false],
      },
    },
  },
];

export const microsoftTeamsNode: INodeTypeDescription = {
  displayName: 'Microsoft Teams',
  name: 'microsoftTeams',
  icon: 'file:teams.svg',
  group: ['input'],
  version: 1,
  subtitle: '={{ $parameter["operation"] + ": " + $parameter["resource"] }}',
  description: 'Consume Microsoft Teams API',
  defaults: {
    name: 'Microsoft Teams',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'microsoftTeamsOAuth2Api',
      required: true,
    },
  ],
  requestDefaults: {
    baseURL: 'https://graph.microsoft.com/v1.0',
  },
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Channel', value: 'channel' },
        { name: 'Channel Message', value: 'channelMessage' },
        { name: 'Chat', value: 'chat' },
        { name: 'Chat Message', value: 'chatMessage' },
        { name: 'Team', value: 'team' },
        { name: 'Team Member', value: 'teamMember' },
      ],
      default: 'channel',
    },
    ...channelOperations,
    ...channelFields,
    ...channelMessageOperations,
    ...channelMessageFields,
    ...chatOperations,
    ...chatFields,
    ...chatMessageOperations,
    ...chatMessageFields,
    ...teamOperations,
    ...teamFields,
    ...teamMemberOperations,
    ...teamMemberFields,
  ],
};
