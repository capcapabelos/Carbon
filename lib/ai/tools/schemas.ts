/**
 * @fileoverview Dynamic Zod Schema Generation
 * 
 * Inspired by n8n's schema generation patterns:
 * - packages/core/src/execution-engine/node-execution-context/utils/create-node-as-tool.ts
 * - packages/@n8n/nodes-langchain/utils/schemaParsing.ts
 * 
 * This module provides utilities to dynamically generate Zod schemas from:
 * 1. JSON Schema definitions (OpenAPI/JSON Schema 7 compatible)
 * 2. Tool parameter definitions stored in database
 * 3. $fromAI-style placeholder definitions
 */

import { z, type ZodTypeAny, type ZodObject, type ZodRawShape } from 'zod';

// ============================================================================
// TYPES
// ============================================================================

/**
 * Supported parameter types for tool definitions
 * Maps to both JSON Schema types and Zod types
 */
export type ParameterType = 
  | 'string' 
  | 'number' 
  | 'integer' 
  | 'boolean' 
  | 'array' 
  | 'object';

/**
 * Single parameter definition for a tool
 * Similar to n8n's FromAIArgument but extended for our use case
 */
export interface ToolParameterDefinition {
  key: string;
  type: ParameterType;
  description: string;
  required?: boolean;
  default?: unknown;
  enum?: string[];
  items?: ToolParameterDefinition; // For array types
  properties?: Record<string, ToolParameterDefinition>; // For object types
}

/**
 * JSON Schema 7 compatible definition (subset we support)
 */
export interface JSONSchema7Compatible {
  type?: string | string[];
  description?: string;
  default?: unknown;
  enum?: unknown[];
  items?: JSONSchema7Compatible;
  properties?: Record<string, JSONSchema7Compatible>;
  required?: string[];
  additionalProperties?: boolean | JSONSchema7Compatible;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
}

/**
 * Full tool schema definition as stored in database
 */
export interface ToolSchemaDefinition {
  type: 'object';
  properties: Record<string, JSONSchema7Compatible>;
  required?: string[];
}

// ============================================================================
// CORE SCHEMA GENERATORS
// ============================================================================

/**
 * Generates a Zod schema from a single parameter definition
 * Equivalent to n8n's generateZodSchema()
 * 
 * @param param - The parameter definition
 * @returns A Zod schema for the parameter
 */
export function generateZodSchemaFromParam(param: ToolParameterDefinition): ZodTypeAny {
  let schema: ZodTypeAny;

  switch (param.type) {
    case 'string':
      schema = z.string();
      if (param.enum && param.enum.length > 0) {
        schema = z.enum(param.enum as [string, ...string[]]);
      }
      break;

    case 'number':
    case 'integer':
      schema = param.type === 'integer' ? z.number().int() : z.number();
      break;

    case 'boolean':
      schema = z.boolean();
      break;

    case 'array':
      if (param.items) {
        schema = z.array(generateZodSchemaFromParam(param.items));
      } else {
        schema = z.array(z.unknown());
      }
      break;

    case 'object':
      if (param.properties) {
        const shape: ZodRawShape = {};
        for (const [key, prop] of Object.entries(param.properties)) {
          shape[key] = generateZodSchemaFromParam(prop);
        }
        schema = z.object(shape);
      } else {
        schema = z.record(z.unknown());
      }
      break;

    default:
      schema = z.unknown();
  }

  // Add description
  if (param.description) {
    schema = schema.describe(param.description);
  }

  // Handle optional/required
  if (!param.required) {
    schema = schema.optional();
  }

  // Handle default values
  if (param.default !== undefined) {
    schema = schema.default(param.default);
  }

  return schema;
}

/**
 * Converts a JSON Schema 7 definition to a Zod schema
 * Equivalent to n8n's convertJsonSchemaToZod()
 * 
 * @param jsonSchema - JSON Schema compatible definition
 * @returns A Zod schema
 */
