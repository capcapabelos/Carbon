// components/dashboard/modals/DiagnosticBadge.tsx
/**
 * Diagnostic Badge Component
 * 
 * Badge compacto que aparece inline en las cards de integración.
 * Al hacer clic, abre el modal de diagnóstico que usa Gemini para
 * generar soluciones personalizadas.
 * 
 * El modal se renderiza usando Portal para evitar problemas de z-index.
 */

'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, AlertTriangle, Info, CheckCircle } from 'lucide-react';
import ConnectionDiagnosticModal, { 
  type DiagnosticContext,
  detectCloudProvider,
  categorizeError,
} from './ConnectionDiagnosticModal';
import styles from '@/styles/modals/DiagnosticBadge.module.css';

// ============================================================================
// TYPES
// ============================================================================

export type BadgeType = 'error' | 'warning' | 'info' | 'success';

export interface DiagnosticBadgeProps {
  type: BadgeType;
  message: string;
  context: DiagnosticContext;
  onRetry?: () => void;
  showPreConnectionWarning?: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function DiagnosticBadge({
  type,
  message,
  context,
  onRetry,
  showPreConnectionWarning = false,
}: DiagnosticBadgeProps) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);

  // Crear contenedor del portal al montar
  useEffect(() => {
    let container = document.getElementById('diagnostic-modal-portal');
    if (!container) {
      container = document.createElement('div');
      container.id = 'diagnostic-modal-portal';
      document.body.appendChild(container);
    }
    setPortalContainer(container);
  }, []);

  const Icon = {
    error: AlertCircle,
    warning: AlertTriangle,
    info: Info,
    success: CheckCircle,
  }[type];

  const modalType = type === 'success' ? 'info' : type;

  // Renderizar modal via Portal
  const modalElement = isModalOpen && portalContainer ? createPortal(
    <ConnectionDiagnosticModal
      isOpen={isModalOpen}
      onClose={() => setIsModalOpen(false)}
      onRetry={onRetry}
      type={showPreConnectionWarning ? 'warning' : modalType}
      context={context}
    />,
    portalContainer
  ) : null;

  return (
    <>
      <button 
        className={`${styles.badge} ${styles[type]}`}
        onClick={() => setIsModalOpen(true)}
        title="Ver diagnóstico con IA"
      >
        <Icon size={14} />
        <span className={styles.message}>{message}</span>
        <span className={styles.arrow}>→</span>
      </button>
      {modalElement}
    </>
  );
}

// ============================================================================
// UTILITY: Generate badge from error
// ============================================================================

export interface GenerateBadgeResult {
  show: boolean;
  type: BadgeType;
  message: string;
}

export function generateBadgeFromError(
  errorMessage?: string | null,
  host?: string
): GenerateBadgeResult {
  if (!errorMessage) {
    return { show: false, type: 'info', message: '' };
  }

  const category = categorizeError(errorMessage);
  const provider = detectCloudProvider(host);

  switch (category) {
    case 'firewall':
      return {
        show: true,
        type: 'error',
        message: provider.needsFirewallConfig 
          ? `Firewall de ${provider.name}` 
          : 'Conexión bloqueada',
      };
    case 'auth':
      return {
        show: true,
        type: 'error',
        message: 'Credenciales incorrectas',
      };
    case 'dns':
      return {
        show: true,
        type: 'error',
        message: 'Servidor no encontrado',
      };
    case 'ssl':
      return {
        show: true,
        type: 'warning',
        message: 'Error de SSL',
      };
    default:
      return {
        show: true,
        type: 'error',
        message: 'Error de conexión',
      };
  }
}

export function generatePreConnectionWarning(host?: string): GenerateBadgeResult {
  if (!host || host.length < 5) {
    return { show: false, type: 'info', message: '' };
  }

  const provider = detectCloudProvider(host);

  if (provider.needsFirewallConfig) {
    return {
      show: true,
      type: 'warning',
      message: `Configurar firewall en ${provider.name}`,
    };
  }

  return { show: false, type: 'info', message: '' };
}

// Re-export utilities
export { detectCloudProvider, categorizeError };