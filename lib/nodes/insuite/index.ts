// lib/nodes/insuite/index.ts
// In-Suite Nodes — automate StorelyAI platform features from Canvas Workflows

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

import { ontologyManagerNode } from './ontologyManager/OntologyManager.node';
import { objectOperationsNode } from './objectOperations/ObjectOperations.node';
import { linkOperationsNode } from './linkOperations/LinkOperations.node';
import { twinQueryNode } from './twinQuery/TwinQuery.node';
import { datasetPipelineNode } from './datasetPipeline/DatasetPipeline.node';
import { trainingPipelineNode } from './trainingPipeline/TrainingPipeline.node';
import { projectFilesNode } from './projectFiles/ProjectFiles.node';
import { alertReportNode } from './alertReport/AlertReport.node';

export { ontologyManagerNode } from './ontologyManager/OntologyManager.node';
export { objectOperationsNode } from './objectOperations/ObjectOperations.node';
export { linkOperationsNode } from './linkOperations/LinkOperations.node';
export { twinQueryNode } from './twinQuery/TwinQuery.node';
export { datasetPipelineNode } from './datasetPipeline/DatasetPipeline.node';
export { trainingPipelineNode } from './trainingPipeline/TrainingPipeline.node';
export { projectFilesNode } from './projectFiles/ProjectFiles.node';
export { alertReportNode } from './alertReport/AlertReport.node';

/** All 8 in-suite nodes */
export const inSuiteNodes: INodeTypeDescription[] = [
  ontologyManagerNode,
  objectOperationsNode,
  linkOperationsNode,
  twinQueryNode,
  datasetPipelineNode,
  trainingPipelineNode,
  projectFilesNode,
  alertReportNode,
];

/** Fast lookup set */
export const IN_SUITE_NODE_NAMES = new Set(inSuiteNodes.map(n => n.name));

/** By-name map */
export const inSuiteNodesByName: Record<string, INodeTypeDescription> = Object.fromEntries(
  inSuiteNodes.map(n => [n.name, n]),
);
