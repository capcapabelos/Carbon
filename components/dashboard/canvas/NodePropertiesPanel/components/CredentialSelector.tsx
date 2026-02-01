// components/dashboard/canvas/NodePropertiesPanel/components/CredentialSelector.tsx
// v7.2: Fix para servicios Microsoft específicos

'use client';

import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { 
  Key, Check, X, AlertCircle, Loader2,
  Eye, EyeOff, Trash2, RefreshCw, ExternalLink,
  Bot, Webhook, KeyRound, ShieldCheck, Link2, Database,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useCredentials, type CredentialTestResult } from '@/hooks/useCredentials';
import { CredentialRegistry, type CredentialField } from '@/lib/nodes/credentials';

import styles from './CredentialSelector.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface CredentialConfig {
  name: string;
  displayName?: string;
  required?: boolean;
}

export interface CredentialSelectorProps {
  serviceType: string;
  credentialConfigs: CredentialConfig[];
  selectedCredentialType?: string;
  onCredentialTypeChange?: (type: string) => void;
  onCredentialsSaved?: () => void;
  darkMode?: boolean;
  readOnly?: boolean;
}

// ============================================================================
// HELPERS
// ============================================================================

/**
 * 🔥 Normaliza el serviceType desde el nombre del nodo
 * Mantiene nombres compuestos como "microsoftTeams" → "microsoftteams"
 */
