// components/sources/newsource/ConnectionDetailsStep.tsx
// Step 3: Connection Details — dynamic credential fields from registry + OAuth connect + network policy mock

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
// FIELD FILTERING (from v4 IntegracionesClient)
// ============================================================================

function getBasicCredentialFields(fields: CredentialField[]): CredentialField[] {
  const toggleFieldNames = new Set<string>();
  for (const field of fields) {
    if (field.displayOptions?.show) {
      for (const [parentFieldName] of Object.entries(field.displayOptions.show)) {
        toggleFieldNames.add(parentFieldName);
      }
    }
  }
  return fields.filter(field => {
    if (field.displayOptions?.show) return false;
    if (field.type === 'boolean' && toggleFieldNames.has(field.name)) return false;
    const advancedOptionalFields = [
      'domain', 'tls', 'allowUnauthorizedCerts', 'connectTimeout',
      'requestTimeout', 'tdsVersion', 'customEndpoints', 'temporaryCredentials',
    ];
    if (advancedOptionalFields.includes(field.name) && !field.required) return false;
    return true;
  });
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
  /** Called before OAuth redirect so parent can save state */
  onOAuthInitiate?: () => void;
  /** Whether OAuth connection was already established */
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
  const basicFields = getBasicCredentialFields(allFields);
  const isOAuth = OAUTH_SERVICES.has(integrationId);
  const [isConnecting, setIsConnecting] = useState(false);

  // ── OAuth connect handler ──
  const handleOAuthConnect = async () => {
    if (!userId) {
      toast.error('Error', { description: 'User ID not available.' });
      return;
    }

    setIsConnecting(true);
    try {
      // Save wizard state before redirecting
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

      // Redirect to OAuth provider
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
        <span className={styles.wizComputeWorker}>Foundry worker ▾</span>
      </div>

      {/* ── Connection Settings ── */}
      <div className={styles.wizCard}>
        <h4 className={styles.wizCardHeading}>Connection settings</h4>

        {isOAuth ? (
          /* ── OAuth flow ── */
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
        ) : basicFields.length > 0 ? (
          <div className={styles.wizFieldsGrid}>
            {basicFields.map(field => {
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

      {/* ── Network connectivity (mock) ── */}
      <div className={styles.wizCard}>
        <h4 className={styles.wizCardHeading}>Conectividad de red</h4>
        <div className={styles.wizNetworkSection}>
          <div className={styles.wizNetworkIcon}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
              <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z" />
            </svg>
          </div>
          <h5 className={styles.wizNetworkTitle}>Seleccionar una política</h5>
          <p className={styles.wizNetworkDesc}>
            Se requiere una política de egress de red para conectarse a sources fuera de la red segura de la plataforma.
          </p>
          <div className={styles.wizNetworkActions}>
            <button className={styles.wizNetworkBtn} disabled>
              + Usar política existente
            </button>
            <button className={styles.wizNetworkBtn} disabled>
              🔒 Solicitar nueva política
            </button>
          </div>
          <div className={styles.wizNetworkSuggested}>
            <div className={styles.wizNetworkSuggestedHeader}>
              <span>✨ Políticas de egress sugeridas</span>
            </div>
            <p className={styles.wizNetworkSuggestedDesc}>
              Estas políticas son necesarias para conectar la plataforma con tu source.
            </p>
            <div className={styles.wizNetworkPolicyCard}>
              <div className={styles.wizNetworkPolicyInfo}>
                <span className={styles.wizNetworkPolicyName}>
                  {serviceName.toLowerCase()}::api.{serviceName.toLowerCase()}.com (Puerto 443)
                </span>
                <span className={styles.wizNetworkPolicyDesc}>
                  Acceso a &quot;{serviceName}&quot; via API endpoint
                </span>
                <span className={styles.wizNetworkPolicyTag}>Conexión directa</span>
              </div>
              <button className={styles.wizNetworkPolicyBtn} disabled>
                🔒 Solicitar y auto-aprobar
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}