// components/dashboard/canvas/NodePropertiesPanel/components/CredentialSelector.tsx
// v12.0: Full n8n pattern — dropdown + modal (portal)
//   - Dropdown: select saved credentials or "Create new credential"
//   - Modal: configure, test, save, delete credentials
//   - Delete with custom confirmation dialog
//   - Credentials never shown inline with node properties

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Key, Check, X, AlertCircle, Loader2,
  Eye, EyeOff, Trash2, RefreshCw, ExternalLink,
  ChevronDown, Plus, Pencil,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useCredentials, type CredentialTestResult } from '@/hooks/useCredentials';
import { CredentialRegistry, type CredentialField } from '@/lib/nodes/credentials';
import { useDarkMode } from '@/context/DarkModeContext';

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

function normalizeServiceType(raw: string): string {
  if (!raw) return '';
  if (raw.includes('.')) raw = raw.split('.').pop()!;
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function shouldShowField(field: CredentialField, vals: Record<string, any>): boolean {
  if (!field.displayOptions?.show) return true;
  for (const [k, allowed] of Object.entries(field.displayOptions.show)) {
    if (!allowed.includes(vals[k])) return false;
  }
  return true;
}

const SERVICE_NAMES: Record<string, string> = {
  supabase: 'Supabase', discord: 'Discord', slack: 'Slack', github: 'GitHub',
  notion: 'Notion', stripe: 'Stripe', openai: 'OpenAI', gmail: 'Gmail',
  postgres: 'PostgreSQL', mysql: 'MySQL', redis: 'Redis', aws: 'AWS',
  airtable: 'Airtable', telegram: 'Telegram', shopify: 'Shopify',
  googlesheets: 'Google Sheets', jira: 'Jira', trello: 'Trello',
};

function serviceName(s: string): string {
  return SERVICE_NAMES[s] || s.charAt(0).toUpperCase() + s.slice(1);
}

// ============================================================================
// CONFIRM DIALOG (custom, replaces window.confirm)
// ============================================================================

function ConfirmDialog({
  isOpen, title, message, confirmLabel, onConfirm, onCancel, darkMode,
}: {
  isOpen: boolean; title: string; message: string; confirmLabel: string;
  onConfirm: () => void; onCancel: () => void; darkMode: boolean;
}) {
  if (!isOpen) return null;
  return createPortal(
    <div className={styles.confirmOverlay} onClick={onCancel}>
      <motion.div
        className={`${styles.confirmDialog} ${darkMode ? styles.dark : ''}`}
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        onClick={(e) => e.stopPropagation()}
      >
        <h4 className={styles.confirmTitle}>{title}</h4>
        <p className={styles.confirmMessage}>{message}</p>
        <div className={styles.confirmActions}>
          <button className={styles.confirmCancel} onClick={onCancel}>Cancel</button>
          <button className={styles.confirmDelete} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </motion.div>
    </div>,
    document.body
  );
}

// ============================================================================
// CREDENTIAL MODAL
// ============================================================================

interface CredentialModalProps {
  isOpen: boolean;
  onClose: () => void;
  serviceType: string;
  credentialName: string;
  credentialType: string;
  darkMode: boolean;
  onSaved: () => void;
  onDeleted: () => void;
  isExisting: boolean;
}

function CredentialModal({
  isOpen, onClose, serviceType, credentialName, credentialType,
  darkMode, onSaved, onDeleted, isExisting,
}: CredentialModalProps) {
  const [formValues, setFormValues] = useState<Record<string, any>>({});
  const [showPassword, setShowPassword] = useState<Record<string, boolean>>({});
  const [testResult, setTestResult] = useState<CredentialTestResult | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [mounted, setMounted] = useState(false);

  const { saveCredentials, testCredentials, deleteCredentials, fetchCredentialData } = useCredentials({ serviceType });

  const allFields = useMemo((): CredentialField[] => {
    if (!credentialName) return [];
    return CredentialRegistry.getFieldsForCredential(credentialName);
  }, [credentialName]);

  const visibleFields = useMemo(() => {
    return allFields.filter(f => shouldShowField(f, formValues));
  }, [allFields, formValues]);

  const displayName = useMemo(() => {
    return CredentialRegistry.getByName(credentialName)?.displayName || serviceName(serviceType);
  }, [credentialName, serviceType]);

  const helpUrl = CredentialRegistry.getDocumentationUrl(credentialName);

  // Load saved credential data when opening in edit mode
  useEffect(() => {
    if (!isOpen) return;

    const defaults: Record<string, any> = {};
    for (const f of allFields) {
      if (f.default !== undefined) defaults[f.name] = f.default;
    }
    setTestResult(null);
    setShowPassword({});

    if (isExisting) {
      // Hydrate form with saved values from DB
      fetchCredentialData(serviceType).then((saved) => {
        if (saved && typeof saved === 'object') {
          setFormValues({ ...defaults, ...saved });
        } else {
          setFormValues(defaults);
        }
      });
    } else {
      setFormValues(defaults);
    }
  }, [isOpen, credentialName]);

  useEffect(() => { setMounted(true); return () => setMounted(false); }, []);

  useEffect(() => {
    if (!isOpen) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [isOpen, onClose]);

  const handleFieldChange = useCallback((name: string, value: any) => {
    setFormValues(prev => ({ ...prev, [name]: value }));
    setTestResult(null);
  }, []);

  const handleTest = useCallback(async () => {
    const missing = visibleFields.filter(f => f.required && !formValues[f.name]);
    if (missing.length > 0) {
      setTestResult({ success: false, error: `Missing: ${missing[0].displayName}` });
      return;
    }
    setIsTesting(true);
    setTestResult(null);
    try {
      setTestResult(await testCredentials(serviceType, credentialType, formValues));
    } finally {
      setIsTesting(false);
    }
  }, [serviceType, credentialType, formValues, testCredentials, visibleFields]);

  const handleSave = useCallback(async () => {
    if (!testResult?.success) {
      setIsTesting(true);
      try {
        const r = await testCredentials(serviceType, credentialType, formValues);
        setTestResult(r);
        if (!r.success) { setIsTesting(false); return; }
      } finally { setIsTesting(false); }
    }
    setIsSaving(true);
    try {
      if (await saveCredentials(serviceType, credentialType, formValues)) {
        onSaved();
        onClose();
      }
    } finally { setIsSaving(false); }
  }, [serviceType, credentialType, formValues, saveCredentials, testResult, testCredentials, onSaved, onClose]);

  const handleDelete = useCallback(async () => {
    setShowDeleteConfirm(false);
    // Delete ALL credentials for this service (catches mismatched credential_type from old bugs)
    const ok = await deleteCredentials(serviceType);
    if (ok) {
      onDeleted();
      onClose();
    }
  }, [serviceType, deleteCredentials, onDeleted, onClose]);

  const isFormComplete = useMemo(() => {
    return visibleFields.every(f => !f.required || (formValues[f.name] && String(formValues[f.name]).length > 0));
  }, [visibleFields, formValues]);

  if (!mounted || !isOpen) return null;

  return createPortal(
    <>
      <div className={styles.modalOverlay} onClick={onClose}>
        <motion.div
          className={`${styles.modal} ${darkMode ? styles.dark : ''}`}
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          transition={{ type: 'spring', damping: 25, stiffness: 300 }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className={styles.modalHeader}>
            <div className={styles.modalHeaderLeft}>
              <Key size={18} />
              <div>
                <h3 className={styles.modalTitle}>{serviceName(serviceType)} account</h3>
                <span className={styles.modalSubtitle}>{displayName}</span>
              </div>
            </div>
            <button className={styles.modalClose} onClick={onClose}><X size={18} /></button>
          </div>

          {/* Body */}
          <div className={styles.modalBody}>
            <div className={styles.modalSidebar}>
              <button className={`${styles.sidebarItem} ${styles.sidebarItemActive}`}>Connection</button>
            </div>

            <div className={styles.modalContent}>
              <h4 className={styles.modalSectionTitle}>Setup credential</h4>

              {helpUrl && (
                <a href={helpUrl} target="_blank" rel="noopener noreferrer" className={styles.modalHelpLink}>
                  <ExternalLink size={12} /> <span>Setup instructions</span>
                </a>
              )}

              <form autoComplete="off" onSubmit={(e) => e.preventDefault()}>
                <input type="text" style={{ display: 'none' }} autoComplete="username" />
                <input type="password" style={{ display: 'none' }} autoComplete="new-password" />

                <div className={styles.modalFields}>
                  {visibleFields.map((field) => {
                    if (field.type === 'boolean') {
                      const on = formValues[field.name] === true;
                      return (
                        <div key={field.name} className={`${styles.modalField} ${styles.modalFieldToggle}`}>
                          <label className={styles.toggleLabel}>
                            <input type="checkbox" checked={on} onChange={(e) => handleFieldChange(field.name, e.target.checked)} className={styles.toggleCheckbox} />
                            <span className={`${styles.toggleSwitch} ${on ? styles.toggleOn : ''}`} />
                            <span className={styles.toggleText}>{field.displayName}</span>
                          </label>
                          {field.description && <p className={styles.fieldHint}>{field.description}</p>}
                        </div>
                      );
                    }

                    if (field.type === 'options' && field.options) {
                      return (
                        <div key={field.name} className={styles.modalField}>
                          <label className={styles.modalFieldLabel}>{field.displayName}{field.required && <span className={styles.required}>*</span>}</label>
                          <select value={formValues[field.name] || field.default || ''} onChange={(e) => handleFieldChange(field.name, e.target.value)} className={styles.modalSelect} autoComplete="off">
                            {field.options.map(o => <option key={o.value} value={o.value}>{o.name}</option>)}
                          </select>
                          {field.description && <p className={styles.fieldHint}>{field.description}</p>}
                        </div>
                      );
                    }

                    const isPw = field.type === 'password';
                    return (
                      <div key={field.name} className={styles.modalField}>
                        <label className={styles.modalFieldLabel}>{field.displayName}{field.required && <span className={styles.required}>*</span>}</label>
                        <div className={styles.modalInputWrapper}>
                          <input
                            type={showPassword[field.name] ? 'text' : isPw ? 'password' : field.type === 'number' ? 'number' : 'text'}
                            name={`cred_${serviceType}_${field.name}_x`}
                            value={formValues[field.name] || ''}
                            onChange={(e) => handleFieldChange(field.name, field.type === 'number' ? Number(e.target.value) : e.target.value)}
                            placeholder={field.placeholder || `Enter ${field.displayName.toLowerCase()}...`}
                            className={styles.modalInput}
                            autoComplete={isPw ? 'new-password' : 'one-time-code'}
                            data-lpignore="true" data-1p-ignore="true" data-form-type="other"
                          />
                          {isPw && (
                            <button type="button" className={styles.modalTogglePassword} onClick={() => setShowPassword(p => ({ ...p, [field.name]: !p[field.name] }))} tabIndex={-1}>
                              {showPassword[field.name] ? <EyeOff size={14} /> : <Eye size={14} />}
                            </button>
                          )}
                        </div>
                        {field.description && <p className={styles.fieldHint}>{field.description}</p>}
                      </div>
                    );
                  })}
                </div>

                {/* Test Result */}
                <AnimatePresence>
                  {testResult && (
                    <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
                      className={`${styles.testResult} ${testResult.success ? styles.testSuccess : styles.testError}`}>
                      {testResult.success ? <Check size={14} /> : <X size={14} />}
                      <span>{testResult.success ? 'Connection tested successfully!' : (testResult.error || 'Connection failed')}</span>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Actions */}
                <div className={styles.modalActions}>
                  <button type="button" className={styles.btnTest} onClick={handleTest} disabled={isTesting || isSaving || !isFormComplete}>
                    {isTesting ? <Loader2 size={14} className={styles.spin} /> : <RefreshCw size={14} />} Test
                  </button>
                  <button type="button" className={styles.btnSave} onClick={handleSave} disabled={isTesting || isSaving || !isFormComplete}>
                    {isSaving ? <Loader2 size={14} className={styles.spin} /> : <Check size={14} />} Save
                  </button>
                  {isExisting && (
                    <button type="button" className={styles.btnDeleteModal} onClick={() => setShowDeleteConfirm(true)} disabled={isTesting || isSaving} title="Delete credential">
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </form>
            </div>
          </div>
        </motion.div>
      </div>

      <ConfirmDialog
        isOpen={showDeleteConfirm}
        title="Delete Credential?"
        message={`Are you sure you want to delete "${serviceName(serviceType)} account"?\nThis may break any workflows that use it.`}
        confirmLabel="Yes, delete"
        onConfirm={handleDelete}
        onCancel={() => setShowDeleteConfirm(false)}
        darkMode={darkMode}
      />
    </>,
    document.body
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export function CredentialSelector({
  serviceType: rawServiceType,
  credentialConfigs,
  selectedCredentialType,
  onCredentialTypeChange,
  onCredentialsSaved,
  darkMode: darkModeProp,
  readOnly = false,
}: CredentialSelectorProps) {
  // Si el caller no pasa darkMode (e.g. desde el ContractDefinitionPanel
  // del MappingCanvas), caemos al context. El modal pop-up se monta en
  // un portal y necesita el theme correcto para no aparecer en blanco
  // sobre un canvas oscuro.
  const { darkMode: darkModeCtx } = useDarkMode();
  const darkMode = darkModeProp ?? darkModeCtx;

  const serviceType = normalizeServiceType(rawServiceType);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const {
    isLoading,
    hasCredentialsFor,
    credentials: savedCredentials,
    fetchCredentials,
  } = useCredentials({ serviceType });

  const availableCredentials = useMemo(() => CredentialRegistry.getByService(serviceType), [serviceType]);

  const activeCredentialName = useMemo(() => {
    const resolved = CredentialRegistry.resolveCredentialName(serviceType, selectedCredentialType);
    if (resolved) return resolved;
    if (selectedCredentialType && CredentialRegistry.has(selectedCredentialType)) return selectedCredentialType;
    return availableCredentials[0]?.name || '';
  }, [serviceType, selectedCredentialType, availableCredentials]);

  const activeCredentialType = CredentialRegistry.getAuthType(activeCredentialName);

  // Check credentials: match by serviceType broadly, not just exact credentialType
  const savedForService = useMemo(() => {
    return savedCredentials.filter(sc => sc.service_type === serviceType && sc.hasCredentials);
  }, [savedCredentials, serviceType]);

  const hasCredentials = savedForService.length > 0;

  // Close dropdown on outside click
  useEffect(() => {
    if (!isDropdownOpen) return;
    const h = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as HTMLElement)) setIsDropdownOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [isDropdownOpen]);

  const handleSelectCredential = useCallback((credType: string) => {
    onCredentialTypeChange?.(credType);
    setIsDropdownOpen(false);
  }, [onCredentialTypeChange]);

  const handleCredentialSaved = useCallback(() => {
    fetchCredentials(); // refresh immediately
    onCredentialsSaved?.();
  }, [onCredentialsSaved, fetchCredentials]);

  const handleCredentialDeleted = useCallback(() => {
    fetchCredentials(); // refresh immediately
  }, [fetchCredentials]);

  return (
    <>
      <div className={`${styles.credentialSelector} ${darkMode ? styles.dark : ''}`}>
        <div className={styles.header}>
          <span className={styles.headerLabel}>Credential to connect with</span>
          {hasCredentials && (
            <button className={styles.editIcon} onClick={() => setIsModalOpen(true)} title="Edit credential">
              <Pencil size={12} />
            </button>
          )}
        </div>

        <div className={styles.dropdownWrapper} ref={dropdownRef}>
          <button
            type="button"
            className={`${styles.dropdownButton} ${hasCredentials ? styles.connected : ''}`}
            onClick={() => !readOnly && setIsDropdownOpen(!isDropdownOpen)}
            disabled={readOnly || isLoading}
          >
            <span className={styles.dropdownLabel}>
              {isLoading ? (
                <><Loader2 size={14} className={styles.spin} /> Loading...</>
              ) : hasCredentials ? (
                `${serviceName(serviceType)} account`
              ) : (
                'Select Credential'
              )}
            </span>
            <ChevronDown size={16} className={`${styles.dropdownChevron} ${isDropdownOpen ? styles.chevronOpen : ''}`} />
          </button>

          <AnimatePresence>
            {isDropdownOpen && (
              <motion.div
                initial={{ opacity: 0, y: -6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.97 }}
                transition={{ duration: 0.12 }}
                className={styles.dropdownMenu}
              >
                {savedForService.map((cred) => {
                  const credDef = availableCredentials.find(c => CredentialRegistry.getAuthType(c.name) === cred.credential_type);
                  const label = credDef?.displayName || serviceName(serviceType);
                  return (
                    <button key={cred.id} type="button"
                      className={`${styles.dropdownItem} ${styles.dropdownItemActive}`}
                      onClick={() => handleSelectCredential(cred.credential_type)}>
                      <div className={styles.dropdownItemInfo}>
                        <span className={styles.dropdownItemName}>{serviceName(serviceType)} account</span>
                        <span className={styles.dropdownItemType}>{label}</span>
                      </div>
                      <Check size={14} />
                    </button>
                  );
                })}

                {savedForService.length > 0 && <div className={styles.dropdownSeparator} />}

                <button type="button" className={`${styles.dropdownItem} ${styles.dropdownItemCreate}`}
                  onClick={() => { setIsDropdownOpen(false); setIsModalOpen(true); }}>
                  <Plus size={14} /> <span>Create new credential</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {!isLoading && !hasCredentials && (
          <div className={styles.warning}>
            <AlertCircle size={12} /> <span>No credentials configured</span>
          </div>
        )}
      </div>

      <CredentialModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        serviceType={serviceType}
        credentialName={activeCredentialName}
        credentialType={activeCredentialType}
        darkMode={darkMode}
        onSaved={handleCredentialSaved}
        onDeleted={handleCredentialDeleted}
        isExisting={hasCredentials}
      />
    </>
  );
}

export default CredentialSelector;
