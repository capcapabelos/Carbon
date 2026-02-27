// lib/nodes/insuite/alert/Alert.node.ts
import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const alertNode: INodeTypeDescription = {
  displayName: 'Alert',
  name: 'alert',
  icon: 'file:alert.svg',
  group: ['output'],
  version: [1],
  subtitle: '={{$parameter["operation"]}}',
  description: 'Send notifications — in-app alerts, email, Slack, or webhook callbacks',
  defaults: { name: 'Alert' },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [],
  properties: [
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Send Notification', value: 'notify', description: 'Send an alert notification', action: 'Send a notification' },
        { name: 'Create Rule', value: 'create', description: 'Create a persistent alert rule', action: 'Create an alert rule' },
        { name: 'List Active', value: 'list', description: 'List all active/triggered alerts', action: 'List active alerts' },
        { name: 'Acknowledge', value: 'acknowledge', description: 'Mark an alert as acknowledged', action: 'Acknowledge an alert' },
        { name: 'Resolve', value: 'resolve', description: 'Mark an alert as resolved', action: 'Resolve an alert' },
      ],
      default: 'notify',
    },
    { displayName: 'Channel', name: 'channel', type: 'options',
      displayOptions: { show: { operation: ['notify', 'create'] } },
      options: [
        { name: 'In-App', value: 'inApp' }, { name: 'Email', value: 'email' },
        { name: 'Slack', value: 'slack' }, { name: 'Webhook', value: 'webhook' },
      ], default: 'inApp' },
    { displayName: 'Severity', name: 'severity', type: 'options',
      displayOptions: { show: { operation: ['notify', 'create'] } },
      options: [
        { name: 'Info', value: 'info' }, { name: 'Warning', value: 'warning' },
        { name: 'Critical', value: 'critical' }, { name: 'Success', value: 'success' },
      ], default: 'warning' },
    { displayName: 'Message', name: 'message', type: 'string', typeOptions: { rows: 3 }, default: '',
      displayOptions: { show: { operation: ['notify', 'create'] } },
      placeholder: '{{type.name}} health dropped to {{health}}%' },
    { displayName: 'Alert ID', name: 'alertId', type: 'string', default: '',
      displayOptions: { show: { operation: ['acknowledge', 'resolve'] } } },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: { 'Core Nodes': ['Output'] },
    alias: ['notification', 'warning', 'alarm', 'notify', 'monitor'],
  },
};