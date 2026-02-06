// components/dashboard/canvas/NodePropertiesPanel/components/CredentialSelector.tsx
// v9.0: +Box, +Cloudflare, +HubSpot, +Salesforce, +QuickBooks, +Figma

'use client';

import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { 
  Key, Check, X, AlertCircle, Loader2,
  Eye, EyeOff, Trash2, RefreshCw, ExternalLink,
  Bot, Webhook, KeyRound, ShieldCheck, Link2, Database,
  ChevronDown, ChevronRight, Cloud, PenTool,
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

function normalizeServiceType(rawServiceType: string): string {
  if (!rawServiceType) return '';
  
  if (rawServiceType.includes('.')) {
    const parts = rawServiceType.split('.');
    rawServiceType = parts[parts.length - 1];
  }
  
  return rawServiceType.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function getCredentialIcon(credentialName: string): React.ReactNode {
  const name = credentialName.toLowerCase();
  
  if (name.includes('bot')) return <Bot size={14} />;
  if (name.includes('webhook')) return <Webhook size={14} />;
  if (name.includes('oauth')) return <ShieldCheck size={14} />;
  if (name.includes('sql') || name.includes('database') || name.includes('mysql')) return <Database size={14} />;
  if (name.includes('jwt')) return <Key size={14} />;
  if (name.includes('developer')) return <PenTool size={14} />;
  if (name.includes('cloudflare')) return <Cloud size={14} />;
  if (name.includes('token') || name.includes('access')) return <KeyRound size={14} />;
  if (name.includes('password')) return <Key size={14} />;
  if (name.includes('aws')) return <Key size={14} />;
  
  return <Link2 size={14} />;
}

function getShortName(credentialName: string, displayName: string): string {
  const name = displayName || credentialName;
  const nameLower = name.toLowerCase();
  const credNameLower = credentialName.toLowerCase();
  
  // ── Específicos por servicio ──────────────────────────────────────────
  
  // Microsoft
  if (nameLower.includes('teams')) return 'Teams OAuth2';
  if (nameLower.includes('todo')) return 'To Do OAuth2';
  if (nameLower.includes('sharepoint')) return 'SharePoint OAuth2';
  if (nameLower.includes('assume role')) return 'Assume Role';
  if (nameLower === 'aws') return 'IAM';
  if (nameLower === 'mysql') return 'MySQL';
  
  // 🆕 HubSpot
  if (credNameLower.includes('hubspotapptoken')) return 'App Token';
  if (credNameLower.includes('hubspotdeveloper') || credNameLower === 'hubspotapi') return 'API Key (Legacy)';
  if (credNameLower.includes('hubspot') && credNameLower.includes('oauth')) return 'OAuth2';
  
  // 🆕 Salesforce
  if (credNameLower.includes('salesforcejwt')) return 'JWT';
  if (credNameLower.includes('salesforce') && credNameLower.includes('oauth')) return 'OAuth2';
  
  // 🆕 QuickBooks
  if (credNameLower.includes('quickbooks')) return 'OAuth2';
  
  // 🆕 Box
  if (credNameLower.includes('box') && credNameLower.includes('oauth')) return 'OAuth2';
  if (credNameLower.includes('developertoken')) return 'Developer Token';
  
  // 🆕 Cloudflare
  if (credNameLower.includes('cloudflareapikey')) return 'API Key + Email';
  if (credNameLower.includes('cloudflare') && !credNameLower.includes('key')) return 'API Token';
  
  // 🆕 Figma
  if (credNameLower.includes('figma') && credNameLower.includes('oauth')) return 'OAuth2';
  if (credNameLower.includes('figmaapi') || credNameLower === 'figmaapi') return 'Access Token';
  
  // ── Genéricos ─────────────────────────────────────────────────────────
  
  if (nameLower.includes('bot')) return 'Bot Token';
  if (nameLower.includes('webhook')) return 'Webhook';
  if (nameLower.includes('oauth2')) return 'OAuth2';
  if (nameLower.includes('password')) return 'Password';
  if (nameLower.includes('app token')) return 'App Token';
  if (nameLower.includes('access token')) return 'Access Token';
  if (nameLower.includes('api key')) return 'API Key';
  
  return name
    .replace(/Api$|Credentials$|OAuth2$/, '')
    .replace(/([A-Z])/g, ' $1')
    .trim()
    .split(' ')
    .slice(-2)
    .join(' ');
}

/**
 * Evalúa si un campo debe mostrarse basándose en displayOptions y valores actuales
 */
function shouldShowField(
  field: CredentialField, 
  formValues: Record<string, any>
): boolean {
  if (!field.displayOptions?.show) return true;
  
  for (const [fieldName, allowedValues] of Object.entries(field.displayOptions.show)) {
    const currentValue = formValues[fieldName];
    
    if (!allowedValues.includes(currentValue)) {
      return false;
    }
  }
  
  return true;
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
  const [formValues, setFormValues] = useState<Record<string, any>>({});
  const [testResult, setTestResult] = useState<CredentialTestResult | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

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
    const resolved = CredentialRegistry.resolveCredentialName(serviceType, selectedCredentialType);
    if (resolved) return resolved;
    
    if (selectedCredentialType && CredentialRegistry.has(selectedCredentialType)) {
      return selectedCredentialType;
    }
    
    return availableCredentials[0]?.name || '';
  }, [serviceType, selectedCredentialType, availableCredentials]);

  // Todos los campos incluyendo condicionales
  const allFields = useMemo((): CredentialField[] => {
    if (!activeCredentialName) return [];
    return CredentialRegistry.getFieldsForCredential(activeCredentialName);
  }, [activeCredentialName]);

  // Campos visibles basándose en formValues
  const visibleFields = useMemo(() => {
    return allFields.filter(field => shouldShowField(field, formValues));
  }, [allFields, formValues]);

  const activeCredentialType = CredentialRegistry.getAuthType(activeCredentialName);
  const helpUrl = CredentialRegistry.getDocumentationUrl(activeCredentialName);
  const hasCredentials = hasCredentialsFor(serviceType, activeCredentialType);

  // Inicializar formValues con defaults cuando cambia el tipo de credencial
  useEffect(() => {
    const defaults: Record<string, any> = {};
    for (const field of allFields) {
      if (field.default !== undefined) {
        defaults[field.name] = field.default;
      }
    }
    setFormValues(defaults);
    setTestResult(null);
  }, [activeCredentialName, allFields]);

  // ============================================================================
  // HANDLERS
  // ============================================================================

  const handleTabChange = useCallback((credentialName: string) => {
    if (readOnly) return;
    const cred = availableCredentials.find(c => c.name === credentialName);
    onCredentialTypeChange?.(cred?.authValue || credentialName);
  }, [onCredentialTypeChange, readOnly, availableCredentials]);

  const handleFieldChange = useCallback((fieldName: string, value: any) => {
    setFormValues(prev => ({ ...prev, [fieldName]: value }));
    setTestResult(null);
  }, []);

  const handleTest = useCallback(async () => {
    if (visibleFields.length === 0) return;

    const missingFields = visibleFields.filter(f => f.required && !formValues[f.name]);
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
  }, [serviceType, activeCredentialType, formValues, testCredentials, visibleFields]);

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
        // Reset solo campos sensibles, mantener toggles
        const newValues: Record<string, any> = {};
        for (const field of allFields) {
          if (field.type === 'boolean') {
            newValues[field.name] = formValues[field.name];
          } else if (field.default !== undefined) {
            newValues[field.name] = field.default;
          }
        }
        setFormValues(newValues);
        setTestResult(null);
        onCredentialsSaved?.();
      }
    } finally {
      setIsSaving(false);
    }
  }, [serviceType, activeCredentialType, formValues, saveCredentials, testResult, testCredentials, onCredentialsSaved, allFields]);

  const handleDelete = useCallback(async () => {
    if (!confirm('Are you sure you want to delete these credentials?')) return;

    const success = await deleteCredentials(serviceType, activeCredentialType);
    if (success) {
      setTestResult(null);
      const defaults: Record<string, any> = {};
      for (const field of allFields) {
        if (field.default !== undefined) {
          defaults[field.name] = field.default;
        }
      }
      setFormValues(defaults);
    }
  }, [serviceType, activeCredentialType, deleteCredentials, allFields]);

  const togglePasswordVisibility = useCallback((fieldName: string) => {
    setShowPassword(prev => ({ ...prev, [fieldName]: !prev[fieldName] }));
  }, []);

  const isFormComplete = useMemo(() => {
    return visibleFields.every(f => !f.required || (formValues[f.name] && String(formValues[f.name]).length > 0));
  }, [visibleFields, formValues]);

  // ============================================================================
  // RENDER FIELD
  // ============================================================================

  const renderField = (field: CredentialField, index: number) => {
    // Boolean fields como toggles
    if (field.type === 'boolean') {
      const isExpanded = formValues[field.name] === true;
      
      return (
        <motion.div 
          key={field.name} 
          className={`${styles.field} ${styles.fieldToggle}`}
          initial={{ opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: index * 0.03 }}
        >
          <label className={styles.toggleLabel}>
            <input
              type="checkbox"
              checked={isExpanded}
              onChange={(e) => handleFieldChange(field.name, e.target.checked)}
              disabled={readOnly}
              className={styles.toggleCheckbox}
            />
            <span className={styles.toggleSwitch}>
              {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </span>
            <span className={styles.toggleText}>{field.displayName}</span>
          </label>
          {field.description && (
            <p className={styles.fieldDescription}>{field.description}</p>
          )}
        </motion.div>
      );
    }

    // Options/Select fields
    if (field.type === 'options' && field.options) {
      return (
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
            <select
              value={formValues[field.name] || field.default || ''}
              onChange={(e) => handleFieldChange(field.name, e.target.value)}
              disabled={readOnly}
              className={styles.select}
            >
              {field.options.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.name}
                </option>
              ))}
            </select>
          </div>
          
          {field.description && (
            <p className={styles.fieldDescription}>{field.description}</p>
          )}
        </motion.div>
      );
    }

    // String/Password/Number fields
    return (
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
            type={
              showPassword[field.name] 
                ? 'text' 
                : field.type === 'password' 
                  ? 'password' 
                  : field.type === 'number'
                    ? 'number'
                    : 'text'
            }
            value={formValues[field.name] || ''}
            onChange={(e) => handleFieldChange(
              field.name, 
              field.type === 'number' ? Number(e.target.value) : e.target.value
            )}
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
    );
  };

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

      {/* Tabs para múltiples tipos de credenciales */}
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
          {allFields.length === 0 ? (
            <p className={styles.noFields}>
              No credential definition found for "{activeCredentialName || serviceType}".
              <br />
              <small>Add a class implementing ICredentialType in lib/nodes/credentials/</small>
            </p>
          ) : (
            <>
              {/* Renderizar solo campos visibles */}
              <AnimatePresence>
                {visibleFields.map((field, index) => renderField(field, index))}
              </AnimatePresence>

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
                          {testResult.data?.user?.handle && (
                            <span className={styles.testResultDetail}>
                              User: {testResult.data.user.handle}
                            </span>
                          )}
                          {testResult.data?.account?.portalId && (
                            <span className={styles.testResultDetail}>
                              Portal: {testResult.data.account.portalId}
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