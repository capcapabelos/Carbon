// lib/nodes/definitions/ManualTrigger.node.ts
// Ejemplo de nodo Trigger - el más simple

import type { INodeTypeDescription } from '../types/node-definition.types';

export const ManualTriggerNode: INodeTypeDescription = {
  name: 'manualTrigger',
  displayName: 'Manual Trigger',
  description: 'Trigger the workflow manually by clicking the execute button',
  icon: 'fa:mouse-pointer',
  iconColor: '#ff6d5a',
  group: ['trigger'],
  version: 1,
  
  inputs: [],
  outputs: ['main'],
  
  properties: [
    {
      name: 'notice',
      displayName: '',
      type: 'notice',
      default: '',
      description: 'This node is used to manually trigger the workflow. Click the "Execute Workflow" button to run.',
    },
  ],
  
  triggerPanel: {
    header: 'Click "Test workflow" to trigger',
    executionsHelp: {
      inactive: 'This trigger starts the workflow when you click the execute button. <a data-key="activate">Activate</a> the workflow to run it automatically.',
      active: 'This workflow is active and will run when you click execute.',
    },
    activationHint: {
      inactive: 'Once you\'ve finished testing, <a data-key="activate">activate</a> the workflow to have it run automatically.',
      active: 'Your workflow is active and ready.',
    },
  },
  
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Flow'],
    },
    alias: ['start', 'begin'],
  },
  
  defaults: {
    name: 'Manual Trigger',
    color: '#ff6d5a',
  },
};

export default ManualTriggerNode;