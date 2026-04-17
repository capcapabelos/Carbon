// lib/nodes/code/ValidationError.ts

export interface ValidationErrorOptions {
  message: string;
  description?: string;
  itemIndex?: number;
  lineNumber?: number;
}

export class ValidationError extends Error {
  description: string | null;
  itemIndex: number | undefined;
  context: { itemIndex: number } | undefined;
  lineNumber: number | undefined;

  constructor(options: ValidationErrorOptions) {
    super(options.message);
    this.name = 'ValidationError';
    this.description = options.description ?? null;
    this.itemIndex = options.itemIndex;
    this.lineNumber = options.lineNumber;
    
    if (this.itemIndex !== undefined) {
      this.context = { itemIndex: this.itemIndex };
    }
  }
}
