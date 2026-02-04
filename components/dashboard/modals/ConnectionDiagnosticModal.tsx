// components/dashboard/modals/ConnectionDiagnosticModal.tsx
/**
 * Connection Diagnostic Modal - TRUE Generative UI
 * 
 * Este modal NO usa plantillas. Llama a Gemini 2.0 Flash para generar
 * diagnósticos personalizados al error específico del usuario.
 * 
 * El contenido es 100% generado por IA basándose en:
 * - El mensaje de error exacto
 * - El proveedor cloud detectado (AWS, GCP, Azure, etc.)
 * - El servicio de base de datos (MySQL, PostgreSQL, etc.)
 */

'use client';

import React, { useEffect, useState } from 'react';
import { X, AlertTriangle, Shield, Copy, RefreshCw, CheckCircle2, Loader2 } from 'lucide-react';
import styles from '@/styles/modals/ConnectionDiagnosticModal.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface DiagnosticContext {
  service: string;           // mysql, postgresql, etc.
  serviceName: string;       // MySQL, PostgreSQL, etc.
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  errorMessage?: string;
  errorCode?: string;
}

interface GeneratedDiagnostic {
  severity: 'error' | 'warning' | 'info';
  title: string;
  summary: string;
  explanation: string;
  steps: Array<{
    title: string;
    description: string;
    code?: string;
  }>;
  tips?: string[];
}

export type DiagnosticType = 'error' | 'warning' | 'info' | 'success';

export interface ConnectionDiagnosticModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRetry?: () => void;
  type: DiagnosticType;
  context: DiagnosticContext;
}

// ============================================================================
// CLOUD PROVIDER DETECTION (para UI hints, no para contenido)
// ============================================================================

export function detectCloudProvider(host?: string): { name: string; needsFirewallConfig: boolean } {
  if (!host) return { name: 'Desconocido', needsFirewallConfig: false };
  
  const h = host.toLowerCase();
  
  if (h.includes('.rds.amazonaws.com') || h.includes('amazonaws')) {
    return { name: 'AWS RDS', needsFirewallConfig: true };
  }
  if (h.includes('.cloudsql.') || h.includes('google')) {
    return { name: 'Google Cloud SQL', needsFirewallConfig: true };
  }
  if (h.includes('.database.windows.net') || h.includes('.database.azure.com')) {
    return { name: 'Azure', needsFirewallConfig: true };
  }
  if (h.includes('.railway.app')) {
    return { name: 'Railway', needsFirewallConfig: false };
  }
  if (h.includes('.render.com')) {
    return { name: 'Render', needsFirewallConfig: false };
  }
  if (h.includes('.supabase.co')) {
    return { name: 'Supabase', needsFirewallConfig: false };
  }
  if (h.includes('.psdb.cloud') || h.includes('planetscale')) {
    return { name: 'PlanetScale', needsFirewallConfig: false };
  }
  if (h.includes('.neon.tech')) {
    return { name: 'Neon', needsFirewallConfig: false };
  }
  
  return { name: 'Servidor', needsFirewallConfig: false };
}

// ============================================================================
// ERROR CATEGORIZATION (para UI hints)
// ============================================================================

