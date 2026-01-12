/**
 * 🔗 Data Chaining Validator
 * Valida tokens, tipos y completitud de workflows
 */

import { allAvailableTools } from '@/lib/ai/tools/availableTools';
import { isValidToken, parseToken } from './resolver';
import { workerLogger } from '@/lib/logger';

/**
 * Normaliza un step a formato estándar
 * Acepta múltiples variantes (tool/technical_action, params/args)
 */
export function normalizeStep(rawStep: any): any {
  const actionName = rawStep.technical_action || rawStep.tool || rawStep.action || '';
  const params = rawStep.params || rawStep.args || rawStep.arguments || {};
  
  return {
    technical_action: actionName,
    params: params,
    display_title: rawStep.display_title || actionName,
    human_description: rawStep.human_description || '',
    status: rawStep.status || 'incomplete',
    missing_params: rawStep.missing_params || []
  };
}

/**
 * Resultado de validación de conexión
 */
export interface ValidationResult {
  valid: boolean;
  warning?: string;
  error?: string;
}

/**
 * Metadata de un parámetro
 */
export interface ParamMetadata {
  key: string;
  type: string;
  required: boolean;
  description?: string;
}

/**
 * Metadata de un output field
 */
export interface OutputMetadata {
  path: string;
  type: string;
  sample: any;
}

/**
 * Valida si una conexión de data chaining es compatible
 * Verifica tipos y da warnings si hay incompatibilidades
 */
export function validateConnection(
  targetParam: ParamMetadata,
  sourceOutput: OutputMetadata
): ValidationResult {
  
  // Mapa de tipos compatibles
  const typeCompatibilityMap: Record<string, string[]> = {
    'string': ['string', 'number', 'boolean'], // Casi todo puede convertirse a string
    'number': ['number', 'string'], // String numérico puede parsearse
    'boolean': ['boolean', 'string'], // "true"/"false" strings
    'array': ['array'],
    'object': ['object']
  };
  
  const targetType = targetParam.type || 'string';
  const sourceType = sourceOutput.type || 'string';
  
  // Verificar compatibilidad básica de tipos
  const compatibleTypes = typeCompatibilityMap[targetType] || [targetType];
  const isTypeCompatible = compatibleTypes.includes(sourceType);
  
  if (!isTypeCompatible) {
    return {
      valid: false,
      error: `Tipo incompatible: ${targetParam.key} espera ${targetType}, pero obtendrás ${sourceType}`
    };
  }
  
  // Validaciones específicas por nombre de campo
  const targetKeyLower = targetParam.key.toLowerCase();
  const sourcePathLower = sourceOutput.path.toLowerCase();
  
  // Warning si conectas un campo de email a algo que no parece email
  if (targetKeyLower.includes('email') && !sourcePathLower.includes('email') && !sourcePathLower.includes('mail')) {
    return {
      valid: true,
      warning: `⚠️ Conectando "${sourceOutput.path}" a "${targetParam.key}". Verifica que sea un email válido.`
    };
  }
  
  // Warning si conectas un campo de URL a algo que no parece URL
  if (targetKeyLower.includes('url') && !sourcePathLower.includes('url') && !sourcePathLower.includes('link')) {
    return {
      valid: true,
      warning: `⚠️ Conectando "${sourceOutput.path}" a "${targetParam.key}". Verifica que sea una URL válida.`
    };
  }
  
  // Warning si conectas un ID a un campo de texto largo
  if (sourcePathLower.includes('id') && (targetKeyLower.includes('message') || targetKeyLower.includes('body'))) {
    return {
      valid: true,
      warning: `⚠️ Conectando un ID a un campo de texto. ¿Es esto intencional?`
    };
  }
  
  // Todo OK
  return { valid: true };
}

/**
 * Verifica si un valor de parámetro está completo y es válido
 * Considera data chaining válido como "completo"
 */
export function isParamComplete(value: any): boolean {
  // Valores vacíos
  if (value === null || value === undefined || value === '') {
    return false;
  }
  
  // Arrays vacíos
  if (Array.isArray(value) && value.length === 0) {
    return false;
  }
  
  // Placeholders inválidos
  if (typeof value === 'string') {
    const invalidPlaceholders = [
      '{{REQUIRES_INPUT}}',
      '{{MISSING}}',
      'your_workspace_id',
      'your_channel_id',
      'your_email',
      'your_id'
    ];
    
    if (invalidPlaceholders.some(placeholder => value.includes(placeholder))) {
      return false;
    }
    
    // Data chaining es válido
    if (value.includes('.output.') && isValidToken(value)) {
      return true;
    }
  }
  
  return true;
}

