import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const alertReportNode: INodeTypeDescription = {
  displayName: 'Alert & Report',
  name: 'storely-insuite.alertReport',
  icon: 'fa:bell',
  iconColor: '#f59e0b',
  group: ['output'],
  version: [1],
  defaultVersion: 1,
  description: 'Send alerts, log events, and generate reports from workflow data',
  defaults: { name: 'Alert & Report' },
  inputs: ['main'],
  outputs: ['main'],
  credentials: [],
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Alert', value: 'alert', description: 'Send notifications via multiple channels' },
        { name: 'Event Log', value: 'eventLog', description: 'Record events and decisions for audit' },
        { name: 'Dashboard Query', value: 'dashboardQuery', description: 'Query dashboard data' },
      ],
      default: 'alert',
    },
    // Alert operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['alert'] } },
      options: [
        { name: 'Send Alert', value: 'send', description: 'Send an alert notification' },
      ],
      default: 'send',
    },
    // Event Log operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['eventLog'] } },
      options: [
        { name: 'Log Event', value: 'log', description: 'Record an event entry' },
        { name: 'Log Decision', value: 'decision', description: 'Record a workflow decision' },
      ],
      default: 'log',
    },
    // Dashboard operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['dashboardQuery'] } },
      options: [
        { name: 'Query', value: 'query', description: 'Query dashboard widget data' },
      ],
      default: 'query',
    },
    // Alert params
    { displayName: 'Channel', name: 'channel', type: 'options', options: [{ name: 'In-App', value: 'inApp' }, { name: 'Email', value: 'email' }, { name: 'Slack', value: 'slack' }, { name: 'Webhook', value: 'webhook' }], default: 'inApp', displayOptions: { show: { resource: ['alert'] } } },
    { displayName: 'Severity', name: 'severity', type: 'options', options: [{ name: 'Info', value: 'info' }, { name: 'Warning', value: 'warning' }, { name: 'Critical', value: 'critical' }, { name: 'Success', value: 'success' }], default: 'info', displayOptions: { show: { resource: ['alert', 'eventLog'] } } },
    { displayName: 'Message', name: 'message', type: 'string', default: '', required: true, typeOptions: { rows: 3 }, description: 'Alert message or event description' },
    { displayName: 'Title', name: 'title', type: 'string', default: '', displayOptions: { show: { resource: ['alert'] } } },
    { displayName: 'Webhook URL', name: 'webhookUrl', type: 'string', default: '', displayOptions: { show: { channel: ['webhook'] } } },
    // Event Log params
    { displayName: 'Event Type', name: 'eventType', type: 'options', options: [{ name: 'Action', value: 'action' }, { name: 'Anomaly', value: 'anomaly' }, { name: 'Threshold', value: 'threshold' }, { name: 'Workflow', value: 'workflow' }, { name: 'System', value: 'system' }], default: 'workflow', displayOptions: { show: { resource: ['eventLog'] } } },
    { displayName: 'Rationale', name: 'rationale', type: 'string', default: '', displayOptions: { show: { resource: ['eventLog'], operation: ['decision'] } }, description: 'Why this decision was made' },
    { displayName: 'Metadata', name: 'metadata', type: 'json', default: '{}', description: 'Additional context as JSON' },
    // Dashboard params
    { displayName: 'Source Type', name: 'sourceType', type: 'options', options: [{ name: 'Dataset', value: 'datasets' }, { name: 'Object Type', value: 'object_type' }, { name: 'Objects', value: 'objects' }, { name: 'Twin Graph', value: 'twin_graph' }], default: 'datasets', displayOptions: { show: { resource: ['dashboardQuery'] } } },
    { displayName: 'Source ID', name: 'sourceId', type: 'string', default: '', displayOptions: { show: { resource: ['dashboardQuery'] } } },
  ],
  codex: {
    categories: ['StorelyAI', 'In-Suite'],
    alias: ['alert', 'notification', 'report', 'event', 'log', 'dashboard'],
  },
};
