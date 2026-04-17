// lib/nodes/code/errors/WrappedExecutionError.ts

export interface WrappableError {
  message?: string;
  description?: string | null;
  itemIndex?: number;
  context?: { itemIndex: number };
  stack?: string;
  lineNumber?: number;
}

export function isWrappableError(error: unknown): error is WrappableError {
  return (
    typeof error === 'object' &&
    error !== null &&
    ('message' in error || 'description' in error)
  );
}

export class WrappedExecutionError extends Error {
  description: string | null;
  itemIndex: number | undefined;
  context: { itemIndex: number } | undefined;
  lineNumber: number | undefined;

  constructor(error: WrappableError) {
    super(error.message ?? 'Unknown execution error');
    this.name = 'WrappedExecutionError';
    this.description = error.description ?? null;
    this.itemIndex = error.itemIndex;
    this.context = error.context;
    this.lineNumber = error.lineNumber;
    
    if (error.stack) {
      this.stack = error.stack;
    }
  }
}
