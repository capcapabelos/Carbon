/**
 * 🔗 Data Chaining Resolver
 * Resuelve tokens dinámicos {{step_X.output.Y}} en parámetros de workflow
 * Soporta paths anidados y arrays complejos
 */

import { workerLogger } from '@/lib/logger';

/**
 * Resuelve una ruta anidada en un objeto
 * @example
 * resolveNestedPath({data: {user: {id: 123}}}, "data.user.id") → 123
 * resolveNestedPath({orders: [{total: 99}]}, "orders[0].total") → 99
 */
export function resolveNestedPath(obj: any, path: string): any {
  if (!obj || !path) return undefined;
  
  const parts = path.split('.');
  let current = obj;
  
  for (const part of parts) {
    if (current === null || current === undefined) {
      return undefined;
    }
    
    // Soporte para índices de array: items[0], users[2], etc.
    if (part.includes('[')) {
      const match = part.match(/^(.+?)\[(\d+)\]$/);
      if (match) {
        const [, key, index] = match;
        current = current[key]?.[parseInt(index)];
      } else {
        // Si no matchea el patrón, intentar acceso directo
        current = current[part];
      }
    } else {
      current = current[part];
    }
  }
  
  return current;
}

/**
 * Resuelve todos los parámetros dinámicos de un step
 * Busca tokens {{step_X.output.Y}} y los reemplaza con valores reales
 * 
 * @param params - Parámetros del step que pueden contener tokens
 * @param executionContext - Array de resultados de steps previos
 * @returns Parámetros con valores resueltos
 */
export function resolveDynamicParams(params: any, executionContext: any[]): any {
  if (!params || typeof params !== 'object') {
    return params;
  }
  
  const resolved = { ...params };
  
  Object.keys(resolved).forEach(key => {
    const value = resolved[key];
    
    // Solo procesar strings que contienen tokens de output
    if (typeof value === 'string' && value.includes('.output.')) {
      try {
        // Limpiar el token: {{step_0.output.data.user.id}} → step_0.output.data.user.id
        const cleaned = value.replace(/{{|}}/g, '').trim();
        
        // Split en .output. para separar step de path
        const parts = cleaned.split('.output.');
        
        if (parts.length === 2) {
          const stepPart = parts[0]; // "step_0"
          const outputPath = parts[1]; // "data.user.id" o "id"
          
          // Extraer índice del step
          const stepIndex = parseInt(stepPart.replace('step_', ''));
          
          if (isNaN(stepIndex)) {
            workerLogger.warn({ 
              token: value, 
              stepPart 
            }, '⚠️ Índice de step inválido en token');
            return;
          }
          
          // Obtener el output del step previo
          const sourceOutput = executionContext[stepIndex]?.detail;
          
          if (!sourceOutput) {
            workerLogger.warn({ 
              stepIndex, 
              token: value 
            }, '⚠️ No hay output disponible para el step referenciado');
            return;
          }
          
          // Resolver el path (soporta anidación)
          const extracted = resolveNestedPath(sourceOutput, outputPath);
          
          if (extracted !== undefined) {
            resolved[key] = extracted;
            workerLogger.info({ 
              key, 
              token: value, 
              resolvedValue: JSON.stringify(extracted).substring(0, 100) 
            }, '✅ Token resuelto exitosamente');
          } else {
            workerLogger.warn({ 
              key,
              token: value,
              outputPath,
              availableKeys: Object.keys(sourceOutput).join(', ')
            }, '⚠️ No se encontró el path en el output del step');
            
            // Intento de fallback: buscar en arrays comunes
            const extracted = attemptArrayFallback(sourceOutput, outputPath);
            if (extracted !== undefined) {
              resolved[key] = extracted;
              workerLogger.info({ key, fallbackValue: extracted }, '✅ Valor resuelto con fallback');
            }
          }
        }
      } catch (error: any) {
        workerLogger.error({ 
          error: error.message, 
          token: value,
          key
        }, '❌ Error resolviendo token dinámico');
      }
    }
  });
  
  return resolved;
}

