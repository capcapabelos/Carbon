// components/modals/CredentialModal.tsx
/**
 * Modal de Credenciales Reutilizable
 * 
 * Usado para configurar conexiones que NO requieren OAuth:
 * - Databases (Oracle, MySQL, PostgreSQL, etc.)
 * - API Keys (Supabase, Redis, etc.)
 * 
 * Para OAuth (Gmail, Slack, etc.), se usa redirect directo.
 */

'use client';

import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  X, Key, Check, AlertCircle, Loader2,
  Eye, EyeOff, Database, RefreshCw, ExternalLink,
  ShieldCheck, Server, Plug,
} from 'lucide-react';
import Image from 'next/image';
import { toast } from 'sonner';
import { CredentialRegistry, type CredentialField } from '@/lib/nodes/credentials/registry';

import styles from '@/styles/modals/CredentialModal.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface CredentialModalProps {
  isOpen: boolean;
  onClose: () => void;
  integrationId: string;
  integrationName: string;
  integrationLogo: string;
  credentialType: string;  // Nombre en CredentialRegistry (e.g., 'oracleDBApi')
  connectPath: string;     // API endpoint (e.g., '/api/integrations/oracle/connect')
  userId: string;
  onSuccess?: () => void;
  darkMode?: boolean;
}

interface TestResult {
  success: boolean;
  message?: string;
  details?: Record<string, any>;
}

// ============================================================================
// COMPONENT
// ============================================================================

