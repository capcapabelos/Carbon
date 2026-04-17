// lib/nodes/code/index.ts

// Main node export
export { codeNode, codeNodeDescription, CodeNode } from './Code.node';
export type { CodeExecutionMode, CodeNodeEditorLanguage } from './Code.node';

// Descriptions
export { javascriptCodeDescription } from './descriptions/JavascriptCodeDescription';
export { pythonCodeDescription } from './descriptions/PythonCodeDescription';

// Sandboxes
export { Sandbox, getSandboxContext, normalizeItems } from './Sandbox';
export type { SandboxContext } from './Sandbox';
export { JavaScriptSandbox, vmResolverConfig } from './JavaScriptSandbox';
export type { VmResolverConfig } from './JavaScriptSandbox';
export { JsTaskRunnerSandbox } from './JsTaskRunnerSandbox';
export { PythonTaskRunnerSandbox } from './PythonTaskRunnerSandbox';

// Validators
export {
  validateNoDisallowedMethodsInRunForEach,
  mapItemsNotDefinedErrorIfNeededForRunForAll,
  mapItemNotDefinedErrorIfNeededForRunForEach,
} from './JsCodeValidator';
export {
  validateRunCodeAllItems,
  validateRunCodeEachItem,
  validateItem,
  validateTopLevelKeys,
  getTextKey,
  REQUIRED_N8N_ITEM_KEYS,
} from './result-validation';

// Errors
export { ValidationError } from './ValidationError';
export type { ValidationErrorOptions } from './ValidationError';
export { ExecutionError } from './ExecutionError';
export { ReservedKeyFoundError } from './reserved-key-found-error';
export { PythonRunnerUnavailableError } from './python-runner-unavailable.error';
export { throwExecutionError, ApplicationError } from './throw-execution-error';
export { WrappedExecutionError, isWrappableError } from './errors/WrappedExecutionError';
export type { WrappableError } from './errors/WrappedExecutionError';

// Utils
export { isObject, standardizeOutput, addPostExecutionWarning } from './utils';

// Types (re-export from local types + n8n types)
export type {
  CodeExecutionMode as CodeExecutionModeType,
  WorkflowExecuteMode,
  IWorkflowDataProxyData,
  IInputData,
  IWorkflowMetadata,
  IExecuteFunctions,
  ISupplyDataFunctions,
  IExecuteFunctionHelpers,
  IJobResult,
  IRunnerStatus,
  INode,
  INodeCredentials,
  TextKeys,
} from './types';

// Default export
export { codeNode as default } from './Code.node';