export function convertJsonSchemaToZod(jsonSchema: JSONSchema7Compatible): ZodTypeAny {
  const type = Array.isArray(jsonSchema.type) ? jsonSchema.type[0] : jsonSchema.type;

  let schema: ZodTypeAny;

  switch (type) {
    case 'string':
      let strSchema = z.string();
      if (jsonSchema.enum) {
        schema = z.enum(jsonSchema.enum as [string, ...string[]]);
      } else {
        if (jsonSchema.minLength !== undefined) {
          strSchema = strSchema.min(jsonSchema.minLength);
        }
        if (jsonSchema.maxLength !== undefined) {
          strSchema = strSchema.max(jsonSchema.maxLength);
        }
        if (jsonSchema.pattern) {
          strSchema = strSchema.regex(new RegExp(jsonSchema.pattern));
        }
        schema = strSchema;
      }
      break;

    case 'number':
      let numSchema = z.number();
      if (jsonSchema.minimum !== undefined) {
        numSchema = numSchema.min(jsonSchema.minimum);
      }
      if (jsonSchema.maximum !== undefined) {
        numSchema = numSchema.max(jsonSchema.maximum);
      }
      schema = numSchema;
      break;

    case 'integer':
      let intSchema = z.number().int();
      if (jsonSchema.minimum !== undefined) {
        intSchema = intSchema.min(jsonSchema.minimum);
      }
      if (jsonSchema.maximum !== undefined) {
        intSchema = intSchema.max(jsonSchema.maximum);
      }
      schema = intSchema;
      break;

    case 'boolean':
      schema = z.boolean();
      break;

    case 'array':
      if (jsonSchema.items) {
        schema = z.array(convertJsonSchemaToZod(jsonSchema.items));
      } else {
        schema = z.array(z.unknown());
      }
      break;

    case 'object':
      if (jsonSchema.properties) {
        const shape: ZodRawShape = {};
        const requiredFields = new Set(jsonSchema.required || []);

        for (const [key, prop] of Object.entries(jsonSchema.properties)) {
          let fieldSchema = convertJsonSchemaToZod(prop);
          if (!requiredFields.has(key)) {
            fieldSchema = fieldSchema.optional();
          }
          shape[key] = fieldSchema;
        }
        schema = z.object(shape);
      } else if (jsonSchema.additionalProperties) {
        schema = z.record(
          typeof jsonSchema.additionalProperties === 'object'
            ? convertJsonSchemaToZod(jsonSchema.additionalProperties)
            : z.unknown()
        );
      } else {
        schema = z.record(z.unknown());
      }
      break;

    case 'null':
      schema = z.null();
      break;

    default:
      schema = z.unknown();
  }

  // Add description
  if (jsonSchema.description) {
    schema = schema.describe(jsonSchema.description);
  }

  // Handle default
  if (jsonSchema.default !== undefined) {
    schema = schema.default(jsonSchema.default);
  }

  return schema;
}

/**
 * Creates a complete Zod object schema from an array of parameter definitions
 * Equivalent to n8n's createZodSchemaFromArgs()
 * 
 * @param params - Array of parameter definitions
 * @returns A Zod object schema
 */
export function createZodSchemaFromParams(
  params: ToolParameterDefinition[]
): ZodObject<ZodRawShape> {
  // Validate parameter keys (same rules as n8n)
  const nameValidationRegex = /^[a-zA-Z0-9_-]{1,64}$/;
  const keyMap = new Map<string, ToolParameterDefinition>();

  for (const param of params) {
    // Validate key format
    if (param.key.length === 0 || !nameValidationRegex.test(param.key)) {
      throw new Error(
        `Invalid parameter key "${param.key}": must be 1-64 characters, ` +
        `containing only letters, numbers, underscores, and hyphens`
      );
    }

    // Check for duplicate keys with inconsistent definitions
    if (keyMap.has(param.key)) {
      const existing = keyMap.get(param.key)!;
      if (existing.description !== param.description || existing.type !== param.type) {
        throw new Error(
          `Duplicate key "${param.key}" found with different description or type`
        );
      }
    } else {
      keyMap.set(param.key, param);
    }
  }

  // Build schema from unique parameters
  const shape: ZodRawShape = {};
  for (const [key, param] of keyMap) {
    shape[key] = generateZodSchemaFromParam(param);
  }

  return z.object(shape);
}

/**
 * Creates a Zod schema from a full tool schema definition (as stored in DB)
 * 
 * @param toolSchema - The tool's parameter schema from database
 * @returns A Zod object schema ready for DynamicStructuredTool
 */
export function createZodSchemaFromToolDefinition(
  toolSchema: ToolSchemaDefinition
): ZodObject<ZodRawShape> {
  if (toolSchema.type !== 'object' || !toolSchema.properties) {
    throw new Error('Tool schema must be an object with properties');
  }

  const shape: ZodRawShape = {};
  const requiredFields = new Set(toolSchema.required || []);

  for (const [key, propSchema] of Object.entries(toolSchema.properties)) {
    let fieldSchema = convertJsonSchemaToZod(propSchema);
    if (!requiredFields.has(key)) {
      fieldSchema = fieldSchema.optional();
    }
    shape[key] = fieldSchema;
  }

  return z.object(shape);
}

// ============================================================================
// SCHEMA INFERENCE UTILITIES
// ============================================================================

/**
 * Generates a JSON Schema from an example JSON object
 * Useful for creating schemas from sample data
 * Similar to n8n's generateSchemaFromExample()
 * 
 * @param example - Example JSON object or string
 * @param strict - Whether to use strict type inference
 * @returns A JSON Schema definition
 */
