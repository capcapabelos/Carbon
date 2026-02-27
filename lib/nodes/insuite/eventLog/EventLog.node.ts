// lib/nodes/insuite/eventLog/EventLog.node.ts
import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const eventLogNode: INodeTypeDescription = {
  displayName: 'Event Log',
  name: 'eventLog',
  icon: 'file:eventLog.svg',
  group: ['output'],
  version: [1],
  subtitle: '={{$parameter["operation"]}}',
  description: 'Write events, decisions, and audit entries to the canvas event log',
  defaults: { name: 'Event Log' },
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
        { name: 'Log Event', value: 'log', description: 'Record an event with metadata', action: 'Log an event' },
        { name: 'Log Decision', value: 'decision', description: 'Record a decision with rationale', action: 'Log a decision' },
        { name: 'Query Events', value: 'query', description: 'Search and filter event history', action: 'Query events' },
        { name: 'Export Audit Trail', value: 'export', description: 'Export events as JSON/CSV', action: 'Export audit trail' },
      ],
      default: 'log',
    },
    { displayName: 'Event Type', name: 'eventType', type: 'options',
      displayOptions: { show: { operation: ['log'] } },
      options: [
        { name: 'Action Executed', value: 'action' }, { name: 'Anomaly Detected', value: 'anomaly' },
        { name: 'Threshold Breached', value: 'threshold' }, { name: 'Workflow Completed', value: 'workflow' },
        { name: 'User Decision', value: 'userDecision' }, { name: 'System Event', value: 'system' },
        { name: 'Custom', value: 'custom' },
      ], default: 'action' },
    { displayName: 'Message', name: 'message', type: 'string', typeOptions: { rows: 3 }, default: '',
      displayOptions: { show: { operation: ['log', 'decision'] } } },
    { displayName: 'Severity', name: 'severity', type: 'options',
      displayOptions: { show: { operation: ['log'] } },
      options: [
        { name: 'Info', value: 'info' }, { name: 'Warning', value: 'warning' },
        { name: 'Critical', value: 'critical' }, { name: 'Success', value: 'success' },
      ], default: 'info' },
    { displayName: 'Filters', name: 'filters', type: 'collection', placeholder: 'Add Filter', default: {},
      displayOptions: { show: { operation: ['query', 'export'] } },
      options: [
        { displayName: 'Event Type', name: 'eventTypeFilter', type: 'string', default: '' },
        { displayName: 'Since', name: 'since', type: 'string', default: '', placeholder: '24h, 7d, 2024-01-01' },
        { displayName: 'Limit', name: 'limit', type: 'number', default: 100 },
      ] },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: { 'Core Nodes': ['Output'] },
    alias: ['log', 'audit', 'trail', 'history', 'decision', 'record'],
  },
};