/**
 * Verifica si todos los steps están completos y listos para ejecutar
 * Retorna true solo si TODOS los campos requeridos están llenos
 */
export function checkCompletion(steps: any[]): boolean {
  if (!steps || steps.length === 0) {
    return false;
  }
  
  for (const rawStep of steps) {
    const step = normalizeStep(rawStep);
    
    // Tareas manuales siempre están "completas"
    if (step.technical_action === 'manual_task_fallback') {
      continue;
    }
    
    // Buscar definición de la tool
    const toolDef = allAvailableTools.find(t => t.function.name === step.technical_action);
    
    if (!toolDef) {
      workerLogger.warn({ 
        technical_action: step.technical_action 
      }, '⚠️ Tool desconocida detectada en validación');
      return false;
    }
    
    // Obtener campos requeridos
    const requiredFields = toolDef.function.parameters.required || [];
    
    // Verificar cada campo requerido
    for (const field of requiredFields) {
      const value = step.params?.[field];
      
      if (!isParamComplete(value)) {
        workerLogger.info({ 
          field, 
          value, 
          technical_action: step.technical_action 
        }, '❌ Campo requerido incompleto');
        return false;
      }
    }
  }
  
  return true;
}

/**
 * Valida un token específico contra el contexto disponible
 * Verifica que el step referenciado exista y sea anterior
 */
export function validateTokenAgainstContext(
  token: string, 
  currentStepIndex: number,
  totalSteps: number
): ValidationResult {
  
  if (!isValidToken(token)) {
    return {
      valid: false,
      error: 'Formato de token inválido. Debe ser {{step_X.output.campo}}'
    };
  }
  
  const parsed = parseToken(token);
  
  if (!parsed.isValid) {
    return {
      valid: false,
      error: 'No se pudo parsear el token correctamente'
    };
  }
  
  // Verificar que el step referenciado exista
  if (parsed.stepIndex >= totalSteps) {
    return {
      valid: false,
      error: `El step ${parsed.stepIndex} no existe (solo hay ${totalSteps} steps)`
    };
  }
  
  // Verificar que sea un step anterior (no puede referenciar a sí mismo o futuros)
  if (parsed.stepIndex >= currentStepIndex) {
    return {
      valid: false,
      error: `No puedes referenciar el step ${parsed.stepIndex} desde el step ${currentStepIndex}. Solo puedes conectar con steps anteriores.`
    };
  }
  
  return { valid: true };
}

/**
 * Obtiene metadata de los parámetros de una tool
 * Útil para la UI de configuración
 */
export function getToolParamMetadata(technicalAction: string): ParamMetadata[] {
  const toolDef = allAvailableTools.find(t => t.function.name === technicalAction);
  
  if (!toolDef) {
    return [];
  }
  
  const properties = toolDef.function.parameters.properties;
  const required = toolDef.function.parameters.required || [];
  
  return Object.entries(properties).map(([key, prop]: [string, any]) => ({
    key,
    type: prop.type,
    required: required.includes(key),
    description: prop.description
  }));
}

/**
 * Analiza un step y retorna información sobre sus conexiones
 */
export interface StepConnectionInfo {
  hasConnections: boolean;
  connectedParams: string[];
  tokens: string[];
}

export function analyzeStepConnections(step: any): StepConnectionInfo {
  const normalized = normalizeStep(step);
  const connectedParams: string[] = [];
  const tokens: string[] = [];
  
  Object.entries(normalized.params || {}).forEach(([key, value]) => {
    if (typeof value === 'string' && value.includes('.output.') && isValidToken(value)) {
      connectedParams.push(key);
      tokens.push(value);
    }
  });
  
  return {
    hasConnections: connectedParams.length > 0,
    connectedParams,
    tokens
  };
}

/**
 * Limpia parámetros de placeholders inválidos
 * Útil en normalización
 */
export function cleanParams(params: any): any {
  const cleaned = { ...params };
  
  Object.keys(cleaned).forEach(key => {
    const val = cleaned[key];
    
    if (typeof val === 'string') {
      // Remover placeholders comunes
      if (
        val.includes('{{REQUIRES_INPUT}}') || 
        val.includes('{{MISSING}}') || 
        val === 'your_workspace_id' ||
        val === 'your_channel_id' ||
        val === 'your_email'
      ) {
        cleaned[key] = '';
      }
      // Limpiar tokens mal formados (excepto data chaining válido)
      else if (val.includes('{{') && !val.includes('.output.')) {
        cleaned[key] = val.replace(/\{\{|\}\}/g, '').trim();
      }
    }
  });
  
  return cleaned;
}