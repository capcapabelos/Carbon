/**
 * 🔗 ConnectionChip Component
 * Muestra una conexión activa de data chaining de forma visual
 */

"use client";

import React, { useMemo } from 'react';
import { Sparkles, Unlink, ArrowRight } from 'lucide-react';
import { parseToken, resolveNestedPath } from '@/lib/workflows/dataChaining';
import styles from '@/styles/StepConfigModal.module.css';

interface ConnectionChipProps {
  token: string;
  previousSteps: any[];
  onRemove: () => void;
  showPreview?: boolean;
  previewValue?: any;
  executionResults?: any[];
}

export default function ConnectionChip({
  token,
  previousSteps,
  onRemove,
  showPreview = false,
  previewValue,
  executionResults = []
}: ConnectionChipProps) {
  
  // Parsear el token para extraer información
  const tokenInfo = useMemo(() => {
    const parsed = parseToken(token);
    
    if (!parsed.isValid) {
      return {
        stepTitle: 'Conexión inválida',
        fieldName: token,
        stepIndex: -1,
        isValid: false
      };
    }

    const stepTitle = previousSteps[parsed.stepIndex]?.display_title || `Paso ${parsed.stepIndex + 1}`;
    const fieldName = getFriendlyFieldName(parsed.outputPath);

    return {
      stepTitle,
      fieldName,
      stepIndex: parsed.stepIndex,
      outputPath: parsed.outputPath,
      isValid: true
    };
  }, [token, previousSteps]);

  // Obtener preview del valor si está disponible
  const previewData = useMemo(() => {
    if (!showPreview || !tokenInfo.isValid) return null;

    // Si se pasó un previewValue explícito, usarlo
    if (previewValue !== undefined) {
      return formatPreviewValue(previewValue);
    }

    // Si no, intentar extraerlo de executionResults
    if (executionResults.length > 0 && tokenInfo.stepIndex >= 0) {
      const stepOutput = executionResults[tokenInfo.stepIndex]?.detail;
      if (stepOutput && tokenInfo.outputPath) {
        const resolvedValue = resolveNestedPath(stepOutput, tokenInfo.outputPath);
        if (resolvedValue !== undefined) {
          return formatPreviewValue(resolvedValue);
        }
      }
    }

    return null;
  }, [showPreview, previewValue, executionResults, tokenInfo]);

  return (
    <div className="mb-2">
      {/* Chip principal */}
      <div className={`${styles.dynamicChipWrapper} ${!tokenInfo.isValid ? styles.dynamicChipError : ''}`}>
        <div className={styles.dynamicChipIcon}>
          <Sparkles size={14} className="text-purple-400" />
        </div>
        
        <div className="flex flex-col flex-1 min-w-0">
          <span className="text-[10px] text-purple-300 font-bold uppercase tracking-wider">
            Conexión Inteligente Activa
          </span>
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <span className="truncate">{tokenInfo.stepTitle}</span>
            <ArrowRight size={12} className="text-gray-500 flex-shrink-0" />
            <span className="truncate">{tokenInfo.fieldName}</span>
          </div>
        </div>

        <button
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onRemove();
          }}
          className={styles.dynamicChipRemove}
          title="Restaurar valor manual"
        >
          <Unlink size={14} />
        </button>
      </div>

      {/* Preview del valor (si está disponible) */}
      {previewData && (
        <div className={styles.connectionPreview}>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[10px] text-gray-500 font-medium uppercase">
              Valor Actual
            </span>
            <span className={styles.previewTypeBadge}>{previewData.type}</span>
          </div>
          <div className="text-xs text-gray-300 font-mono break-all">
            {previewData.display}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Helper: Convierte nombres técnicos en nombres legibles
 */
function getFriendlyFieldName(path: string): string {
  const friendlyKeyMap: Record<string, string> = {
    'id': 'ID del Resultado',
    'url': 'Enlace Generado',
    'text': 'Contenido de Texto',
    'file_url': 'Archivo Adjunto',
    'name': 'Nombre',
    'title': 'Título',
    'email': 'Correo Electrónico',
    'phone': 'Teléfono',
    'status': 'Estado',
    'date': 'Fecha',
    'amount': 'Monto',
    'description': 'Descripción',
    'message': 'Mensaje'
  };

  // Si es un path simple, buscar en el mapa
  const simplePath = path.split('.').pop() || path;
  if (friendlyKeyMap[simplePath]) {
    return friendlyKeyMap[simplePath];
  }

  // Si es un path complejo, formatearlo bien
  if (path.includes('.')) {
    return path
      .split('.')
      .map(part => {
        // Capitalizar primera letra de cada parte
        return part.charAt(0).toUpperCase() + part.slice(1);
      })
      .join(' → ');
  }

  // Fallback: capitalizar y reemplazar underscores
  return simplePath
    .replace(/_/g, ' ')
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Helper: Formatea el valor de preview para mostrarlo
 */
function formatPreviewValue(value: any): { display: string; type: string } | null {
  if (value === null) {
    return { display: 'null', type: 'null' };
  }

  if (value === undefined) {
    return null;
  }

  const type = Array.isArray(value) ? 'array' : typeof value;

  switch (type) {
    case 'string':
      // Truncar strings largos
      const truncated = value.length > 100 ? `${value.substring(0, 100)}...` : value;
      return { display: `"${truncated}"`, type: 'string' };

    case 'number':
      return { display: String(value), type: 'number' };

    case 'boolean':
      return { display: value ? 'true' : 'false', type: 'boolean' };

    case 'array':
      return { 
        display: `[${value.length} elementos]`, 
        type: 'array' 
      };

    case 'object':
      // Mostrar versión compacta del objeto
      const keys = Object.keys(value);
      const preview = keys.slice(0, 3).map(k => `${k}: ${JSON.stringify(value[k]).substring(0, 20)}`).join(', ');
      const moreKeys = keys.length > 3 ? `, +${keys.length - 3} más` : '';
      return { 
        display: `{ ${preview}${moreKeys} }`, 
        type: 'object' 
      };

    default:
      return { display: String(value).substring(0, 100), type: 'unknown' };
  }
}