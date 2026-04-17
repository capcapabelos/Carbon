// lib/nodes/workflowTrigger/WorkflowTrigger.node.ts
// Nodo Workflow Trigger - Triggers basados en eventos del ciclo de vida del workflow

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const workflowTriggerNode: INodeTypeDescription = {
  displayName: 'Workflow Trigger',
  name: 'n8n-nodes-base.workflowTrigger',
  icon: 'fa:network-wired',
  iconColor: '#ff6d5a',
  group: ['trigger'],
  version: 1,
  description: 'Triggers based on various lifecycle events, like when a workflow is activated',
  eventTriggerDescription: '',
  mockManualExecution: true,
  activationMessage: 'Your workflow will now trigger executions on the event you have defined.',
  defaults: {
    name: 'Workflow Trigger',
  },
  
  // Sin credenciales - es un trigger interno
  credentials: [],
  
  inputs: [],
  outputs: ['main'],
  
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Flow', 'Other Trigger Nodes'],
    },
    alias: ['workflow', 'lifecycle', 'activate', 'update', 'event'],
  },
  
  properties: [
    // Notice de deprecación
    {
      displayName: "This node is deprecated. Please use 'n8n Trigger' node instead.",
      name: 'oldVersionNotice',
      type: 'notice',
      default: '',
    },
    
    // Events
    {
      displayName: 'Events',
      name: 'events',
      type: 'multiOptions',
      required: true,
      default: [],
      description: 'Specifies under which conditions an execution should happen',
      options: [
        {
          name: 'Active Workflow Updated',
          value: 'update',
          description: 'Triggers when this workflow is updated',
        },
        {
          name: 'Workflow Activated',
          value: 'activate',
          description: 'Triggers when this workflow is activated',
        },
      ],
    },
  ],
  
  // Trigger panel config
  triggerPanel: {
    header: 'Workflow Events',
    executionsHelp: {
      inactive: 'Activate the workflow to start listening for workflow lifecycle events.',
      active: 'Your workflow is listening for the selected lifecycle events.',
    },
    activationHint: 'Select which workflow events should trigger executions.',
  },
};

export default workflowTriggerNode;
