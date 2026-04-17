// lib/nodes/langchain-code/utils.ts

import type { INodeExecutionData, IDataObject } from '@/lib/canvas/types/index';

/**
 * Standardize output JSON to ensure it's a proper object
 */
export function standardizeOutput(json: unknown): IDataObject {
  if (typeof json === 'object' && json !== null && !Array.isArray(json)) {
    return json as IDataObject;
  }
  // 🔥 FIX: Cast json to IDataObject to satisfy TypeScript
  return { value: json as IDataObject };
}

/**
 * Normalize items to ensure proper structure
 */
export function normalizeItems(
  items: INodeExecutionData | INodeExecutionData[]
): INodeExecutionData[] {
  if (!Array.isArray(items)) {
    items = [items];
  }

  return items.map((item, index) => {
    if (item.json === undefined) {
      return {
        json: typeof item === 'object' && item !== null ? (item as unknown as IDataObject) : { value: item as IDataObject },
        pairedItem: { item: index },
      };
    }
    return {
      ...item,
      pairedItem: item.pairedItem ?? { item: index },
    };
  });
}

/**
 * Logger interface for logWrapper
 */
interface Logger {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  debug: (...args: unknown[]) => void;
}

/**
 * Context with logger for logWrapper
 */
interface LoggerContext {
  logger: Logger;
}

/**
 * Wrap a LangChain tool/chain with logging capabilities
 * 
 * This wraps method calls to log inputs and outputs for debugging.
 * Useful for tracking what's happening in complex chains.
 * 
 * @param instance - The LangChain instance to wrap
 * @param context - Context with logger
 * @returns Wrapped instance with logging
 */
export function logWrapper<T extends object>(
  instance: T,
  context: LoggerContext
): T {
  const { logger } = context;
  
  return new Proxy(instance, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      
      // If it's a function, wrap it with logging
      if (typeof value === 'function') {
        return function (this: unknown, ...args: unknown[]) {
          const methodName = String(prop);
          
          // Log method call
          logger.debug(`[LangChain] Calling ${methodName}`, {
            args: args.length > 0 ? args : undefined,
          });
          
          // Call original method
          const result = value.apply(this === receiver ? target : this, args);
          
          // Handle promises
          if (result instanceof Promise) {
            return result.then((resolved) => {
              logger.debug(`[LangChain] ${methodName} resolved`, {
                result: resolved,
              });
              return resolved;
            }).catch((error) => {
              logger.error(`[LangChain] ${methodName} failed`, {
                error: error.message,
              });
              throw error;
            });
          }
          
          logger.debug(`[LangChain] ${methodName} returned`, {
            result,
          });
          
          return result;
        };
      }
      
      return value;
    },
  });
}

/**
 * Check if a value is a valid LangChain tool
 */
export function isLangChainTool(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  
  const obj = value as Record<string, unknown>;
  
  // LangChain tools typically have these properties
  return (
    typeof obj.name === 'string' &&
    typeof obj.description === 'string' &&
    (typeof obj.call === 'function' || typeof obj.invoke === 'function' || typeof obj.func === 'function')
  );
}

/**
 * Check if a value is a valid LangChain chain
 */
export function isLangChainChain(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  
  const obj = value as Record<string, unknown>;
  
  // LangChain chains typically have invoke or call method
  return typeof obj.invoke === 'function' || typeof obj.call === 'function';
}

/**
 * Error class for LangChain Code node errors
 */
export class LangChainCodeError extends Error {
  itemIndex?: number;
  context?: Record<string, unknown>;

  constructor(message: string, options?: { itemIndex?: number; context?: Record<string, unknown> }) {
    super(message);
    this.name = 'LangChainCodeError';
    this.itemIndex = options?.itemIndex;
    this.context = options?.context;
  }
}