function normalizeServiceType(rawServiceType: string): string {
  if (!rawServiceType) return '';
  
  // Si viene con prefijo de n8n (e.g., "n8n-nodes-base.microsoftTeams")
  if (rawServiceType.includes('.')) {
    const parts = rawServiceType.split('.');
    rawServiceType = parts[parts.length - 1];
  }
  
  // Normalizar: lowercase y quitar caracteres especiales excepto letras y números
  return rawServiceType.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function getCredentialIcon(credentialName: string): React.ReactNode {
  const name = credentialName.toLowerCase();
  
  if (name.includes('bot')) return <Bot size={14} />;
  if (name.includes('webhook')) return <Webhook size={14} />;
  if (name.includes('oauth')) return <ShieldCheck size={14} />;
  if (name.includes('sql') || name.includes('database')) return <Database size={14} />;
  if (name.includes('token') || name.includes('access')) return <KeyRound size={14} />;
  if (name.includes('password')) return <Key size={14} />;
  
  return <Link2 size={14} />;
}

function getShortName(credentialName: string, displayName: string): string {
  const name = displayName || credentialName;
  
  // Nombres específicos para Microsoft
  if (name.toLowerCase().includes('teams')) return 'Teams OAuth2';
  if (name.toLowerCase().includes('todo')) return 'To Do OAuth2';
  if (name.toLowerCase().includes('sharepoint')) return 'SharePoint OAuth2';
  if (name.toLowerCase().includes('sql')) return 'SQL Server';
  
  // Genéricos
  if (name.toLowerCase().includes('bot')) return 'Bot Token';
  if (name.toLowerCase().includes('webhook')) return 'Webhook';
  if (name.toLowerCase().includes('oauth2')) return 'OAuth2';
  if (name.toLowerCase().includes('password')) return 'Password';
  if (name.toLowerCase().includes('access token')) return 'Access Token';
  if (name.toLowerCase().includes('api key')) return 'API Key';
  
  return name
    .replace(/Api$|Credentials$|OAuth2$/, '')
    .replace(/([A-Z])/g, ' $1')
    .trim()
    .split(' ')
    .slice(-2)
    .join(' ');
}

// ============================================================================
// COMPONENT
// ============================================================================

export function CredentialSelector({
  serviceType: rawServiceType,
  credentialConfigs,
  selectedCredentialType,
  onCredentialTypeChange,
  onCredentialsSaved,
  darkMode = false,
  readOnly = false,
}: CredentialSelectorProps) {
  const serviceType = normalizeServiceType(rawServiceType);
  
  // State
  const [showPassword, setShowPassword] = useState<Record<string, boolean>>({});
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [testResult, setTestResult] = useState<CredentialTestResult | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Hook de credenciales
  const {
    isLoading,
    hasCredentialsFor,
    saveCredentials,
    testCredentials,
    deleteCredentials,
    credentials: savedCredentials,
  } = useCredentials({ serviceType });

  // ============================================================================
  // OBTENER CREDENCIALES DEL REGISTRY
  // ============================================================================
  
  const availableCredentials = useMemo(() => {
    const creds = CredentialRegistry.getByService(serviceType);
    console.log(`[CredentialSelector] Service: ${serviceType}, Found credentials:`, creds.map(c => c.name));
    return creds;
  }, [serviceType]);

  // 🔥 Filtrar duplicados para evitar keys duplicadas en React
  const credentialOptions = useMemo(() => {
    const seen = new Set<string>();
    
    return availableCredentials
      .filter(cred => {
        if (seen.has(cred.name)) return false;
        seen.add(cred.name);
        return true;
      })
      .map(cred => ({
        name: cred.name,
        displayName: cred.displayName,
        shortName: getShortName(cred.name, cred.displayName),
        icon: getCredentialIcon(cred.name),
        authValue: cred.authValue,
        hasCredentials: savedCredentials.some(
          sc => sc.service_type === serviceType && 
                sc.credential_type === CredentialRegistry.getAuthType(cred.name)
        ),
      }));
  }, [availableCredentials, savedCredentials, serviceType]);

  const hasMultipleOptions = credentialOptions.length > 1;

  // ============================================================================
  // DETERMINAR CREDENCIAL ACTIVA
  // ============================================================================
  
  const activeCredentialName = useMemo(() => {
    // 1. Resolver desde el valor de authentication del nodo
    const resolved = CredentialRegistry.resolveCredentialName(serviceType, selectedCredentialType);
    if (resolved) return resolved;
    
    // 2. Match directo con nombre de credencial
    if (selectedCredentialType && CredentialRegistry.has(selectedCredentialType)) {
      return selectedCredentialType;
    }
    
    // 3. Primera disponible
    return availableCredentials[0]?.name || '';
  }, [serviceType, selectedCredentialType, availableCredentials]);

  // Campos dinámicos
  const fields = useMemo((): CredentialField[] => {
    if (!activeCredentialName) return [];
    return CredentialRegistry.getFieldsForCredential(activeCredentialName);
  }, [activeCredentialName]);

  // Tipo para la DB
  const activeCredentialType = CredentialRegistry.getAuthType(activeCredentialName);
  
  // URL de ayuda
  const helpUrl = CredentialRegistry.getDocumentationUrl(activeCredentialName);

  // ¿Tiene credenciales guardadas?
  const hasCredentials = hasCredentialsFor(serviceType, activeCredentialType);

  // Reset form cuando cambia el tipo
  useEffect(() => {
    setFormValues({});
    setTestResult(null);
  }, [activeCredentialName]);

  // ============================================================================
  // HANDLERS
  // ============================================================================

  const handleTabChange = useCallback((credentialName: string) => {
    if (readOnly) return;
    // Encontrar el authValue de esta credencial para notificar al nodo
    const cred = availableCredentials.find(c => c.name === credentialName);
    onCredentialTypeChange?.(cred?.authValue || credentialName);
  }, [onCredentialTypeChange, readOnly, availableCredentials]);

  const handleFieldChange = useCallback((fieldName: string, value: string) => {
    setFormValues(prev => ({ ...prev, [fieldName]: value }));
    setTestResult(null);
  }, []);

  const handleTest = useCallback(async () => {
    if (fields.length === 0) return;

    const missingFields = fields.filter(f => f.required && !formValues[f.name]);
    if (missingFields.length > 0) {
      setTestResult({
        success: false,
        error: `Missing required field: ${missingFields[0].displayName}`,
      });
      return;
    }

    setIsTesting(true);
    setTestResult(null);

    try {
      const result = await testCredentials(serviceType, activeCredentialType, formValues);
      setTestResult(result);
    } finally {
      setIsTesting(false);
    }
  }, [serviceType, activeCredentialType, formValues, testCredentials, fields]);

  const handleSave = useCallback(async () => {
    if (!testResult?.success) {
      setIsTesting(true);
      try {
        const testRes = await testCredentials(serviceType, activeCredentialType, formValues);
        setTestResult(testRes);
        if (!testRes.success) return;
      } finally {
        setIsTesting(false);
      }
    }

    setIsSaving(true);
    
    try {
      const success = await saveCredentials(serviceType, activeCredentialType, formValues);
      if (success) {
        setFormValues({});
        setTestResult(null);
        onCredentialsSaved?.();
      }
    } finally {
      setIsSaving(false);
    }
  }, [serviceType, activeCredentialType, formValues, saveCredentials, testResult, testCredentials, onCredentialsSaved]);

  const handleDelete = useCallback(async () => {
    if (!confirm('Are you sure you want to delete these credentials?')) return;

    const success = await deleteCredentials(serviceType, activeCredentialType);
    if (success) {
      setTestResult(null);
      setFormValues({});
    }
  }, [serviceType, activeCredentialType, deleteCredentials]);

  const togglePasswordVisibility = useCallback((fieldName: string) => {
    setShowPassword(prev => ({ ...prev, [fieldName]: !prev[fieldName] }));
  }, []);

  const isFormComplete = useMemo(() => {
    return fields.every(f => !f.required || (formValues[f.name] && formValues[f.name].length > 0));
  }, [fields, formValues]);

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div className={`${styles.credentialSelector} ${darkMode ? styles.dark : ''}`}>
      {/* Header */}
      <div className={styles.header}>
        <div className={styles.headerTitle}>
          <Key size={16} />
          <span>Credentials</span>
        </div>
        
        {helpUrl && (
          <a 
            href={helpUrl} 
            target="_blank" 
            rel="noopener noreferrer"
            className={styles.headerHelpLink}
            title="How to get credentials"
          >
            <ExternalLink size={12} />
            <span>Get credentials</span>
          </a>
        )}
      </div>

      {/* 🔥 Tabs para múltiples tipos de credenciales - solo si hay más de 1 */}
      {hasMultipleOptions && (
        <div className={styles.tabs}>
          {credentialOptions.map(option => (
            <button
              key={option.name}
              className={`${styles.tab} ${activeCredentialName === option.name ? styles.tabActive : ''}`}
              onClick={() => handleTabChange(option.name)}
              disabled={readOnly}
              title={option.displayName}
            >
              {option.icon}
              <span>{option.shortName}</span>
              {option.hasCredentials && (
                <span className={styles.tabBadge} title="Configured">
                  <Check size={10} />
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {/* Status Badge */}
      <div className={styles.status}>
        {isLoading ? (
          <span className={styles.statusLoading}>
            <Loader2 size={14} className={styles.spin} />
            Checking...
          </span>
        ) : hasCredentials ? (
          <span className={styles.statusConnected}>
            <Check size={14} />
            Connected
          </span>
        ) : (
          <span className={styles.statusDisconnected}>
            <AlertCircle size={14} />
            Not configured
          </span>
        )}
      </div>

      {/* Form Fields con animación */}
      <AnimatePresence mode="wait">
        <motion.div 
          key={activeCredentialName}
          className={styles.form}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.15 }}
        >
          {fields.length === 0 ? (
            <p className={styles.noFields}>
              No credential definition found for "{activeCredentialName || serviceType}".
              <br />
              <small>Add a class implementing ICredentialType in lib/nodes/credentials/</small>
            </p>
          ) : (
            <>
              {fields.map((field, index) => (
                <motion.div 
                  key={field.name} 
                  className={styles.field}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: index * 0.03 }}
                >
                  <div className={styles.fieldHeader}>
                    <label className={styles.fieldLabel}>
                      {field.displayName}
                      {field.required && <span className={styles.required}>*</span>}
                    </label>
                  </div>
                  
                  <div className={styles.fieldInput}>
                    <input
                      type={showPassword[field.name] ? 'text' : field.type === 'password' ? 'password' : 'text'}
                      value={formValues[field.name] || ''}
                      onChange={(e) => handleFieldChange(field.name, e.target.value)}
                      placeholder={hasCredentials ? '••••••••••••••••' : field.placeholder}
                      disabled={readOnly}
                      className={styles.input}
                    />
                    
                    {field.type === 'password' && (
                      <button
                        type="button"
                        className={styles.togglePassword}
                        onClick={() => togglePasswordVisibility(field.name)}
                        tabIndex={-1}
                      >
                        {showPassword[field.name] ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    )}
                  </div>
                  
                  {field.description && (
                    <p className={styles.fieldDescription}>{field.description}</p>
                  )}
                </motion.div>
              ))}

              {/* Test Result */}
              <AnimatePresence>
                {testResult && (
                  <motion.div
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    className={`${styles.testResult} ${testResult.success ? styles.success : styles.error}`}
                  >
                    {testResult.success ? (
                      <>
                        <Check size={14} />
                        <div className={styles.testResultContent}>
                          <span>Connection successful!</span>
                          {testResult.data?.bot?.username && (
                            <span className={styles.testResultDetail}>
                              Bot: {testResult.data.bot.username}
                            </span>
                          )}
                          {testResult.data?.guildsCount !== undefined && (
                            <span className={styles.testResultDetail}>
                              {testResult.data.guildsCount} server(s)
                            </span>
                          )}
                          {testResult.data?.webhook?.name && (
                            <span className={styles.testResultDetail}>
                              Webhook: {testResult.data.webhook.name}
                            </span>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <X size={14} />
                        <span>{testResult.error || 'Connection failed'}</span>
                      </>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Actions */}
              <div className={styles.actions}>
                <button
                  className={styles.btnTest}
                  onClick={handleTest}
                  disabled={isTesting || isSaving || readOnly || !isFormComplete}
                >
                  {isTesting ? <Loader2 size={14} className={styles.spin} /> : <RefreshCw size={14} />}
                  Test
                </button>
                
                <button
                  className={styles.btnSave}
                  onClick={handleSave}
                  disabled={isTesting || isSaving || readOnly || !isFormComplete}
                >
                  {isSaving ? <Loader2 size={14} className={styles.spin} /> : <Check size={14} />}
                  Save
                </button>
                
                {hasCredentials && (
                  <button
                    className={styles.btnDelete}
                    onClick={handleDelete}
                    disabled={isTesting || isSaving || readOnly}
                    title="Delete credentials"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

export default CredentialSelector;