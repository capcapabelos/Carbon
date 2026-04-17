// components/workspace/tabs/modelmanager/objectnode/index.ts
export { default as AutoDetectWizard } from './AutoDetectWizard';
export { default as SelectDataStep } from './SelectDataStep';
export { default as ConfigureDetectionStep } from './ConfigureDetectionStep';
export { default as OutputLocationStep } from './OutputLocationStep';
export { default as ReviewProposalsStep } from './ReviewProposalsStep';
export type {
  SelectedDataItem,
  DetectionCategory,
  DetectionConfig,
  OutputConfig,
} from './AutoDetectWizard';
export type {
  ProposedObjectType,
  ProposedProperty,
  ProposedLink,
} from './ReviewProposalsStep';
