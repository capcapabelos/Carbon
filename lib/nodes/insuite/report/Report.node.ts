// lib/nodes/insuite/report/Report.node.ts
import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const reportNode: INodeTypeDescription = {
  displayName: 'Report',
  name: 'report',
  icon: 'file:report.svg',
  group: ['output'],
  version: [1],
  subtitle: '={{$parameter["reportType"]}}',
  description: 'Generate reports from twin data — health summaries, drift reports, executive briefs, audit exports',
  defaults: { name: 'Report' },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [],
  properties: [
    {
      displayName: 'Report Type',
      name: 'reportType',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Health Summary', value: 'health', description: 'Health assessment of current scope', action: 'Generate health report' },
        { name: 'Drift Report', value: 'drift', description: 'What changed since last session or time period', action: 'Generate drift report' },
        { name: 'Anomaly Report', value: 'anomaly', description: 'Detailed anomaly investigation', action: 'Generate anomaly report' },
        { name: 'Executive Brief', value: 'executive', description: 'High-level summary for stakeholders', action: 'Generate executive brief' },
        { name: 'Audit Report', value: 'audit', description: 'Event log and decision trail export', action: 'Generate audit report' },
        { name: 'Custom Report', value: 'custom', description: 'User-defined report template', action: 'Generate custom report' },
      ],
      default: 'health',
    },
    { displayName: 'Format', name: 'format', type: 'options',
      options: [
        { name: 'JSON', value: 'json' }, { name: 'Markdown', value: 'markdown' },
        { name: 'HTML', value: 'html' }, { name: 'PDF', value: 'pdf' },
      ], default: 'markdown' },
    { displayName: 'Time Range', name: 'timeRange', type: 'options',
      options: [
        { name: 'Current State', value: 'now' }, { name: 'Last 24 Hours', value: '24h' },
        { name: 'Last 7 Days', value: '7d' }, { name: 'Last 30 Days', value: '30d' },
      ], default: 'now' },
    { displayName: 'Options', name: 'options', type: 'collection', placeholder: 'Add Option', default: {},
      options: [
        { displayName: 'Include Charts', name: 'includeCharts', type: 'boolean', default: true },
        { displayName: 'Include Recommendations', name: 'includeRecommendations', type: 'boolean', default: true },
        { displayName: 'Sections', name: 'sections', type: 'string', default: '', placeholder: 'health,anomalies,drift' },
      ] },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: { 'Core Nodes': ['Output'] },
    alias: ['report', 'summary', 'brief', 'document', 'export', 'pdf'],
  },
};