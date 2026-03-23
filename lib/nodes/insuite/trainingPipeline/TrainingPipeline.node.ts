import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const trainingPipelineNode: INodeTypeDescription = {
  displayName: 'Training Pipeline',
  name: 'storely-insuite.trainingPipeline',
  icon: 'fa:brain',
  iconColor: '#8B5CF6',
  group: ['transform'],
  version: [1],
  defaultVersion: 1,
  description: 'Launch training jobs, test models, and manage the ML pipeline in Training Studio',
  defaults: { name: 'Training Pipeline' },
  inputs: ['main'],
  outputs: ['main'],
  credentials: [],
  properties: [
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Start Training', value: 'train', description: 'Start a new fine-tuning job' },
        { name: 'Get Status', value: 'getStatus', description: 'Check training job status' },
        { name: 'Test Model', value: 'playground', description: 'Run inference on a trained model' },
        { name: 'Export Model', value: 'export', description: 'Export a trained model' },
        { name: 'Analyze Data', value: 'analyze', description: 'Analyze a dataset for training suitability' },
        { name: 'List Runs', value: 'listRuns', description: 'List all training runs' },
      ],
      default: 'train',
    },
    { displayName: 'Dataset ID', name: 'datasetId', type: 'string', default: '', displayOptions: { show: { operation: ['train', 'analyze'] } } },
    { displayName: 'Model Type', name: 'modelType', type: 'options', options: [{ name: 'Classification', value: 'classification' }, { name: 'Generation', value: 'generation' }, { name: 'Embedding', value: 'embedding' }, { name: 'Custom', value: 'custom' }], default: 'generation', displayOptions: { show: { operation: ['train'] } } },
    { displayName: 'Training Run ID', name: 'trainingRunId', type: 'string', default: '', displayOptions: { show: { operation: ['getStatus', 'export'] } } },
    { displayName: 'Model ID', name: 'modelId', type: 'string', default: '', displayOptions: { show: { operation: ['playground'] } } },
    { displayName: 'Prompt', name: 'prompt', type: 'string', default: '', typeOptions: { rows: 3 }, displayOptions: { show: { operation: ['playground'] } }, description: 'Test prompt to send to the model' },
  ],
  codex: {
    categories: ['StorelyAI', 'In-Suite'],
    alias: ['training', 'ML', 'fine-tune', 'model', 'AI', 'studio'],
  },
};
