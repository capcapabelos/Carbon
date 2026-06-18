// lib/workers/pipelines/expectations/index.ts
// Public surface of the build-time expectation-enforcement subsystem.

export { runExpectations } from './runExpectations';
export type { RunExpectationsResult } from './runExpectations';
export { ExpectationCheckError } from './errors';
export type {
  ExpectationContext,
  ExpectationOutcome,
  ExpectationStatus,
  ExpectationWarning,
} from './types';
