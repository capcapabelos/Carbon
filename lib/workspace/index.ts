// lib/workspace/index.ts — Public API

// Import actions to trigger executor registration on first use
import './actions';

export { WorkspaceRegistry } from './registry';
export { executeAction, previewAction, executeBatch, getExecutionCapabilities } from './executor';
export type {
  WorkspaceAction,
  ActionCategory,
  ActionSubcategory,
  ActionEffect,
  ActionScope,
  ActionComplexity,
  ActionParam,
  ActionExecutionContext,
  ActionResult,
  ActionArtifact,
  ActionExecutor,
  RegisteredAction,
  IndexedAction,
  CanvasIntent,
  CiroProactiveMessage,
} from './types';