// lib/nodes/microsoft-todo/MicrosoftToDo.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// Linked Resource Operations
const linkedResourceOperations = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['linkedResource'],
      },
    },
    options: [
      {
        name: 'Create',
        value: 'create',
        action: 'Create a linked resource',
      },
      {
        name: 'Delete',
        value: 'delete',
        action: 'Delete a linked resource',
      },
      {
        name: 'Get',
        value: 'get',
        action: 'Get a linked resource',
      },
      {
        name: 'Get Many',
        value: 'getAll',
        action: 'Get many linked resources',
      },
      {
        name: 'Update',
        value: 'update',
        action: 'Update a linked resource',
      },
    ],
    default: 'get',
  },
];

const linkedResourceFields = [
  {
    displayName: 'Task List Name or ID',
    name: 'taskListId',
    type: 'options',
    description: 'Choose from the list, or specify an ID using an expression',
    typeOptions: {
      loadOptionsMethod: 'getTaskLists',
    },
    displayOptions: {
      show: {
        operation: ['create', 'delete', 'get', 'getAll', 'update'],
        resource: ['linkedResource'],
      },
    },
    required: true,
    default: '',
  },
  {
    displayName: 'Task ID',
    name: 'taskId',
    type: 'string',
    displayOptions: {
      show: {
        operation: ['create', 'delete', 'get', 'getAll', 'update'],
        resource: ['linkedResource'],
      },
    },
    required: true,
    default: '',
  },
  {
    displayName: 'Name',
    name: 'displayName',
    type: 'string',
    default: '',
    displayOptions: {
      show: {
        operation: ['create'],
        resource: ['linkedResource'],
      },
    },
    description: 'Field indicating title of the linked entity',
  },
  {
    displayName: 'Application Name',
    name: 'applicationName',
    type: 'string',
    displayOptions: {
      show: {
        operation: ['create'],
        resource: ['linkedResource'],
      },
    },
    required: true,
    default: '',
    description: 'App name of the source that is sending the linked entity',
  },
  {
    displayName: 'Additional Fields',
    name: 'additionalFields',
    type: 'collection',
    placeholder: 'Add Field',
    default: {},
    displayOptions: {
      show: {
        resource: ['linkedResource'],
        operation: ['create'],
      },
    },
    options: [
      {
        displayName: 'External ID',
        name: 'externalId',
        type: 'string',
        default: '',
        description: 'ID of the object that is associated with this task on the third-party/partner system',
      },
      {
        displayName: 'Web URL',
        name: 'webUrl',
        type: 'string',
        default: '',
        description: 'Deeplink to the linked entity',
      },
    ],
  },
  {
    displayName: 'Linked Resource ID',
    name: 'linkedResourceId',
    type: 'string',
    displayOptions: {
      show: {
        resource: ['linkedResource'],
        operation: ['delete', 'get', 'update'],
      },
    },
    default: '',
    required: true,
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    displayOptions: {
      show: {
        resource: ['linkedResource'],
        operation: ['getAll'],
      },
    },
    default: false,
    description: 'Whether to return all results or only up to a given limit',
  },
  {
    displayName: 'Limit',
    name: 'limit',
    type: 'number',
    displayOptions: {
      show: {
        resource: ['linkedResource'],
        operation: ['getAll'],
        returnAll: [false],
      },
    },
    typeOptions: {
      minValue: 1,
      maxValue: 100,
    },
    default: 50,
    description: 'Max number of results to return',
  },
  {
    displayName: 'Update Fields',
    name: 'updateFields',
    type: 'collection',
    placeholder: 'Add Field',
    default: {},
    displayOptions: {
      show: {
        resource: ['linkedResource'],
        operation: ['update'],
      },
    },
    options: [
      {
        displayName: 'Application Name',
        name: 'applicationName',
        type: 'string',
        default: '',
        description: 'App name of the source that is sending the linked entity',
      },
      {
        displayName: 'Name',
        name: 'displayName',
        type: 'string',
        default: '',
        description: 'Field indicating title of the linked entity',
      },
      {
        displayName: 'External ID',
        name: 'externalId',
        type: 'string',
        default: '',
        description: 'ID of the object that is associated with this task on the third-party/partner system',
      },
      {
        displayName: 'Web URL',
        name: 'webUrl',
        type: 'string',
        default: '',
        description: 'Deeplink to the linked entity',
      },
    ],
  },
];