export function CredentialModal({
  isOpen,
  onClose,
  integrationId,
  integrationName,
  integrationLogo,
  credentialType,
  connectPath,
  userId,
  onSuccess,
  darkMode = false,
}: CredentialModalProps) {
  // State
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [showPassword, setShowPassword] = useState<Record<string, boolean>>({});
  const [isTesting, setIsTesting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  // Obtener campos desde CredentialRegistry
  const fields = useMemo((): CredentialField[] => {
    if (!credentialType) return [];
    return CredentialRegistry.getFieldsForCredential(credentialType);
  }, [credentialType]);

  // URL de documentación
  const docsUrl = useMemo(() => {
    return CredentialRegistry.getDocumentationUrl(credentialType);
  }, [credentialType]);

  // Reset form cuando se abre/cierra
  useEffect(() => {
    if (isOpen) {
      setFormValues({});
      setTestResult(null);
    }
  }, [isOpen]);

  // ============================================================================
  // HANDLERS
  // ============================================================================

  const handleFieldChange = useCallback((fieldName: string, value: string) => {
    setFormValues(prev => ({ ...prev, [fieldName]: value }));
    setTestResult(null);
  }, []);

  const togglePasswordVisibility = useCallback((fieldName: string) => {
    setShowPassword(prev => ({ ...prev, [fieldName]: !prev[fieldName] }));
  }, []);

  const isFormComplete = useMemo(() => {
    return fields.every(f => !f.required || (formValues[f.name] && formValues[f.name].length > 0));
  }, [fields, formValues]);

  // Test Connection
  const handleTest = useCallback(async () => {
    if (!isFormComplete) {
      toast.error('Completa todos los campos requeridos');
      return;
    }

    setIsTesting(true);
    setTestResult(null);

    try {
      const response = await fetch(`${connectPath}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          credentials: formValues,
        }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setTestResult({
          success: true,
          message: data.message || 'Conexión exitosa',
          details: data.details,
        });
        toast.success('Conexión verificada');
      } else {
        setTestResult({
          success: false,
          message: data.error || data.message || 'Error de conexión',
        });
        toast.error(data.error || 'Error de conexión');
      }
    } catch (error: any) {
      setTestResult({
        success: false,
        message: error.message || 'Error de red',
      });
      toast.error('Error al probar conexión');
    } finally {
      setIsTesting(false);
    }
  }, [connectPath, userId, formValues, isFormComplete]);

  // Save & Connect
  const handleSave = useCallback(async () => {
    // Si no se ha probado, probar primero
    if (!testResult?.success) {
      await handleTest();
      // Esperar a que testResult se actualice
      return;
    }

    setIsSaving(true);

    try {
      const response = await fetch(connectPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          credentials: formValues,
        }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        toast.success(`${integrationName} conectado correctamente`);
        onSuccess?.();
        onClose();
      } else {
        toast.error(data.error || 'Error al guardar credenciales');
      }
    } catch (error: any) {
      toast.error(error.message || 'Error al guardar');
    } finally {
      setIsSaving(false);
    }
  }, [connectPath, userId, formValues, testResult, handleTest, integrationName, onSuccess, onClose]);

  // Keyboard
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }
  }, [isOpen, onClose]);

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <AnimatePresence>
      {isOpen && (
        <div className={styles.overlay}>
          {/* Backdrop */}
          <motion.div
            className={styles.backdrop}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />

          {/* Modal */}
          <motion.div
            className={`${styles.modal} ${darkMode ? styles.dark : ''}`}
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            transition={{ type: 'spring', damping: 25, stiffness: 300 }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className={styles.header}>
              <div className={styles.headerLeft}>
                <div className={styles.logoWrapper}>
                  <Image
                    src={integrationLogo}
                    alt={integrationName}
                    width={40}
                    height={40}
                    className={styles.logo}
                  />
                </div>
                <div className={styles.headerText}>
                  <h2 className={styles.title}>Conectar {integrationName}</h2>
                  <p className={styles.subtitle}>
                    Configura las credenciales de acceso
                  </p>
                </div>
              </div>
              <button className={styles.closeButton} onClick={onClose}>
                <X size={20} />
              </button>
            </div>

            {/* Body */}
            <div className={styles.body}>
              {/* Help Link */}
              {docsUrl && (
                <a
                  href={docsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.helpLink}
                >
                  <ExternalLink size={14} />
                  ¿Cómo obtener las credenciales?
                </a>
              )}

              {/* Fields */}
              {fields.length === 0 ? (
                <div className={styles.noFields}>
                  <AlertCircle size={24} />
                  <p>No se encontró definición de credenciales para "{credentialType}"</p>
                  <small>Verifica que existe en CredentialRegistry</small>
                </div>
              ) : (
                <div className={styles.form}>
                  {fields.map((field) => (
                    <div key={field.name} className={styles.field}>
                      <label className={styles.fieldLabel}>
                        {field.displayName}
                        {field.required && <span className={styles.required}>*</span>}
                      </label>

                      <div className={styles.fieldInput}>
                        {field.type === 'options' && field.options ? (
                          <select
                            value={formValues[field.name] || field.default || ''}
                            onChange={(e) => handleFieldChange(field.name, e.target.value)}
                            className={styles.select}
                          >
                            <option value="">Seleccionar...</option>
                            {field.options.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <>
                            <input
                              type={
                                field.typeOptions?.password && !showPassword[field.name]
                                  ? 'password'
                                  : 'text'
                              }
                              value={formValues[field.name] || ''}
                              onChange={(e) => handleFieldChange(field.name, e.target.value)}
                              placeholder={field.placeholder || ''}
                              className={styles.input}
                            />
                            {field.typeOptions?.password && (
                              <button
                                type="button"
                                className={styles.togglePassword}
                                onClick={() => togglePasswordVisibility(field.name)}
                              >
                                {showPassword[field.name] ? (
                                  <EyeOff size={16} />
                                ) : (
                                  <Eye size={16} />
                                )}
                              </button>
                            )}
                          </>
                        )}
                      </div>

                      {field.description && (
                        <p className={styles.fieldDescription}>{field.description}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Test Result */}
              <AnimatePresence>
                {testResult && (
                  <motion.div
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    className={`${styles.testResult} ${
                      testResult.success ? styles.success : styles.error
                    }`}
                  >
                    {testResult.success ? (
                      <Check size={18} />
                    ) : (
                      <AlertCircle size={18} />
                    )}
                    <div className={styles.testResultContent}>
                      <span>{testResult.message}</span>
                      {testResult.details?.tablesCount !== undefined && (
                        <small>{testResult.details.tablesCount} tablas encontradas</small>
                      )}
                      {testResult.details?.version && (
                        <small>Versión: {testResult.details.version}</small>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Footer */}
            <div className={styles.footer}>
              <button
                className={styles.btnTest}
                onClick={handleTest}
                disabled={isTesting || isSaving || !isFormComplete}
              >
                {isTesting ? (
                  <Loader2 size={16} className={styles.spin} />
                ) : (
                  <RefreshCw size={16} />
                )}
                Probar Conexión
              </button>

              <button
                className={styles.btnSave}
                onClick={handleSave}
                disabled={isTesting || isSaving || !isFormComplete}
              >
                {isSaving ? (
                  <Loader2 size={16} className={styles.spin} />
                ) : (
                  <Plug size={16} />
                )}
                Conectar
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export default CredentialModal;