export function generateSchemaFromExample(
  example: unknown,
  strict: boolean = true
): JSONSchema7Compatible {
  if (typeof example === 'string') {
    try {
      example = JSON.parse(example);
    } catch {
      // If it's not valid JSON, treat it as a string value
      return { type: 'string' };
    }
  }

  return inferSchemaFromValue(example, strict);
}

/**
 * Infers JSON Schema from a JavaScript value
 */
function inferSchemaFromValue(value: unknown, strict: boolean): JSONSchema7Compatible {
  if (value === null) {
    return { type: 'null' };
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return { type: 'array', items: { type: 'string' } };
    }
    // Infer from first element (could be improved to union types)
    return {
      type: 'array',
      items: inferSchemaFromValue(value[0], strict),
    };
  }

  switch (typeof value) {
    case 'string':
      return { type: 'string' };
    case 'number':
      return strict && Number.isInteger(value) 
        ? { type: 'integer' } 
        : { type: 'number' };
    case 'boolean':
      return { type: 'boolean' };
    case 'object': {
      const properties: Record<string, JSONSchema7Compatible> = {};
      const required: string[] = [];

      for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
        properties[key] = inferSchemaFromValue(val, strict);
        if (strict && val !== undefined && val !== null) {
          required.push(key);
        }
      }

      return {
        type: 'object',
        properties,
        required: required.length > 0 ? required : undefined,
      };
    }
    default:
      return {};
  }
}

// ============================================================================
// VALIDATION UTILITIES
// ============================================================================

/**
 * Validates tool arguments against its schema
 * Returns sanitized arguments (only schema-defined properties)
 * 
 * @param args - Arguments to validate
 * @param schema - Zod schema to validate against
 * @returns Parsed and validated arguments
 */
export function validateToolArguments<T extends ZodRawShape>(
  args: unknown,
  schema: ZodObject<T>
): z.infer<ZodObject<T>> {
  return schema.parse(args);
}

/**
 * Safely validates tool arguments, returning errors instead of throwing
 * 
 * @param args - Arguments to validate
 * @param schema - Zod schema to validate against
 * @returns Result object with success flag and data or error
 */
export function safeValidateToolArguments<T extends ZodRawShape>(
  args: unknown,
  schema: ZodObject<T>
): { success: true; data: z.infer<ZodObject<T>> } | { success: false; error: z.ZodError } {
  const result = schema.safeParse(args);
  if (result.success) {
    return { success: true, data: result.data };
  }
  return { success: false, error: result.error };
}

// ============================================================================
// PLACEHOLDER UTILITIES (for $fromAI / {{REQUIRES_INPUT}} patterns)
// ============================================================================

/**
 * Extracts placeholder markers from tool arguments
 * Used to identify which parameters need user input
 * 
 * @param args - Arguments object potentially containing placeholders
 * @param placeholderPattern - Pattern to match (default: {{REQUIRES_INPUT}})
 * @returns Array of parameter keys that have placeholders
 */
export function extractPlaceholders(
  args: Record<string, unknown>,
  placeholderPattern: string = '{{REQUIRES_INPUT}}'
): string[] {
  const placeholders: string[] = [];

  function traverse(obj: Record<string, unknown>, prefix: string = '') {
    for (const [key, value] of Object.entries(obj)) {
      const fullKey = prefix ? `${prefix}.${key}` : key;
      
      if (value === placeholderPattern) {
        placeholders.push(fullKey);
      } else if (typeof value === 'string' && value.includes(placeholderPattern)) {
        placeholders.push(fullKey);
      } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        traverse(value as Record<string, unknown>, fullKey);
      }
    }
  }

  traverse(args);
  return placeholders;
}

/**
 * Replaces placeholders in arguments with actual values
 * 
 * @param args - Arguments with placeholders
 * @param replacements - Map of placeholder keys to actual values
 * @param placeholderPattern - Pattern to match
 * @returns Arguments with placeholders replaced
 */
export function replacePlaceholders(
  args: Record<string, unknown>,
  replacements: Record<string, unknown>,
  placeholderPattern: string = '{{REQUIRES_INPUT}}'
): Record<string, unknown> {
  const result = JSON.parse(JSON.stringify(args)); // Deep clone

  function traverse(obj: Record<string, unknown>, prefix: string = '') {
    for (const [key, value] of Object.entries(obj)) {
      const fullKey = prefix ? `${prefix}.${key}` : key;
      
      if (value === placeholderPattern && fullKey in replacements) {
        obj[key] = replacements[fullKey];
      } else if (typeof value === 'string' && value.includes(placeholderPattern)) {
        if (fullKey in replacements) {
          obj[key] = value.replace(placeholderPattern, String(replacements[fullKey]));
        }
      } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        traverse(value as Record<string, unknown>, fullKey);
      }
    }
  }

  traverse(result);
  return result;
}

// ============================================================================
// EXPORTS
// ============================================================================

export type DynamicZodObject = ZodObject<ZodRawShape>;