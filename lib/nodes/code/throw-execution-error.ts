// lib/nodes/code/throw-execution-error.ts

import { isWrappableError, WrappedExecutionError } from './errors/WrappedExecutionError';

export class ApplicationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApplicationError';
  }
}

export function throwExecutionError(error: unknown): never {
  if (error instanceof Error) {
    throw error;
  } else if (isWrappableError(error)) {
    // The error coming from task runner is not an instance of error,
    // so we need to wrap it in an error instance.
    throw new WrappedExecutionError(error);
  }
  
  throw new ApplicationError(`Unknown error: ${JSON.stringify(error)}`);
}
