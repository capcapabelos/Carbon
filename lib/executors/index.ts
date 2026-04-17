// lib/executors/index.ts
// ============================================================================
// Public API for the executor system
// ============================================================================

export type {
  ServiceExecutor,
  ExecuteRequest,
  ExecuteResponse,
  ExecutePayload,
  ResolvedCredentials,
} from './types';

export {
  getExecutor,
  hasExecutor,
  listExecutors,
  listOperations,
  normalizeNodeType,
  registerExecutor,
} from './registry';

export {
  extractOperations,
  extractOperationKeys,
  isValidOperation,
  summarizeCapabilities,
} from './utils/extract-operations';

export { resolveCredentialMapping, CREDENTIAL_MAP } from './utils/credential-map';