// Task Operations
const taskOperations = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['task'],
      },
    },
    options: [
      {
        name: 'Create',
        value: 'create',
        action: 'Create a task',
      },
      {
        name: 'Delete',
        value: 'delete',
        action: 'Delete a task',
      },
      {
        name: 'Get',
        value: 'get',
        action: 'Get a task',
      },
      {
        name: 'Get Many',
        value: 'getAll',
        action: 'Get many tasks',
      },
      {
        name: 'Update',
        value: 'update',
        action: 'Update a task',
      },
    ],
    default: 'get',
  },
];

const taskFields = [
  {
    displayName: 'List Name or ID',
    name: 'taskListId',
    type: 'options',
    typeOptions: {
      loadOptionsMethod: 'getTaskLists',
    },
    displayOptions: {
      show: {
        operation: ['create', 'delete', 'get', 'getAll', 'update'],
        resource: ['task'],
      },
    },
    required: true,
    default: '',
    description: 'The identifier of the list, unique in the user\'s mailbox',
  },
  {
    displayName: 'Subject',
    name: 'title',
    type: 'string',
    displayOptions: {
      show: {
        operation: ['create'],
        resource: ['task'],
      },
    },
    required: true,
    default: '',
    description: 'A brief description of the task',
  },
  {
    displayName: 'Additional Fields',
    name: 'additionalFields',
    type: 'collection',
    placeholder: 'Add Field',
    default: {},
    displayOptions: {
      show: {
        resource: ['task'],
        operation: ['create'],
      },
    },
    options: [
      {
        displayName: 'Content',
        name: 'content',
        type: 'string',
        default: '',
        description: 'The content of the task',
      },
      {
        displayName: 'Due',
        name: 'dueDateTime',
        type: 'dateTime',
        default: '',
        description: 'The date in the specified time zone that the task is to be finished',
      },
      {
        displayName: 'Reminder',
        name: 'reminderDateTime',
        type: 'dateTime',
        default: '',
        description: 'The date in the specified time zone that the task is to be reminded',
      },
      {
        displayName: 'Importance',
        name: 'importance',
        type: 'options',
        options: [
          { name: 'Low', value: 'low' },
          { name: 'Normal', value: 'normal' },
          { name: 'High', value: 'high' },
        ],
        default: 'normal',
        description: 'The importance of the task',
      },
      {
        displayName: 'Status',
        name: 'status',
        type: 'options',
        options: [
          { name: 'Not Started', value: 'notStarted' },
          { name: 'In Progress', value: 'inProgress' },
          { name: 'Completed', value: 'completed' },
          { name: 'Waiting On Others', value: 'waitingOnOthers' },
          { name: 'Deferred', value: 'deferred' },
        ],
        default: 'notStarted',
        description: 'Indicates the state or progress of the task',
      },
    ],
  },
  {
    displayName: 'Task ID',
    name: 'taskId',
    type: 'string',
    displayOptions: {
      show: {
        operation: ['delete', 'get', 'update'],
        resource: ['task'],
      },
    },
    required: true,
    default: '',
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    displayOptions: {
      show: {
        resource: ['task'],
        operation: ['getAll'],
      },
    },
    default: false,
    description: 'Whether to return all results or only up to a given limit',
  },
  {
    displayName: 'Limit',
    name: 'limit',
    type: 'number',
    displayOptions: {
      show: {
        resource: ['task'],
        operation: ['getAll'],
        returnAll: [false],
      },
    },
    typeOptions: {
      minValue: 1,
      maxValue: 100,
    },
    default: 50,
    description: 'Max number of results to return',
  },
  {
    displayName: 'Update Fields',
    name: 'updateFields',
    type: 'collection',
    placeholder: 'Add Field',
    default: {},
    displayOptions: {
      show: {
        resource: ['task'],
        operation: ['update'],
      },
    },
    options: [
      {
        displayName: 'Content',
        name: 'content',
        type: 'string',
        default: '',
        description: 'The content of the task',
      },
      {
        displayName: 'Due Date Time',
        name: 'dueDateTime',
        type: 'dateTime',
        default: '',
        description: 'The date in the specified time zone that the task is to be finished',
      },
      {
        displayName: 'Reminder',
        name: 'reminderDateTime',
        type: 'dateTime',
        default: '',
        description: 'The date in the specified time zone that the task is to be reminded',
      },
      {
        displayName: 'Importance',
        name: 'importance',
        type: 'options',
        options: [
          { name: 'Low', value: 'low' },
          { name: 'Normal', value: 'normal' },
          { name: 'High', value: 'high' },
        ],
        default: 'normal',
        description: 'The importance of the task',
      },
      {
        displayName: 'Status',
        name: 'status',
        type: 'options',
        options: [
          { name: 'Not Started', value: 'notStarted' },
          { name: 'In Progress', value: 'inProgress' },
          { name: 'Completed', value: 'completed' },
          { name: 'Waiting On Others', value: 'waitingOnOthers' },
          { name: 'Deferred', value: 'deferred' },
        ],
        default: 'notStarted',
        description: 'Indicates the state or progress of the task',
      },
      {
        displayName: 'Subject',
        name: 'title',
        type: 'string',
        default: '',
        description: 'A brief description of the task',
      },
    ],
  },
];

