// lib/nodes/insuite/canvasTrigger/CanvasTrigger.node.ts
import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const canvasTriggerNode: INodeTypeDescription = {
  displayName: 'Canvas Trigger',
  name: 'canvasTrigger',
  icon: 'file:canvasTrigger.svg',
  group: ['trigger'],
  version: [1],
  subtitle: '={{$parameter["triggerType"]}}',
  description: 'Fire workflows on twin events — drift detected, health change, new anomaly, or periodic pulse',
  defaults: { name: 'Canvas Trigger' },
  inputs: [],
  outputs: ['main'],
  credentials: [],
  properties: [
    {
      displayName: 'Trigger On',
      name: 'triggerType',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Drift Detected', value: 'onDrift', description: 'Fire when canvas pulse detects drift above threshold', action: 'On drift detected' },
        { name: 'Health Change', value: 'onHealthChange', description: 'Fire when health score crosses a threshold', action: 'On health change' },
        { name: 'New Anomaly', value: 'onAnomaly', description: 'Fire when a new anomaly appears in scope', action: 'On new anomaly' },
        { name: 'Every Pulse', value: 'onPulse', description: 'Fire every time a pulse is computed', action: 'On every pulse' },
        { name: 'Session Start', value: 'onSessionStart', description: 'Fire when user opens this canvas', action: 'On session start' },
        { name: 'Periodic', value: 'periodic', description: 'Standard time-based schedule', action: 'On schedule' },
      ],
      default: 'onDrift',
    },
    { displayName: 'Drift Threshold (%)', name: 'driftThreshold', type: 'number', default: 20,
      displayOptions: { show: { triggerType: ['onDrift'] } } },
    { displayName: 'Health Threshold (%)', name: 'healthThreshold', type: 'number', default: 50,
      displayOptions: { show: { triggerType: ['onHealthChange'] } } },
    { displayName: 'Min Severity', name: 'severityFilter', type: 'options',
      displayOptions: { show: { triggerType: ['onAnomaly'] } },
      options: [
        { name: 'Any', value: 'any' }, { name: 'Medium+', value: 'medium' },
        { name: 'High+', value: 'high' }, { name: 'Critical Only', value: 'critical' },
      ], default: 'medium' },
    { displayName: 'Interval', name: 'interval', type: 'options',
      displayOptions: { show: { triggerType: ['periodic'] } },
      options: [
        { name: 'Every 5 Minutes', value: '5m' }, { name: 'Hourly', value: '1h' },
        { name: 'Every 6 Hours', value: '6h' }, { name: 'Daily', value: '1d' }, { name: 'Weekly', value: '1w' },
      ], default: '1h' },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: { 'Core Nodes': ['Triggers'] },
    alias: ['drift', 'health', 'anomaly', 'pulse', 'organism', 'canvas-trigger', 'event-driven'],
  },
};