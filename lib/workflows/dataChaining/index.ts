/**
 * 🔗 Data Chaining Module
 * Sistema de conexión de datos entre steps de workflows
 * 
 * @module lib/workflows/dataChaining
 * 
 * Este módulo proporciona toda la funcionalidad necesaria para:
 * - Resolver tokens dinámicos ({{step_X.output.Y}})
 * - Validar conexiones y tipos
 * - Normalizar steps
 * - Extraer campos disponibles de outputs
 */

// ============================================
// IMPORTS INTERNOS (para uso en este archivo)
// ============================================
import { parseToken as parseTokenInternal } from './resolver';

// ============================================
// RESOLVER - Lógica de resolución de tokens
// ============================================
export {
  resolveDynamicParams,
  resolveNestedPath,
  extractOutputFields,
  isValidToken,
  parseToken,
  type OutputField,
  type ParsedToken
} from './resolver';

// ============================================
// VALIDATOR - Validación y normalización
// ============================================
export {
  validateConnection,
  isParamComplete,
  checkCompletion,
  validateTokenAgainstContext,
  normalizeStep,
  getToolParamMetadata,
  analyzeStepConnections,
  cleanParams,
  type ValidationResult,
  type ParamMetadata,
  type OutputMetadata,
  type StepConnectionInfo
} from './validator';

// ============================================
// TYPES - Definiciones compartidas
// ============================================
export {
  type DataChainingToken,
  type StepExecutionContext,
  type ConnectionPickerProps,
  type ConnectionChipProps
} from '@/lib/ai/types';

// ============================================
// CONSTANTES ÚTILES
// ============================================

/**
 * Regex para detectar tokens de data chaining
 */
export const DATA_CHAINING_TOKEN_REGEX = /{{step_\d+\.output\..+}}/g;

/**
 * Placeholders comunes que deben ser removidos
 */
export const INVALID_PLACEHOLDERS = [
  '{{REQUIRES_INPUT}}',
  '{{MISSING}}',
  'your_workspace_id',
  'your_channel_id',
  'your_email',
  'your_id'
] as const;

/**
 * Tipos compatibles para conversión automática
 */
export const TYPE_COMPATIBILITY_MAP: Record<string, string[]> = {
  'string': ['string', 'number', 'boolean'],
  'number': ['number', 'string'],
  'boolean': ['boolean', 'string'],
  'array': ['array'],
  'object': ['object']
} as const;

// ============================================
// HELPERS ÚTILES
// ============================================

/**
 * Detecta si un string contiene tokens de data chaining
 */
export function hasDataChainingTokens(value: string): boolean {
  if (typeof value !== 'string') return false;
  return DATA_CHAINING_TOKEN_REGEX.test(value);
}

/**
 * Extrae todos los tokens de un string
 * @example
 * extractTokens("ID: {{step_0.output.id}}, URL: {{step_1.output.url}}")
 * // → ["{{step_0.output.id}}", "{{step_1.output.url}}"]
 */
export function extractTokens(value: string): string[] {
  if (typeof value !== 'string') return [];
  return value.match(DATA_CHAINING_TOKEN_REGEX) || [];
}

/**
 * Reemplaza un token en un string
 * Útil para resoluciones parciales
 */
export function replaceToken(
  text: string, 
  token: string, 
  replacement: any
): string {
  if (typeof text !== 'string') return text;
  
  // Convertir replacement a string si es necesario
  const replacementStr = typeof replacement === 'object' 
    ? JSON.stringify(replacement) 
    : String(replacement);
  
  return text.replace(token, replacementStr);
}

/**
 * Valida si un step tiene todas sus dependencias resueltas
 * (útil para determinar si un step puede ejecutarse)
 */
export function canStepExecute(
  step: any,
  executionContext: any[]
): { canExecute: boolean; missingDependencies: string[] } {
  const tokens = Object.values(step.params || {})
    .filter(v => typeof v === 'string')
    .flatMap(v => extractTokens(v as string));
  
  const missingDependencies: string[] = [];
  
  for (const token of tokens) {
    const parsed = parseTokenInternal(token);
    if (!parsed.isValid) {
      missingDependencies.push(token);
      continue;
    }
    
    // Verificar si el step referenciado ya se ejecutó
    const hasContext = executionContext[parsed.stepIndex]?.detail !== undefined;
    if (!hasContext) {
      missingDependencies.push(token);
    }
  }
  
  return {
    canExecute: missingDependencies.length === 0,
    missingDependencies
  };
}

// ============================================
// VERSION INFO
// ============================================

export const VERSION = '1.0.0';
export const MODULE_NAME = 'dataChaining';