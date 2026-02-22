// components/workspace/tabs/modelmanager/newobject/index.ts
export { default as CreateObjectWizard } from './CreateObjectWizard';
export { default as DataSourceStep } from './DataSourceStep';
export { default as MetadataStep } from './MetadataStep';
export { default as PropertiesStep } from './PropertiesStep';
export { default as ActionsStep } from './ActionsStep';
export { default as SaveLocationStep } from './SaveLocationStep';

export type {
  ObjectTypeConfig,
  SourceSelection,
  ObjectMetadata,
  PropertyDef,
  ActionDef,
  ActionPermissions,
  SaveLocation,
} from './CreateObjectWizard';