/**
 * 🔗 useDataChaining Hook
 * Maneja toda la lógica de data chaining en componentes React
 * Centraliza: backups, validación, actualización de params
 */

import { useState, useCallback } from 'react';
import { 
  parseToken, 
  isValidToken,
  validateConnection,
  type ParamMetadata,
  type OutputMetadata,
  type ValidationResult 
} from '@/lib/workflows/dataChaining';

export interface UseDataChainingOptions {
  /** Si mantener backup de valores manuales al conectar */
  keepBackup?: boolean;
  /** Callback cuando cambia un parámetro */
  onChange?: (stepIndex: number, paramKey: string, value: any) => void;
  /** Validar automáticamente las conexiones */
  autoValidate?: boolean;
  /** Callback cuando hay un warning de validación */
  onValidationWarning?: (warning: string) => void;
}

export interface UseDataChainingReturn {
  /** Actualizar parámetro de un step */
  updateStepParam: (stepIndex: number, paramKey: string, value: any) => void;
  /** Obtener información legible de un token */
  getReadableToken: (token: string, previousSteps: any[]) => ReadableTokenInfo | null;
  /** Backups de valores manuales */
  paramBackups: Record<string, string>;
  /** Validar una conexión */
  validateConnectionWrapper: (targetParam: ParamMetadata, sourceOutput: OutputMetadata) => ValidationResult;
  /** Limpiar backups */
  clearBackups: () => void;
  /** Obtener backup de un campo específico */
  getBackup: (stepIndex: number, paramKey: string) => string | undefined;
  /** Restaurar backup de un campo */
  restoreBackup: (stepIndex: number, paramKey: string) => string | undefined;
}

export interface ReadableTokenInfo {
  title: string;
  subtitle: string;
  stepIndex: number;
  rawToken: string;
}

/**
 * Hook principal para manejar data chaining
 */
