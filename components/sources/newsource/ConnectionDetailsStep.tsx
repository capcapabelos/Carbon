// components/sources/newsource/ConnectionDetailsStep.tsx
// Step 3: Connection Details — dynamic credential fields + OAuth + Data Protection panel
// v2.1: Conditional field rendering based on displayOptions.show + current credential values

'use client';

import React, { useState } from 'react';
import { toast } from 'sonner';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import { IntegrationRegistry } from '@/app/dashboard/integraciones/lib/registry';
import type { CredentialField } from '@/lib/nodes/credentials';

// ============================================================================
// OAUTH SERVICE LIST
// ============================================================================

const OAUTH_SERVICES = new Set([
  'gmail', 'slack', 'microsoft', 'calendar', 'drive', 'meta', 'notion', 'box', 'shopify',
]);

// ============================================================================
// FIELD FILTERING — v2.1: conditional display support
// ============================================================================

/**
 * Returns fields that should be visible given the current credential values.
 *
 * Logic:
 * 1. Fields with NO displayOptions.show → always visible (unless advanced/optional)
 * 2. Fields WITH displayOptions.show → visible only if parent field matches condition
 * 3. Toggle booleans that ONLY serve as parents for displayOptions → always visible
 * 4. Fields of type 'notice' or 'hidden' → never visible
 */
function getVisibleCredentialFields(
  fields: CredentialField[],
  credentials: Record<string, any>
): CredentialField[] {
  // Fields that are never shown in the form
  const invisibleTypes = new Set(['hidden', 'notice']);

  // Advanced optional fields to always hide
  const advancedOptionalFields = new Set([
    'domain', 'tls', 'allowUnauthorizedCerts', 'connectTimeout',
    'requestTimeout', 'tdsVersion', 'customEndpoints', 'temporaryCredentials',
  ]);

  return fields.filter(field => {
    // Never show hidden/notice
    if (invisibleTypes.has(field.type)) return false;

    // Skip advanced optional unless required
    if (advancedOptionalFields.has(field.name) && !field.required) return false;

    // If field has displayOptions.show, check conditions against current credentials
    if (field.displayOptions?.show) {
      for (const [parentField, allowedValues] of Object.entries(field.displayOptions.show)) {
        const currentValue = credentials[parentField] ?? getFieldDefault(fields, parentField);
        
        // allowedValues is an array of accepted values
        if (Array.isArray(allowedValues)) {
          if (!allowedValues.includes(currentValue)) return false;
        }
      }
    }

    return true;
  });
}

/**
 * Get the default value for a field by name
 */
function getFieldDefault(fields: CredentialField[], fieldName: string): any {
  const field = fields.find(f => f.name === fieldName);
  return field?.default;
}

// ============================================================================
// TYPES
// ============================================================================