/**
 * Fallback inteligente: busca en arrays comunes cuando el path directo falla
 * Útil cuando APIs retornan {data: [items]} en vez de {items: []}
 */
function attemptArrayFallback(output: any, outputKey: string): any {
  const commonArrayKeys = ['data', 'results', 'items', 'products', 'orders', 'users', 'tasks'];
  
  for (const arrayKey of commonArrayKeys) {
    if (Array.isArray(output[arrayKey]) && output[arrayKey].length > 0) {
      const firstItem = output[arrayKey][0];
      if (firstItem && firstItem[outputKey] !== undefined) {
        workerLogger.info({ 
          arrayKey, 
          outputKey 
        }, '🔄 Usando fallback de array común');
        return firstItem[outputKey];
      }
    }
  }
  
  return undefined;
}

/**
 * Extrae todos los campos disponibles de un output (para UI)
 * Útil para mostrar opciones de conexión basadas en outputs reales
 * 
 * @param output - Output de un step ejecutado
 * @param maxDepth - Profundidad máxima de anidación (default: 3)
 * @returns Array de campos con metadata
 */
export interface OutputField {
  path: string;
  type: string;
  sample: string;
  isArray: boolean;
}

export function extractOutputFields(
  output: any, 
  maxDepth: number = 3,
  prefix: string = '',
  currentDepth: number = 0
): OutputField[] {
  const fields: OutputField[] = [];
  
  if (!output || typeof output !== 'object' || currentDepth >= maxDepth) {
    return fields;
  }
  
  Object.entries(output).forEach(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    const isArray = Array.isArray(value);
    const type = isArray ? 'array' : typeof value;
    
    // Crear sample truncado
    let sample = '';
    if (value === null || value === undefined) {
      sample = 'null';
    } else if (isArray) {
      sample = `[${(value as unknown[]).length} items]`;
    } else if (type === 'object') {
      sample = '{...}';
    } else {
      sample = String(value).substring(0, 50);
      if (String(value).length > 50) sample += '...';
    }
    
    // Agregar campo actual
    fields.push({
      path,
      type,
      sample,
      isArray
    });
    
    // Recursión en objetos (no arrays vacíos)
    if (type === 'object' && value !== null && value !== undefined) {
      fields.push(...extractOutputFields(value, maxDepth, path, currentDepth + 1));
    }
    
    // Para arrays, extraer campos del primer elemento
    if (isArray && (value as unknown[]).length > 0 && typeof (value as unknown[])[0] === 'object') {
      const arrayPath = `${path}[0]`;
      fields.push(...extractOutputFields((value as unknown[])[0], maxDepth, arrayPath, currentDepth + 1));
    }
  });
  
  return fields;
}

/**
 * Valida si un token tiene el formato correcto
 * @example
 * isValidToken("{{step_0.output.id}}") → true
 * isValidToken("{{invalid}}") → false
 */
export function isValidToken(token: string): boolean {
  if (!token || typeof token !== 'string') return false;
  
  const pattern = /^{{step_\d+\.output\..+}}$/;
  return pattern.test(token.trim());
}

/**
 * Extrae información de un token
 * @example
 * parseToken("{{step_2.output.data.user.id}}") → {stepIndex: 2, outputPath: "data.user.id"}
 */
export interface ParsedToken {
  stepIndex: number;
  outputPath: string;
  isValid: boolean;
}

export function parseToken(token: string): ParsedToken {
  const defaultResult: ParsedToken = {
    stepIndex: -1,
    outputPath: '',
    isValid: false
  };
  
  if (!isValidToken(token)) {
    return defaultResult;
  }
  
  try {
    const cleaned = token.replace(/{{|}}/g, '');
    const [stepPart, ...rest] = cleaned.split('.output.');
    const stepIndex = parseInt(stepPart.replace('step_', ''));
    const outputPath = rest.join('.output.'); // Rejoin en caso de paths con ".output."
    
    return {
      stepIndex,
      outputPath,
      isValid: !isNaN(stepIndex) && outputPath.length > 0
    };
  } catch {
    return defaultResult;
  }
}