export function useDataChaining(
  workflowSteps: any[],
  setWorkflowSteps: React.Dispatch<React.SetStateAction<any[]>>,
  options: UseDataChainingOptions = {}
): UseDataChainingReturn {
  
  const {
    keepBackup = true,
    onChange,
    autoValidate = false,
    onValidationWarning
  } = options;

  // Estado: backups de valores manuales
  const [paramBackups, setParamBackups] = useState<Record<string, string>>({});

  /**
   * Actualiza un parámetro de un step con lógica de backup
   */
  const updateStepParam = useCallback((
    stepIndex: number, 
    paramKey: string, 
    value: any
  ) => {
    setWorkflowSteps(prev => {
      const currentStep = prev[stepIndex];
      if (!currentStep) return prev;

      const currentValue = currentStep?.params?.[paramKey] || '';
      const backupKey = `${stepIndex}-${paramKey}`;

      // LÓGICA DE BACKUP
      if (keepBackup) {
        // Si el nuevo valor es un token, guardar el valor manual actual
        if (typeof value === 'string' && value.includes('.output.')) {
          if (typeof currentValue === 'string' && 
              !currentValue.includes('.output.') && 
              currentValue !== '') {
            setParamBackups(pb => ({ ...pb, [backupKey]: currentValue }));
          }
        }
        // Si el nuevo valor está vacío, intentar restaurar backup
        else if (value === '' || value === null) {
          const backup = paramBackups[backupKey];
          if (backup) {
            value = backup;
          }
        }
      }

      // No actualizar si el valor no cambió
      if (currentStep?.params?.[paramKey] === value) {
        return prev;
      }

      // Actualizar el step
      const newSteps = [...prev];
      newSteps[stepIndex] = {
        ...newSteps[stepIndex],
        params: { 
          ...newSteps[stepIndex].params, 
          [paramKey]: value 
        }
      };

      // Callback opcional
      if (onChange) {
        onChange(stepIndex, paramKey, value);
      }

      return newSteps;
    });
  }, [workflowSteps, keepBackup, paramBackups, onChange, setWorkflowSteps]);

  /**
   * Convierte un token en información legible para UI
   */
  const getReadableToken = useCallback((
    token: string, 
    previousSteps: any[]
  ): ReadableTokenInfo | null => {
    if (!isValidToken(token)) {
      return null;
    }

    try {
      const parsed = parseToken(token);
      
      if (!parsed.isValid) {
        return null;
      }

      const stepTitle = previousSteps[parsed.stepIndex]?.display_title || 
                       `Paso ${parsed.stepIndex + 1}`;
      
      // Mapa de nombres amigables
      const friendlyKeyMap: Record<string, string> = {
        'id': 'ID del Resultado',
        'url': 'Enlace Generado',
        'text': 'Contenido de Texto',
        'file_url': 'Archivo Adjunto',
        'name': 'Nombre',
        'title': 'Título',
        'email': 'Email',
        'date': 'Fecha',
        'status': 'Estado'
      };

      const outputPath = parsed.outputPath;
      const simplePath = outputPath.split('.').pop() || outputPath;
      const subtitle = friendlyKeyMap[simplePath] || 
                      simplePath
                        .replace(/_/g, ' ')
                        .split(' ')
                        .map(w => w.charAt(0).toUpperCase() + w.slice(1))
                        .join(' ');

      return {
        title: stepTitle,
        subtitle,
        stepIndex: parsed.stepIndex + 1, // 1-based para UI
        rawToken: token
      };
    } catch (e) {
      return null;
    }
  }, []);

  /**
   * Wrapper de validateConnection con warning callback
   */
  const validateConnectionWrapper = useCallback((
    targetParam: ParamMetadata,
    sourceOutput: OutputMetadata
  ): ValidationResult => {
    const result = validateConnection(targetParam, sourceOutput);
    
    if (result.warning && onValidationWarning && autoValidate) {
      onValidationWarning(result.warning);
    }
    
    return result;
  }, [autoValidate, onValidationWarning]);

  /**
   * Limpia todos los backups
   */
  const clearBackups = useCallback(() => {
    setParamBackups({});
  }, []);

  /**
   * Obtiene el backup de un campo específico
   */
  const getBackup = useCallback((
    stepIndex: number, 
    paramKey: string
  ): string | undefined => {
    const backupKey = `${stepIndex}-${paramKey}`;
    return paramBackups[backupKey];
  }, [paramBackups]);

  /**
   * Restaura el backup de un campo
   */
  const restoreBackup = useCallback((
    stepIndex: number, 
    paramKey: string
  ): string | undefined => {
    const backup = getBackup(stepIndex, paramKey);
    if (backup) {
      updateStepParam(stepIndex, paramKey, backup);
      // Limpiar el backup después de restaurar
      const backupKey = `${stepIndex}-${paramKey}`;
      setParamBackups(prev => {
        const newBackups = { ...prev };
        delete newBackups[backupKey];
        return newBackups;
      });
    }
    return backup;
  }, [getBackup, updateStepParam]);

  return {
    updateStepParam,
    getReadableToken,
    paramBackups,
    validateConnectionWrapper,
    clearBackups,
    getBackup,
    restoreBackup
  };
}

/**
 * Hook auxiliar: Detecta si un step tiene conexiones activas
 */
export function useStepConnections(step: any): {
  hasConnections: boolean;
  connectedParams: string[];
  tokens: string[];
} {
  const params = step?.params || {};
  const connectedParams: string[] = [];
  const tokens: string[] = [];

  Object.entries(params).forEach(([key, value]) => {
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
 * Hook auxiliar: Valida todas las conexiones de un workflow
 */
export function useWorkflowConnectionsValidation(
  steps: any[]
): {
  isValid: boolean;
  invalidConnections: Array<{
    stepIndex: number;
    paramKey: string;
    error: string;
  }>;
} {
  const invalidConnections: Array<{
    stepIndex: number;
    paramKey: string;
    error: string;
  }> = [];

  steps.forEach((step, stepIndex) => {
    const params = step?.params || {};
    
    Object.entries(params).forEach(([paramKey, value]) => {
      if (typeof value === 'string' && value.includes('.output.')) {
        if (!isValidToken(value)) {
          invalidConnections.push({
            stepIndex,
            paramKey,
            error: 'Token inválido'
          });
          return;
        }

        const parsed = parseToken(value);
        
        // Verificar que no referencie a sí mismo o steps futuros
        if (parsed.stepIndex >= stepIndex) {
          invalidConnections.push({
            stepIndex,
            paramKey,
            error: `No puede referenciar el step ${parsed.stepIndex} desde el step ${stepIndex}`
          });
        }

        // Verificar que el step referenciado exista
        if (parsed.stepIndex >= steps.length) {
          invalidConnections.push({
            stepIndex,
            paramKey,
            error: `El step ${parsed.stepIndex} no existe`
          });
        }
      }
    });
  });

  return {
    isValid: invalidConnections.length === 0,
    invalidConnections
  };
}

export default useDataChaining;