interface ConnectionDetailsStepProps {
  integrationId: string;
  serviceName: string;
  credentials: Record<string, any>;
  onCredentialChange: (field: string, value: any) => void;
  userId?: string;
  onOAuthInitiate?: () => void;
  oauthConnected?: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ConnectionDetailsStep({
  integrationId,
  serviceName,
  credentials,
  onCredentialChange,
  userId,
  onOAuthInitiate,
  oauthConnected,
}: ConnectionDetailsStepProps) {
  const allFields = IntegrationRegistry.getCredentialFields(integrationId);
  const visibleFields = getVisibleCredentialFields(allFields, credentials);
  const isOAuth = OAUTH_SERVICES.has(integrationId);
  const [isConnecting, setIsConnecting] = useState(false);

  const handleOAuthConnect = async () => {
    if (!userId) {
      toast.error('Error', { description: 'User ID not available.' });
      return;
    }

    setIsConnecting(true);
    try {
      onOAuthInitiate?.();

      const response = await fetch(`/api/integrations/${integrationId}/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      });

      const data = await response.json();

      if (!response.ok || !data.authUrl) {
        throw new Error(data.message || data.error || 'Failed to initiate OAuth');
      }

      window.location.href = data.authUrl;
    } catch (err: any) {
      setIsConnecting(false);
      toast.error(`Error al conectar ${serviceName}`, {
        description: err.message,
      });
    }
  };

  return (
    <div className={styles.wizStepContent}>
      <h2 className={styles.wizStepTitle}>Source Setup</h2>

      {/* ── Compute badge ── */}
      <div className={styles.wizComputeBadge}>
        <span>Compute</span>
        <span className={styles.wizComputeWorker}>Node worker ▾</span>
      </div>

      {/* ── Connection Settings ── */}
      <div className={styles.wizCard}>
        <h4 className={styles.wizCardHeading}>Connection settings</h4>

        {isOAuth ? (
          oauthConnected ? (
            <div className={styles.wizOAuthSuccess}>
              <div className={styles.wizOAuthSuccessIcon}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="2.5">
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                  <polyline points="22 4 12 14.01 9 11.01" />
                </svg>
              </div>
              <div>
                <p className={styles.wizOAuthTitle}>Conexión OAuth 2.0 establecida</p>
                <p className={styles.wizOAuthDesc}>
                  {serviceName} se ha conectado correctamente. Puedes continuar con la configuración.
                </p>
              </div>
            </div>
          ) : (
            <div className={styles.wizOAuthNotice}>
              <div className={styles.wizOAuthIcon}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
              </div>
              <div className={styles.wizOAuthNoticeBody}>
                <p className={styles.wizOAuthTitle}>Conexión OAuth 2.0</p>
                <p className={styles.wizOAuthDesc}>
                  {serviceName} utiliza autenticación OAuth 2.0. Haz clic en el botón para autorizar
                  el acceso a tu cuenta de {serviceName}.
                </p>
                <button
                  className={styles.wizOAuthConnectBtn}
                  onClick={handleOAuthConnect}
                  disabled={isConnecting}
                >
                  {isConnecting ? 'Conectando…' : `Conectar ${serviceName}`}
                </button>
              </div>
            </div>
          )
        ) : visibleFields.length > 0 ? (
          <div className={styles.wizFieldsGrid}>
            {visibleFields.map(field => {
              const value = credentials[field.name]
                ?? (field.default !== undefined ? field.default : '');

              if (field.type === 'options' && field.options) {
                return (
                  <div key={field.name} className={styles.wizFieldGroup}>
                    <label className={styles.wizFieldLabel}>
                      {field.displayName}
                      {field.required && <span className={styles.wizRequired}> *</span>}
                    </label>
                    <select
                      value={value}
                      onChange={e => onCredentialChange(field.name, e.target.value)}
                      className={styles.wizFieldInput}
                    >
                      {field.options.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.name}</option>
                      ))}
                    </select>
                    {field.description && (
                      <span className={styles.wizFieldHint}>{field.description}</span>
                    )}
                  </div>
                );
              }

              if (field.type === 'boolean') {
                return (
                  <div key={field.name} className={styles.wizFieldGroup}>
                    <label className={styles.wizCheckboxLabel}>
                      <input
                        type="checkbox"
                        checked={value === true || value === 'true'}
                        onChange={e => onCredentialChange(field.name, e.target.checked)}
                        className={styles.wizCheckbox}
                      />
                      <span>{field.displayName}</span>
                    </label>
                    {field.description && (
                      <span className={styles.wizFieldHint} style={{ marginLeft: 24 }}>{field.description}</span>
                    )}
                  </div>
                );
              }

              return (
                <div key={field.name} className={styles.wizFieldGroup}>
                  <label className={styles.wizFieldLabel}>
                    {field.displayName}
                    {field.required && <span className={styles.wizRequired}> *</span>}
                  </label>
                  <input
                    type={
                      field.typeOptions?.password || field.type === 'password'
                        ? 'password'
                        : field.type === 'number' ? 'number' : 'text'
                    }
                    placeholder={field.placeholder || ''}
                    value={value}
                    onChange={e => onCredentialChange(
                      field.name,
                      field.type === 'number' ? Number(e.target.value) : e.target.value
                    )}
                    className={styles.wizFieldInput}
                  />
                  {field.description && (
                    <span className={styles.wizFieldHint}>{field.description}</span>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className={styles.wizFieldHint}>
            No se requieren credenciales adicionales para este servicio.
          </p>
        )}
      </div>

      {/* ── Data Protection ── */}
      <div className={styles.wizCard}>
        <div className={styles.dpHeader}>
          <div className={styles.dpHeaderIcon}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
          </div>
          <h4 className={styles.wizCardHeading} style={{ margin: 0 }}>Protección de datos</h4>
        </div>
        <p className={styles.dpDescription}>
          Todos los datos importados desde {serviceName} están protegidos por las siguientes medidas de seguridad.
        </p>

        <div className={styles.dpGrid}>
          {/* Encryption at rest */}
          <div className={styles.dpItem}>
            <div className={styles.dpItemIcon}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="2">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </div>
            <div className={styles.dpItemContent}>
              <span className={styles.dpItemTitle}>Credenciales encriptadas</span>
              <span className={styles.dpItemDesc}>AES-256 en reposo. Las credenciales nunca se exponen en logs ni respuestas API.</span>
            </div>
            <span className={styles.dpItemStatus}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="#238551">
                <circle cx="8" cy="8" r="6" />
                <path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />
              </svg>
            </span>
          </div>

          {/* TLS */}
          <div className={styles.dpItem}>
            <div className={styles.dpItemIcon}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="2">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
            </div>
            <div className={styles.dpItemContent}>
              <span className={styles.dpItemTitle}>Transporte seguro</span>
              <span className={styles.dpItemDesc}>Todas las conexiones utilizan TLS 1.2+ con certificados verificados.</span>
            </div>
            <span className={styles.dpItemStatus}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="#238551">
                <circle cx="8" cy="8" r="6" />
                <path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />
              </svg>
            </span>
          </div>

          {/* Data isolation */}
          <div className={styles.dpItem}>
            <div className={styles.dpItemIcon}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <path d="M12 8v4M12 16h.01" />
              </svg>
            </div>
            <div className={styles.dpItemContent}>
              <span className={styles.dpItemTitle}>Aislamiento de datos</span>
              <span className={styles.dpItemDesc}>Cada workspace opera con Row Level Security. Tus datos son invisibles para otros usuarios.</span>
            </div>
            <span className={styles.dpItemStatus}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="#238551">
                <circle cx="8" cy="8" r="6" />
                <path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />
              </svg>
            </span>
          </div>

          {/* Audit trail */}
          <div className={styles.dpItem}>
            <div className={styles.dpItemIcon}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
              </svg>
            </div>
            <div className={styles.dpItemContent}>
              <span className={styles.dpItemTitle}>Registro de actividad</span>
              <span className={styles.dpItemDesc}>Cada conexión, sync y acceso a datos queda registrado con timestamp y usuario.</span>
            </div>
            <span className={styles.dpItemStatus}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="#238551">
                <circle cx="8" cy="8" r="6" />
                <path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />
              </svg>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}