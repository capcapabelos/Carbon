// lib/nodes/jira/JiraTrigger.node.ts
// Jira Trigger - Starts the workflow when Jira events occur

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
const jiraIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiBmaWxsPSIjZmZmIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiB2aWV3Qm94PSIwIDAgNjguMjUgNzEuMjUiPjx1c2UgeGxpbms6aHJlZj0iI2EiIHg9IjMuMTI1IiB5PSIzLjEyNSIvPjxkZWZzPjxsaW5lYXJHcmFkaWVudCBpZD0iYiIgeDE9IjkxLjklIiB4Mj0iMjguNDklIiB5MT0iNDAuMjIlIiB5Mj0iODEuNjMlIj48c3RvcCBvZmZzZXQ9IjE4JSIgc3RvcC1jb2xvcj0iIzAwNTJjYyIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzI2ODRmZiIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJjIiB4MT0iOC43JSIgeDI9IjcyLjI2JSIgeTE9IjU5LjE3JSIgeTI9IjE3Ljk5JSI+PHN0b3Agb2Zmc2V0PSIxOCUiIHN0b3AtY29sb3I9IiMwMDUyY2MiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMyNjg0ZmYiLz48L2xpbmVhckdyYWRpZW50PjwvZGVmcz48c3ltYm9sIGlkPSJhIiBvdmVyZmxvdz0idmlzaWJsZSI+PGcgZmlsbC1ydWxlPSJub256ZXJvIiBzdHJva2U9Im5vbmUiPjxwYXRoIGZpbGw9IiMyNjg0ZmYiIGQ9Ik02MS4xNjEgMzAuMjExIDMwLjk1IDAgLjc0IDMwLjIxMWEyLjU0IDIuNTQgMCAwIDAgMCAzLjU4MWwzMC4yMTEgMzAuMjEgMzAuMjExLTMwLjIxYTIuNTQgMi41NCAwIDAgMCAwLTMuNTgxek0zMC45NSA0MS40NmwtOS40NjItOS40NjIgOS40NjItOS40NjIgOS40NjIgOS40NjJ6Ii8+PHBhdGggZmlsbD0idXJsKCNiKSIgZD0iTTMwLjk1IDIyLjU5OUMyNC43NTUgMTYuNDA1IDI0LjcyNCA2LjM3IDMwLjg4MS4xMzhMMTAuMTE0IDIwLjc3NGwxMS4yNjggMTEuMjY4eiIvPjxwYXRoIGZpbGw9InVybCgjYykiIGQ9Ik00MC40MzcgMzEuOTczIDMwLjk1IDQxLjQ2YTE1LjkzIDE1LjkzIDAgMCAxIDAgMjIuNTM2bDIwLjc0OS0yMC43NDl6Ii8+PC9nPjwvc3ltYm9sPjwvc3ZnPg==';

/**
 * Jira Trigger Node - Starts the workflow when Jira events occur
 */
