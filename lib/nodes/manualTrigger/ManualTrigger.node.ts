// lib/nodes/manualTrigger/ManualTrigger.node.ts
// Manual Trigger - Runs the flow on clicking a button

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

/**
 * Manual Trigger Node - Runs the flow on clicking the Execute button
 * Este nodo no requiere credenciales
 */
export const manualTriggerNode: INodeTypeDescription = {
  displayName: 'Manual Trigger',
  name: 'n8n-nodes-base.manualTrigger',
  icon: 'fa:mouse-pointer',
  iconColor: '#909298',
  group: ['trigger'],
  version: [1],
  defaultVersion: 1,
  subtitle: '',
  description: 'Runs the flow on clicking a button in n8n',
  eventTriggerDescription: '',
  maxNodes: 1,
  defaults: {
    name: "When clicking 'Execute workflow'",
    color: '#909298',
  },

  // Sin credenciales
  credentials: [],

  inputs: [],
  outputs: ['main'],

  codex: {
    categories: ['Core Nodes'],
    alias: ['start', 'begin', 'execute', 'run', 'test', 'click'],
  },

  // Panel de configuración del trigger
  triggerPanel: {
    header: 'Manual Trigger',
    executionsHelp: {
      inactive: "Click the 'Execute workflow' button to run this workflow manually.",
      active: "This trigger activates when you click 'Execute workflow'.",
    },
    activationHint: "This workflow will run when you click the 'Execute workflow' button.",
  },

  properties: [
    // ---------- Notice ----------
    {
      displayName: "This node is where the workflow execution starts (when you click the 'test' button on the canvas).<br><br> <a data-action=\"showNodeCreator\">Explore other ways to trigger your workflow</a> (e.g on a schedule, or a webhook)",
      name: 'notice',
      type: 'notice',
      default: '',
    },
  ],
};

export default manualTriggerNode;