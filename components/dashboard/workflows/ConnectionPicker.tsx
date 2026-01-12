/**
 * 🔗 ConnectionPicker Component
 * Selector inteligente de conexiones de data chaining
 * Muestra opciones basadas en outputs reales de steps anteriores
 */

"use client";

import React, { useState, useMemo } from 'react';
import { Link2, Info, ChevronDown, Search, Sparkles } from 'lucide-react';
import { extractOutputFields, validateConnection, type OutputField, type ParamMetadata } from '@/lib/workflows/dataChaining';
import styles from '@/styles/StepConfigModal.module.css';

interface ConnectionPickerProps {
  targetField: string;
  targetType: string;
  previousSteps: any[];
  executionResults?: any[];
  onSelect: (token: string) => void;
  currentValue: string;
  paramMetadata?: ParamMetadata;
  onShowHelp?: () => void;
}

export default function ConnectionPicker({
  targetField,
  targetType,
  previousSteps,
  executionResults = [],
  onSelect,
  currentValue,
  paramMetadata,
  onShowHelp
}: ConnectionPickerProps) {
  
  const [searchTerm, setSearchTerm] = useState('');
  const [isExpanded, setIsExpanded] = useState(false);

  // Generar opciones disponibles basadas en outputs reales
  const availableOptions = useMemo(() => {
    const options: Array<{
      stepIndex: number;
      stepTitle: string;
      fields: Array<OutputField & { token: string; validation: any }>;
    }> = [];

    previousSteps.forEach((step, idx) => {
      const stepOutput = executionResults[idx]?.detail;
      
      // Si hay output real, extraer campos dinámicamente
      const fields = stepOutput 
        ? extractOutputFields(stepOutput, 3) // Max 3 niveles de profundidad
        : [
            // Fallback a opciones genéricas si no hay output
            { path: 'id', type: 'string', sample: 'Identificador único', isArray: false },
            { path: 'url', type: 'string', sample: 'Enlace web', isArray: false },
            { path: 'text', type: 'string', sample: 'Contenido de texto', isArray: false }
          ];

      const enrichedFields = fields.map(field => {
        const token = `{{step_${idx}.output.${field.path}}}`;
        
        // Validar compatibilidad si tenemos metadata
        const validation = paramMetadata 
          ? validateConnection(
              { key: targetField, type: targetType, required: paramMetadata.required },
              { path: field.path, type: field.type, sample: field.sample }
            )
          : { valid: true };

        return { ...field, token, validation };
      });

      options.push({
        stepIndex: idx,
        stepTitle: step.display_title || `Paso ${idx + 1}`,
        fields: enrichedFields
      });
    });

    return options;
  }, [previousSteps, executionResults, targetField, targetType, paramMetadata]);

  // Filtrar por búsqueda
  const filteredOptions = useMemo(() => {
    if (!searchTerm) return availableOptions;

    const term = searchTerm.toLowerCase();
    return availableOptions.map(opt => ({
      ...opt,
      fields: opt.fields.filter(f => 
        f.path.toLowerCase().includes(term) ||
        opt.stepTitle.toLowerCase().includes(term)
      )
    })).filter(opt => opt.fields.length > 0);
  }, [availableOptions, searchTerm]);

  // No mostrar si no hay steps anteriores
  if (previousSteps.length === 0) {
    return null;
  }

  return (
    <div className={styles.helpRow}>
      {/* Botón de conexión inteligente */}
      <div className={styles.macConnectBtn} title="Vincular dato de paso anterior">
        <div 
          className={styles.macConnectLabel}
          onClick={() => setIsExpanded(!isExpanded)}
        >
          <Link2 size={12} strokeWidth={2.5} />
          <span>Conectar dato...</span>
          <ChevronDown 
            size={12} 
            className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`}
          />
        </div>

        {/* Dropdown expandido */}
        {isExpanded && (
          <div className={styles.connectionDropdown}>
            {/* Header con búsqueda */}
            <div className="p-3 border-b border-gray-700">
              <div className="flex items-center gap-2 mb-2">
                <Sparkles size={14} className="text-purple-400" />
                <span className="text-xs font-bold text-white">
                  Conexión Inteligente
                </span>
              </div>
              
              <div className="relative">
                <Search size={12} className="absolute left-2 top-2 text-gray-500" />
                <input
                  type="text"
                  placeholder="Buscar campo..."
                  className={styles.searchInput}
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                />
              </div>
            </div>

            {/* Lista de opciones */}
            <div className="max-h-64 overflow-y-auto">
              {filteredOptions.length === 0 ? (
                <div className="p-4 text-center text-gray-500 text-xs">
                  {searchTerm ? 'No se encontraron campos' : 'No hay campos disponibles'}
                </div>
              ) : (
                filteredOptions.map((option) => (
                  <div key={option.stepIndex} className={styles.connectionGroup}>
                    {/* Header del step */}
                    <div className={styles.connectionGroupHeader}>
                      <span className={styles.stepBadge}>{option.stepIndex + 1}</span>
                      <span className="text-xs font-semibold text-white truncate">
                        {option.stepTitle}
                      </span>
                    </div>

                    {/* Campos del step */}
                    {option.fields.map((field, fIdx) => (
                      <button
                        key={fIdx}
                        className={`${styles.connectionOption} ${
                          !field.validation.valid ? styles.connectionOptionWarning : ''
                        }`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect(field.token);
                          setIsExpanded(false);
                          setSearchTerm('');
                        }}
                        title={field.validation.warning || field.validation.error || ''}
                      >
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <span className={styles.fieldIcon}>
                            {getFieldIcon(field.type)}
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-medium text-white truncate">
                              {field.path}
                            </div>
                            <div className="text-[10px] text-gray-500 truncate">
                              {field.sample}
                            </div>
                          </div>
                          <span className={styles.typeBadge}>
                            {field.type}
                          </span>
                        </div>

                        {/* Warning/Error indicator */}
                        {(field.validation.warning || field.validation.error) && (
                          <span className="text-yellow-400 text-xs">⚠️</span>
                        )}
                      </button>
                    ))}
                  </div>
                ))
              )}
            </div>

            {/* Footer */}
            <div className="p-2 border-t border-gray-700 bg-gray-900">
              <div className="text-[10px] text-gray-500 text-center">
                {filteredOptions.reduce((acc, opt) => acc + opt.fields.length, 0)} campos disponibles
              </div>
            </div>
          </div>
        )}

        {/* Select overlay invisible (fallback para accesibilidad) */}
        <select
          className={styles.variableSelectOverlay}
          value=""
          onChange={(e) => {
            if (e.target.value) {
              onSelect(e.target.value);
            }
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <option value="" disabled>
            Seleccionar origen de dato...
          </option>
          {availableOptions.map((opt) => (
            <optgroup key={opt.stepIndex} label={`${opt.stepIndex + 1}. ${opt.stepTitle}`}>
              {opt.fields.map((field, fIdx) => (
                <option key={fIdx} value={field.token}>
                  {field.path} ({field.type}) - {field.sample}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>

      {/* Botón de ayuda */}
      {onShowHelp && (
        <button
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onShowHelp();
          }}
          className={styles.appleDisclaimerBtn}
        >
          <span className="flex items-center gap-1">
            <Info size={11} strokeWidth={2} /> ¿Cómo funciona?
          </span>
        </button>
      )}
    </div>
  );
}

/**
 * Helper: Determina el emoji/icono según el tipo de campo
 */
function getFieldIcon(type: string): string {
  const iconMap: Record<string, string> = {
    'string': '📝',
    'number': '🔢',
    'boolean': '✓',
    'array': '📋',
    'object': '📦'
  };
  return iconMap[type] || '⚡';
}