export const jiraTriggerNode: INodeTypeDescription = {
  displayName: 'Jira Trigger',
  name: 'n8n-nodes-base.jiraTrigger',
  icon: jiraIcon,
  iconColor: '#0052CC',
  group: ['trigger'],
  version: [1, 1.1],
  defaultVersion: 1.1,
  subtitle: '',
  description: 'Starts the workflow when Jira events occur',
  defaults: {
    name: 'Jira Trigger',
  },

  credentials: [
    {
      name: 'jiraSoftwareCloudApi',
      displayName: 'Credentials to Connect to Jira',
      required: true,
      displayOptions: {
        show: {
          jiraVersion: ['cloud'],
        },
      },
    },
    {
      name: 'jiraSoftwareServerApi',
      displayName: 'Credentials to Connect to Jira',
      required: true,
      displayOptions: {
        show: {
          jiraVersion: ['server'],
        },
      },
    },
    {
      name: 'jiraSoftwareServerPatApi',
      displayName: 'Credentials to Connect to Jira',
      required: true,
      displayOptions: {
        show: {
          jiraVersion: ['serverPat'],
        },
      },
    },
    {
      name: 'httpQueryAuth',
      displayName: 'Credentials to Authenticate Webhook',
      displayOptions: {
        show: {
          authenticateWebhook: [true],
        },
      },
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

  inputs: [],
  outputs: ['main'],

  codex: {
    categories: ['Development', 'Productivity'],
    alias: ['atlassian', 'issue', 'ticket', 'webhook', 'event'],
  },

  // Panel de configuración del trigger
  triggerPanel: {
    header: 'Jira Webhook',
    executionsHelp: {
      inactive: "Jira Trigger will listen for events. While testing, click 'execute step' and then trigger an event in Jira to see it here.",
      active: "Jira Trigger is now active and will automatically execute when events occur in Jira.",
    },
    activationHint: "Once you've finished building your workflow, publish it to have it listen for Jira events.",
  },

  properties: [
    // ---------- Jira Version ----------
    {
      displayName: 'Jira Version',
      name: 'jiraVersion',
      type: 'options',
      options: [
        {
          name: 'Cloud',
          value: 'cloud',
        },
        {
          name: 'Server (Self Hosted)',
          value: 'server',
        },
        {
          name: 'Server (Pat) (Self Hosted)',
          value: 'serverPat',
        },
      ],
      default: 'cloud',
    },

    // ---------- Authenticate Webhook ----------
    {
      displayName: 'Authenticate Incoming Webhook',
      name: 'authenticateWebhook',
      type: 'boolean',
      default: false,
      description: 'Whether authentication should be activated for the incoming webhooks (makes it more secure)',
    },

    // ---------- Events ----------
    {
      displayName: 'Events',
      name: 'events',
      type: 'multiOptions',
      options: [
        {
          name: '*',
          value: '*',
        },
        {
          name: 'Board Configuration Changed',
          value: 'board_configuration_changed',
        },
        {
          name: 'Board Created',
          value: 'board_created',
        },
        {
          name: 'Board Deleted',
          value: 'board_deleted',
        },
        {
          name: 'Board Updated',
          value: 'board_updated',
        },
        {
          name: 'Comment Created',
          value: 'comment_created',
        },
        {
          name: 'Comment Deleted',
          value: 'comment_deleted',
        },
        {
          name: 'Comment Updated',
          value: 'comment_updated',
        },
        {
          name: 'Issue Created',
          value: 'jira:issue_created',
        },
        {
          name: 'Issue Deleted',
          value: 'jira:issue_deleted',
        },
        {
          name: 'Issue Link Created',
          value: 'issuelink_created',
        },
        {
          name: 'Issue Link Deleted',
          value: 'issuelink_deleted',
        },
        {
          name: 'Issue Updated',
          value: 'jira:issue_updated',
        },
        {
          name: 'Option Attachments Changed',
          value: 'option_attachments_changed',
        },
        {
          name: 'Option Issue Links Changed',
          value: 'option_issuelinks_changed',
        },
        {
          name: 'Option Subtasks Changed',
          value: 'option_subtasks_changed',
        },
        {
          name: 'Option Timetracking Changed',
          value: 'option_timetracking_changed',
        },
        {
          name: 'Option Unassigned Issues Changed',
          value: 'option_unassigned_issues_changed',
        },
        {
          name: 'Option Voting Changed',
          value: 'option_voting_changed',
        },
        {
          name: 'Option Watching Changed',
          value: 'option_watching_changed',
        },
        {
          name: 'Project Created',
          value: 'project_created',
        },
        {
          name: 'Project Deleted',
          value: 'project_deleted',
        },
        {
          name: 'Project Updated',
          value: 'project_updated',
        },
        {
          name: 'Sprint Closed',
          value: 'sprint_closed',
        },
        {
          name: 'Sprint Created',
          value: 'sprint_created',
        },
        {
          name: 'Sprint Deleted',
          value: 'sprint_deleted',
        },
        {
          name: 'Sprint Started',
          value: 'sprint_started',
        },
        {
          name: 'Sprint Updated',
          value: 'sprint_updated',
        },
        {
          name: 'User Created',
          value: 'user_created',
        },
        {
          name: 'User Deleted',
          value: 'user_deleted',
        },
        {
          name: 'User Updated',
          value: 'user_updated',
        },
        {
          name: 'Version Created',
          value: 'jira:version_created',
        },
        {
          name: 'Version Deleted',
          value: 'jira:version_deleted',
        },
        {
          name: 'Version Moved',
          value: 'jira:version_moved',
        },
        {
          name: 'Version Released',
          value: 'jira:version_released',
        },
        {
          name: 'Version Unreleased',
          value: 'jira:version_unreleased',
        },
        {
          name: 'Version Updated',
          value: 'jira:version_updated',
        },
        {
          name: 'Worklog Created',
          value: 'worklog_created',
        },
        {
          name: 'Worklog Deleted',
          value: 'worklog_deleted',
        },
        {
          name: 'Worklog Updated',
          value: 'worklog_updated',
        },
      ],
      required: true,
      default: [],
      description: 'The events to listen to',
    },

    // ---------- Additional Fields ----------
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      options: [
        {
          displayName: 'Exclude Body',
          name: 'excludeBody',
          type: 'boolean',
          default: false,
          description: 'Whether a request with empty body will be sent to the URL. Leave unchecked if you want to receive JSON.',
        },
        {
          displayName: 'Filter',
          name: 'filter',
          type: 'string',
          default: '',
          placeholder: 'Project = JRA AND resolution = Fixed',
          description: 'You can specify a JQL query to send only events triggered by matching issues. The JQL filter only applies to events under the Issue and Comment columns.',
        },
        {
          displayName: 'Include Fields',
          name: 'includeFields',
          type: 'multiOptions',
          options: [
            {
              name: 'Attachment ID',
              value: 'attachment.id',
            },
            {
              name: 'Board ID',
              value: 'board.id',
            },
            {
              name: 'Comment ID',
              value: 'comment.id',
            },
            {
              name: 'Issue ID',
              value: 'issue.id',
            },
            {
              name: 'Merge Version ID',
              value: 'mergeVersion.id',
            },
            {
              name: 'Modified User Account ID',
              value: 'modifiedUser.accountId',
            },
            {
              name: 'Modified User Key',
              value: 'modifiedUser.key',
            },
            {
              name: 'Modified User Name',
              value: 'modifiedUser.name',
            },
            {
              name: 'Project ID',
              value: 'project.id',
            },
            {
              name: 'Project Key',
              value: 'project.key',
            },
            {
              name: 'Property Key',
              value: 'property.key',
            },
            {
              name: 'Sprint ID',
              value: 'sprint.id',
            },
            {
              name: 'Version ID',
              value: 'version.id',
            },
            {
              name: 'Worklog ID',
              value: 'worklog.id',
            },
          ],
          default: [],
        },
      ],
    },
  ],
};

export default jiraTriggerNode;