// List Operations
const listOperations = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['list'],
      },
    },
    options: [
      {
        name: 'Create',
        value: 'create',
        action: 'Create a list',
      },
      {
        name: 'Delete',
        value: 'delete',
        action: 'Delete a list',
      },
      {
        name: 'Get',
        value: 'get',
        action: 'Get a list',
      },
      {
        name: 'Get Many',
        value: 'getAll',
        action: 'Get many lists',
      },
      {
        name: 'Update',
        value: 'update',
        action: 'Update a list',
      },
    ],
    default: 'get',
  },
];

const listFields = [
  {
    displayName: 'List Name',
    name: 'displayName',
    type: 'string',
    displayOptions: {
      show: {
        operation: ['create'],
        resource: ['list'],
      },
    },
    required: true,
    default: '',
    description: 'List display name',
  },
  {
    displayName: 'List ID',
    name: 'listId',
    type: 'string',
    displayOptions: {
      show: {
        operation: ['delete', 'get', 'update'],
        resource: ['list'],
      },
    },
    required: true,
    default: '',
    description: 'The identifier of the list, unique in the user\'s mailbox',
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    displayOptions: {
      show: {
        resource: ['list'],
        operation: ['getAll'],
      },
    },
    default: false,
    description: 'Whether to return all results or only up to a given limit',
  },
  {
    displayName: 'Limit',
    name: 'limit',
    type: 'number',
    displayOptions: {
      show: {
        resource: ['list'],
        operation: ['getAll'],
        returnAll: [false],
      },
    },
    typeOptions: {
      minValue: 1,
      maxValue: 100,
    },
    default: 50,
    description: 'Max number of results to return',
  },
  {
    displayName: 'New List Name',
    name: 'displayName',
    type: 'string',
    displayOptions: {
      show: {
        operation: ['update'],
        resource: ['list'],
      },
    },
    required: true,
    default: '',
    description: 'List display name',
  },
];

export const microsoftToDoNode: INodeTypeDescription = {
  displayName: 'Microsoft To Do',
  name: 'microsoftToDo',
  icon: 'file:todo.svg',
  group: ['input'],
  version: 1,
  subtitle: '={{ $parameter["operation"] + ": " + $parameter["resource"] }}',
  description: 'Consume Microsoft To Do API',
  defaults: {
    name: 'Microsoft To Do',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'microsoftToDoOAuth2Api',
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
        { name: 'Linked Resource', value: 'linkedResource' },
        { name: 'List', value: 'list' },
        { name: 'Task', value: 'task' },
      ],
      default: 'task',
    },
    ...linkedResourceOperations,
    ...linkedResourceFields,
    ...taskOperations,
    ...taskFields,
    ...listOperations,
    ...listFields,
  ],
};