export function categorizeError(errorMessage?: string): string {
  if (!errorMessage) return 'unknown';
  
  const msg = errorMessage.toLowerCase();
  
  if (msg.includes('timeout') || msg.includes('etimedout') || msg.includes('econnrefused')) {
    return 'firewall';
  }
  if (msg.includes('password') || msg.includes('authentication') || msg.includes('access denied')) {
    return 'auth';
  }
  if (msg.includes('enotfound') || msg.includes('getaddrinfo')) {
    return 'dns';
  }
  if (msg.includes('ssl') || msg.includes('certificate')) {
    return 'ssl';
  }
  
  return 'unknown';
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ConnectionDiagnosticModal({
  isOpen,
  onClose,
  onRetry,
  type,
  context,
}: ConnectionDiagnosticModalProps) {
  const [isLoading, setIsLoading] = useState(true);
  const [diagnostic, setDiagnostic] = useState<GeneratedDiagnostic | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  // Generar diagnóstico cuando se abre el modal
  useEffect(() => {
    if (isOpen && context.errorMessage) {
      generateDiagnostic();
    }
  }, [isOpen, context.errorMessage]);

  const generateDiagnostic = async () => {
    setIsLoading(true);
    setError(null);
    
    try {
      const response = await fetch('/api/integrations/diagnostics/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(context),
      });

      if (!response.ok) {
        throw new Error('Error al generar diagnóstico');
      }

      const data = await response.json();
      setDiagnostic(data.diagnostic);
    } catch (err) {
      console.error('Error generating diagnostic:', err);
      setError('No pudimos generar el diagnóstico. Por favor, revisa tu conexión.');
      
      // Fallback básico
      setDiagnostic({
        severity: 'error',
        title: 'Error de conexión',
        summary: context.errorMessage || 'No pudimos conectar a tu base de datos.',
        explanation: 'Verifica que los datos de conexión sean correctos.',
        steps: [
          {
            title: 'Verifica las credenciales',
            description: 'Asegúrate de que el host, usuario y contraseña sean correctos.',
          },
        ],
      });
    } finally {
      setIsLoading(false);
    }
  };

  const copyToClipboard = (text: string, index: number) => {
    navigator.clipboard.writeText(text);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

  if (!isOpen) return null;

  const provider = detectCloudProvider(context.host);

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className={styles.header}>
          <div className={styles.headerIcon}>
            {isLoading ? (
              <Loader2 className={styles.spinner} size={28} />
            ) : (
              <Shield className={styles.iconError} size={28} />
            )}
          </div>
          <div className={styles.headerText}>
            <h2 className={styles.title}>
              {isLoading ? 'Analizando error...' : diagnostic?.title || 'Error de conexión'}
            </h2>
            {!isLoading && diagnostic && (
              <p className={styles.subtitle}>{diagnostic.summary}</p>
            )}
          </div>
          <button className={styles.closeButton} onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <div className={styles.content}>
          {isLoading ? (
            <div className={styles.loadingState}>
              <div className={styles.loadingPulse}></div>
              <p>Gemini está analizando el error y generando una solución personalizada...</p>
            </div>
          ) : diagnostic ? (
            <>
              {/* Explanation */}
              <div className={styles.section}>
                <p className={styles.explanation}>{diagnostic.explanation}</p>
              </div>

              {/* Steps */}
              {diagnostic.steps.length > 0 && (
                <div className={styles.section}>
                  <h3 className={styles.sectionTitle}>Pasos para resolver</h3>
                  <div className={styles.stepsList}>
                    {diagnostic.steps.map((step, index) => (
                      <div key={index} className={styles.stepItem}>
                        <div className={styles.stepNumber}>{index + 1}</div>
                        <div className={styles.stepContent}>
                          <h4 className={styles.stepTitle}>{step.title}</h4>
                          <p className={styles.stepDescription}>{step.description}</p>
                          {step.code && (
                            <div className={styles.codeBlock}>
                              <code>{step.code}</code>
                              <button 
                                className={styles.copyButton}
                                onClick={() => copyToClipboard(step.code!, index)}
                              >
                                {copiedIndex === index ? (
                                  <CheckCircle2 size={14} />
                                ) : (
                                  <Copy size={14} />
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Tips */}
              {diagnostic.tips && diagnostic.tips.length > 0 && (
                <div className={styles.section}>
                  <div className={styles.tipsBox}>
                    {diagnostic.tips.map((tip, index) => (
                      <div key={index} className={styles.tipItem}>
                        <CheckCircle2 size={14} />
                        <span>{tip}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : error ? (
            <div className={styles.errorState}>
              <AlertTriangle size={24} />
              <p>{error}</p>
            </div>
          ) : null}
        </div>

        {/* Actions */}
        <div className={styles.actions}>
          {onRetry && (
            <button onClick={onRetry} className={`${styles.button} ${styles.primary}`}>
              <RefreshCw size={16} />
              Reintentar conexión
            </button>
          )}
          <button onClick={onClose} className={`${styles.button} ${styles.ghost}`}>
            Cerrar
          </button>
        </div>

        {/* Provider Badge */}
        {provider.name !== 'Desconocido' && (
          <div className={styles.providerBadge}>
            Detectado: {provider.name}
          </div>
        )}
      </div>
    </div>
  );
}