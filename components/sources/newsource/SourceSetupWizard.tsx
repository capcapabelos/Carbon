// components/sources/newsource/SourceSetupWizard.tsx
// Multi-step wizard for creating a new source — Palantir Node style
//
// v5: Post data/Files decoupling. Step 2 now captures TWO destinations:
//     • Project & Files location → home of the Source ITEM (metadata + sync
//       pointers). The connect endpoint creates a `source` file there.
//     • Warehouse destination (catalog + schema) → where the DATA (tables
//       synced/streamed from the source) lands, addressed catalog.schema.<table>.
//
// v4: Step 4 (OutputFolderStep) removed.
//
// v3: Auto-connect credential services on "Explorar" click
// v2: Step validation — Continue button disabled when step is incomplete

'use client';

import React, { useState, useCallback, useMemo, useEffect } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { ArrowLeftIcon } from '@/components/sources/Icons';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import type { IntegrationDefinition } from '@/app/(app)/[slug]/integraciones/lib/registry';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { WarehouseDestination } from './WarehouseDestinationCard';
import type { EgressPolicy } from './NetworkConnectivityCard';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

import OverviewStep from './OverviewStep';
import NameLocationStep from './NameLocationStep';
import ConnectionDetailsStep from './ConnectionDetailsStep';
import SummaryStep from './SummaryStep';

// ============================================================================
// TYPES
// ============================================================================

interface SourceSetupWizardProps {
  integration: IntegrationDefinition;
  onBack: () => void;
  onComplete: (config: SourceConfig) => void;
  userId?: string;
  oauthConnected?: boolean;
  resumeStep?: string;
  hideHeader?: boolean;
  /** Fires whenever the user edits the name in Step 2, so the caller (e.g.
   * the wizard's breadcrumb in IntegracionesClient) can mirror it instead of
   * showing the integration's static name. */
  onSourceNameChange?: (name: string) => void;
}

export interface SourceConfig {
  integrationId: string;
  sourceName: string;
  credentials: Record<string, any>;
  /**
   * Where the source lives in Project & Files. This is also the default
   * location for any sync/dataset created later from this source.
   * Picked in Step 2 of the wizard.
   */
  projectLocation?: LocationSelection | null;
  /**
   * Warehouse destination (catalog + schema) where the tables synced/streamed
   * from this source land. The Source ITEM lives in Project & Files; the DATA
   * lives here, addressed as `catalog.schema.<table>`. Picked in Step 2.
   */
  warehouseDestination?: WarehouseDestination | null;
  /**
   * Network Egress Policies attached to this source's connection (Step 3,
   * "Network connectivity" card) — governance/traceability only, doesn't
   * gate the wizard.
   */
  egressPolicies?: EgressPolicy[];
  /** Returned from connect endpoint — the credential row id. */
  credentialId?: string | null;
  /** Returned from connect endpoint — the project_files row id of type='source'. */
  sourceFileId?: string | null;
}

// ============================================================================
// STEPS
// ============================================================================

const STEPS = [
  { id: 'overview', label: 'Overview', number: 1 },
  { id: 'name', label: 'Nombre y ubicación', number: 2 },
  { id: 'connection', label: 'Connection details', number: 3 },
  { id: 'summary', label: 'Summary', number: 4 },
] as const;

type StepId = typeof STEPS[number]['id'];

// OAuth services — these save credentials via redirect flow, not via connect endpoint
const OAUTH_SERVICES = new Set([
  'microsoft', 'calendar', 'shopify',
]);

// Credential services with a live test-connection endpoint
// (POST /api/integrations/<id>/test) — these get validated on "Save and continue".
// Covers all 8 database/credential sources.
const TESTABLE_SERVICES = new Set(['postgresql', 'mysql', 'oracle', 'sqlserver', 'dynamodb', 'hubspot', 'excel', 'azure', 'hbase', 'snowflake', 's3', 'kafka', 'jdbc', 'restapi']);

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Get visible required fields, respecting displayOptions.show conditions.
 * A field is "visible required" if:
 * 1. It has required: true
 * 2. It's not hidden/notice type
 * 3. Its displayOptions.show conditions are met by current credentials
 */
function getVisibleRequiredFields(
  integrationId: string,
  credentials: Record<string, any>
): { name: string; displayName: string }[] {
  const allFields = IntegrationRegistry.getCredentialFields(integrationId);
  const invisibleTypes = new Set(['hidden', 'notice']);

  return allFields.filter(field => {
    if (!field.required) return false;
    if (invisibleTypes.has(field.type)) return false;

    // Check displayOptions.show conditions
    if (field.displayOptions?.show) {
      for (const [parentField, allowedValues] of Object.entries(field.displayOptions.show)) {
        const currentValue = credentials[parentField]
          ?? allFields.find(f => f.name === parentField)?.default;

        if (Array.isArray(allowedValues)) {
          if (!allowedValues.includes(currentValue)) return false;
        }
      }
    }

    return true;
  }).map(f => ({ name: f.name, displayName: f.displayName }));
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function SourceSetupWizard({
  integration,
  onBack,
  onComplete,
  userId: userIdProp,
  oauthConnected,
  resumeStep,
  hideHeader,
  onSourceNameChange,
}: SourceSetupWizardProps) {
  const { user } = useUser();
  const userId = userIdProp || user?.id || '';

  const [currentStep, setCurrentStep] = useState<StepId>(
    (resumeStep as StepId) || 'overview'
  );
  const [sourceName, setSourceName] = useState(
    `${integration.name} - ${new Date().toISOString().slice(0, 19)}Z`
  );

  useEffect(() => {
    onSourceNameChange?.(sourceName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceName]);
  const [credentials, setCredentials] = useState<Record<string, any>>({});

  const [projectLocation, setProjectLocation] = useState<LocationSelection | null>(null);
  // Warehouse destination (catalog + schema) for the source's synced tables.
  const [warehouseDestination, setWarehouseDestination] = useState<WarehouseDestination | null>(null);
  // Network Egress Policies attached to this connection (Step 3 card).
  const [egressPolicies, setEgressPolicies] = useState<EgressPolicy[]>([]);

  // 🆕 v3: connecting state for the Explore button
  const [isConnecting, setIsConnecting] = useState(false);

  // Step 3 "continue without valid credentials" confirmation popover (anchored
  // above the Save and continue button). Lets credential services advance to
  // the summary even when the connection can't be established — the source is
  // then created UNVERIFIED on Explore (no live preview).
  const [showCredWarn, setShowCredWarn] = useState(false);
  // Live connection-test in flight (Save and continue on step 3).
  const [testingConn, setTestingConn] = useState(false);
  // The user acknowledged the warning popover → create the source UNVERIFIED on
  // Explore. Reset whenever credentials change or a fresh test passes.
  const [proceedUnverified, setProceedUnverified] = useState(false);

  // Restore state from sessionStorage if returning from OAuth
  React.useEffect(() => {
    if (oauthConnected || resumeStep) {
      try {
        const saved = sessionStorage.getItem('sourceWizardState');
        if (saved) {
          const state = JSON.parse(saved);
          if (state.integrationId === integration.id) {
            if (state.sourceName) setSourceName(state.sourceName);
            if (state.credentials) setCredentials(state.credentials);
            if (state.projectLocation) setProjectLocation(state.projectLocation);
            if (state.warehouseDestination) setWarehouseDestination(state.warehouseDestination);
            if (Array.isArray(state.egressPolicies)) setEgressPolicies(state.egressPolicies);
          }
          sessionStorage.removeItem('sourceWizardState');
        }
      } catch {}
    }
  }, [oauthConnected, resumeStep, integration.id]);

  const handleOAuthInitiate = useCallback(() => {
    try {
      sessionStorage.setItem('sourceWizardState', JSON.stringify({
        integrationId: integration.id,
        sourceName,
        credentials,
        projectLocation,
        warehouseDestination,
        egressPolicies,
      }));
    } catch {}
  }, [integration.id, sourceName, credentials, projectLocation, warehouseDestination, egressPolicies]);

  const currentIndex = STEPS.findIndex(s => s.id === currentStep);
  const isFirst = currentIndex === 0;
  const isLast = currentIndex === STEPS.length - 1;

  const isOAuth = OAUTH_SERVICES.has(integration.id);

  // ════════════════════════════════════════════════════
  // STEP VALIDATION — v3: respects displayOptions.show
  // ════════════════════════════════════════════════════

  const stepValidation = useMemo(() => {
    // Step 2: Name + project location + Warehouse destination
    const nameValid = !!sourceName.trim();
    const locationValid = !!projectLocation;
    const warehouseValid = !!(warehouseDestination?.catalogId && warehouseDestination?.schemaId);
    const step2Valid = nameValid && locationValid && warehouseValid;
    const step2Reason = !nameValid ? 'Ingresa un nombre para el source'
      : !locationValid ? 'Selecciona una ubicación en Project & Files'
      : !warehouseValid ? 'Elige el destino en el Warehouse (catalog y schema)' : '';

    // Step 3: Connection
    let step3Valid = true;
    let step3Reason = '';
    if (isOAuth) {
      step3Valid = !!oauthConnected;
      step3Reason = !oauthConnected ? `Conecta ${integration.name} via OAuth` : '';
    } else if (integration.id === 'jdbc') {
      // Generic JDBC source has no registered credential fields — its required
      // inputs (URL, driver class, at least one uploaded driver .jar) live
      // directly in credentials, so validate them explicitly.
      const url = String(credentials.url ?? '').trim();
      const driverClass = String(credentials.driverClass ?? '').trim();
      const driverCount = Array.isArray(credentials.jdbcDrivers) ? credentials.jdbcDrivers.length : 0;
      const missing: string[] = [];
      if (!url) missing.push('URL');
      if (!driverClass) missing.push('Driver class');
      if (driverCount === 0) missing.push('Drivers');
      if (missing.length > 0) {
        step3Valid = false;
        step3Reason = `Completa: ${missing.join(', ')}`;
      }
    } else if (integration.id === 'restapi') {
      // REST API source has no registered credential fields — its required
      // inputs (≥1 domain with a base URL + each domain's auth secret) live
      // directly in credentials, so validate them explicitly.
      const domains: any[] = Array.isArray(credentials.domains) ? credentials.domains : [];
      const secrets: any[] = Array.isArray(credentials.secrets) ? credentials.secrets : [];
      const missing: string[] = [];
      if (domains.length === 0) {
        missing.push('al menos un dominio');
      } else {
        domains.forEach((d, i) => {
          const label = String(d?.url ?? '').trim() || `dominio ${i + 1}`;
          if (!String(d?.url ?? '').trim()) missing.push(`URL de ${label}`);
          const auth = d?.auth || 'None';
          if (auth === 'Basic' && !String(d?.password ?? '').trim()) missing.push(`Password de ${label}`);
          if (auth === 'Bearer Token' && !String(d?.bearerToken ?? '').trim()) missing.push(`Bearer token de ${label}`);
          if (auth === 'API key' && !String(d?.apiKeyValue ?? '').trim()) missing.push(`API key value de ${label}`);
        });
      }
      // Secrets are optional, but each ADDED secret must be complete (name + value).
      secrets.forEach((s, i) => {
        const nameSet = !!String(s?.name ?? '').trim();
        const valueSet = !!String(s?.value ?? '').trim();
        if (!nameSet) missing.push(`nombre de secret ${i + 1}`);
        else if (!valueSet) missing.push(`valor de "${String(s.name).trim()}"`);
      });
      if (missing.length > 0) {
        step3Valid = false;
        step3Reason = `Completa: ${missing.join(', ')}`;
      }
    } else if (integration.id === 's3') {
      // S3's credential fields are all defaulted ('s3://', region) or conditional
      // (accessKeyId/secretAccessKey behind a displayOptions.show), so the loader
      // marks NONE of them "required" → the generic check below never fires and the
      // step is always "valid". Worse, the default authMethod 'none' makes the live
      // test pass unconditionally, so an empty config would silently advance instead
      // of opening the unverified-source confirmation. Validate the real minimum
      // explicitly: a bucket URL, plus the key pair when the access-key method is
      // selected. Missing → the step is invalid, so "Save and continue" opens the
      // popover immediately (no pointless live test, no stuck "Verificando" spinner).
      const bucket = String(credentials.url ?? '')
        .replace(/^s3a?:\/\//i, '').replace(/^\/+/, '').split('/')[0].trim();
      const method = credentials.authMethod || 'none';
      const missing: string[] = [];
      if (!bucket) missing.push('URL del bucket');
      if (method === 'accessKey') {
        if (!String(credentials.accessKeyId ?? '').trim()) missing.push('Access key ID');
        if (!String(credentials.secretAccessKey ?? '').trim()) missing.push('Secret access key');
      }
      if (missing.length > 0) {
        step3Valid = false;
        step3Reason = `Completa: ${missing.join(', ')}`;
      }
    } else {
      // 🆕 v3: Use getVisibleRequiredFields which respects displayOptions.show
      const visibleRequired = getVisibleRequiredFields(integration.id, credentials);
      const missingFields = visibleRequired.filter(f => {
        const val = credentials[f.name];
        return val === undefined || val === null || val === '';
      });
      if (missingFields.length > 0) {
        step3Valid = false;
        step3Reason = `Completa: ${missingFields.map(f => f.displayName).join(', ')}`;
      }
    }

    return {
      overview: { valid: true, reason: '' },
      name: { valid: step2Valid, reason: step2Reason },
      connection: { valid: step3Valid, reason: step3Reason },
      summary: { valid: true, reason: '' },
    };
  }, [sourceName, projectLocation, warehouseDestination, oauthConnected, isOAuth, integration.id, integration.name, credentials]);

  const currentStepValid = stepValidation[currentStep]?.valid ?? true;
  const currentStepReason = stepValidation[currentStep]?.reason ?? '';

  // ════════════════════════════════════════════════════

  const goNext = useCallback(() => {
    if (currentIndex < STEPS.length - 1) {
      setCurrentStep(STEPS[currentIndex + 1].id);
    }
  }, [currentIndex]);

  // Credential services on the connection step can advance even when the
  // connection can't be established, but only after acknowledging the warning
  // popover. Every other case advances directly (the button is disabled when
  // that step is invalid).
  const canBypassCreds = currentStep === 'connection' && !isOAuth;

  // Effective credentials = field defaults overlaid with what the user typed.
  // The form DISPLAYS defaults (e.g. user 'sa', database 'master') but only
  // writes touched fields to state, so the live test + connect must re-apply
  // the defaults to see the same values the form shows.
  const buildEffectiveCredentials = useCallback((): Record<string, any> => {
    const withDefaults: Record<string, any> = {};
    for (const f of IntegrationRegistry.getCredentialFields(integration.id)) {
      if (f.default !== undefined) withDefaults[f.name] = f.default;
    }
    return { ...withDefaults, ...credentials };
  }, [integration.id, credentials]);

  // Save and continue on step 3: actually VALIDATE the credentials before
  // advancing. The completeness heuristic can't see blank-but-defaulted fields
  // (every field here has a default, incl. an empty password) or wrong values,
  // so we hit the live test-connection endpoint. Any failure → the popover.
  const handleContinue = useCallback(async () => {
    if (!canBypassCreds) { goNext(); return; }
    if (!currentStepValid) { setShowCredWarn(true); return; }
    if (!TESTABLE_SERVICES.has(integration.id)) { goNext(); return; }
    setTestingConn(true);
    try {
      const resp = await fetch(`/api/integrations/${integration.id}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildEffectiveCredentials()),
      });
      const data = await resp.json().catch(() => ({ success: false }));
      if (resp.ok && data?.success) {
        setProceedUnverified(false);
        goNext();
      } else {
        setShowCredWarn(true);
      }
    } catch {
      setShowCredWarn(true);
    } finally {
      setTestingConn(false);
    }
  }, [canBypassCreds, currentStepValid, goNext, integration.id, buildEffectiveCredentials]);

  const goPrev = useCallback(() => {
    if (currentIndex > 0) {
      setCurrentStep(STEPS[currentIndex - 1].id);
    }
  }, [currentIndex]);

  const goToStep = useCallback((stepId: StepId) => {
    setCurrentStep(stepId);
  }, []);

  const handleCredentialChange = useCallback((field: string, value: any) => {
    setCredentials(prev => ({ ...prev, [field]: value }));
    setProceedUnverified(false); // editing credentials invalidates a prior bypass
  }, []);

  // ════════════════════════════════════════════════════
  // 🆕 v3: EXPLORE HANDLER — auto-connect for credential services
  // ════════════════════════════════════════════════════

  const handleExplore = useCallback(async () => {
    // For OAuth services, credentials are already saved via the redirect flow.
    // The source file for OAuth services is created elsewhere (in the OAuth
    // callback handler), so we just hand off the wizard state.
    if (isOAuth) {
      onComplete({
        integrationId: integration.id,
        sourceName,
        credentials,
        projectLocation,
        warehouseDestination,
        egressPolicies,
      });
      return;
    }

    // For credential services: POST to connect endpoint to test + encrypt + save.
    // The endpoint also creates the `source` file in project_files at the
    // location chosen in Step 2 (passed via projectId + parentFolderId).
    // If the user reached Explore via the "continue without valid credentials"
    // confirmation, create the source unverified instead of failing the test.
    const allowUnverified = proceedUnverified;
    const effectiveCredentials = buildEffectiveCredentials();

    setIsConnecting(true);
    try {
      const connectPath = integration.connectPath || `/api/integrations/${integration.id}/connect`;

      const response = await fetch(connectPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          credentials: effectiveCredentials,
          sourceName,
          projectId: projectLocation?.projectId || null,
          parentFolderId: projectLocation?.folderId || null,
          folderPath: projectLocation?.folderPath || null,
          projectName: projectLocation?.projectName || null,
          // Warehouse destination (catalog + schema) for the source's synced
          // tables. Contract seam — downstream sync/discovery consumes these to
          // land data as catalog.schema.<table> (wiring is the next phase).
          warehouseCatalogId: warehouseDestination?.catalogId || null,
          warehouseSchemaId: warehouseDestination?.schemaId || null,
          warehouseCatalogName: warehouseDestination?.catalogName || null,
          warehouseSchemaName: warehouseDestination?.schemaName || null,
          // Network Egress Policies attached to this connection — governance/
          // traceability only (no live enforcement yet).
          egressPolicyIds: egressPolicies.map((p) => p.id),
          allowUnverified,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Failed to connect');
      }

      toast.success(data.unverified ? `${integration.name} source created` : `${integration.name} conectado`, {
        description: data.unverified
          ? 'Saved without valid credentials. Add them in Connection settings to preview data.'
          : data.discovery === 'dispatched'
            ? 'Discovery job iniciado. Los datos se importarán automáticamente.'
            : 'Credenciales guardadas correctamente.',
        duration: 4000,
      });

      onComplete({
        integrationId: integration.id,
        sourceName,
        credentials: effectiveCredentials,
        projectLocation,
        warehouseDestination,
        egressPolicies,
        credentialId: data.credentialId || null,
        sourceFileId: data.sourceFileId || null,
      });
    } catch (err: any) {
      console.error('[SourceSetupWizard] Connect error:', err);
      toast.error(`Error al conectar ${integration.name}`, {
        description: err.message || 'Verifica tus credenciales e intenta de nuevo.',
        duration: 8000,
      });
    } finally {
      setIsConnecting(false);
    }
  }, [isOAuth, integration, sourceName, credentials, projectLocation, warehouseDestination, egressPolicies, userId, onComplete, proceedUnverified, buildEffectiveCredentials]);

  const getContinueLabel = () => {
    switch (currentStep) {
      case 'name': return 'Save and continue';
      case 'connection': return 'Save and continue';
      default: return 'Continue';
    }
  };

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div className={styles.wizContainer}>
      {!hideHeader && (
        <div className={styles.selectorHeader}>
          <button className={styles.selectorBackBtn} onClick={onBack}>
            <ArrowLeftIcon size={16} />
          </button>
          <div className={styles.selectorBreadcrumb}>
            <span className={styles.selectorBreadcrumbParent}>Data Gateway</span>
            <span className={styles.selectorBreadcrumbSep}>›</span>
            <span className={styles.selectorBreadcrumbCurrent}>New Source</span>
          </div>
        </div>
      )}

      <div className={styles.wizBody}>
        {/* ── LEFT SIDEBAR ── */}
        <aside className={styles.wizSidebar}>
          <button className={styles.wizSidebarBack} onClick={onBack}>
            {renderIconByName('arrow-left', 14, 'currentColor')}
            Atrás
          </button>

          <div className={styles.wizSidebarIdentity}>
            <div className={styles.wizSidebarLogo}>
              <Image src={integration.logo} alt={integration.name} fill style={{ objectFit: 'contain', transform: integration.id === 'azure' ? 'scale(1.8)' : undefined }} />
            </div>
            <div className={styles.wizSidebarMeta}>
              <span className={styles.wizSidebarName}>{sourceName || 'Untitled'}</span>
              <span className={styles.wizSidebarType}>{integration.name}</span>
            </div>
          </div>

          <nav className={styles.wizStepNav}>
            {STEPS.map((step, idx) => {
              const isCurrent = step.id === currentStep;
              const isCompleted = idx < currentIndex;
              const validation = stepValidation[step.id as StepId];
              const showCheck = isCompleted && validation?.valid;
              const showWarn = isCompleted && !validation?.valid;

              return (
                <button
                  key={step.id}
                  className={[
                    styles.wizStepNavItem,
                    isCurrent ? styles.wizStepNavItemActive : '',
                    isCompleted ? styles.wizStepNavItemDone : '',
                  ].filter(Boolean).join(' ')}
                  onClick={() => goToStep(step.id)}
                >
                  <span className={styles.wizStepNavNumber} style={showWarn ? { background: '#fef3c7', color: '#92400e', borderColor: '#fcd34d' } : undefined}>
                    {showCheck ? '✓' : showWarn ? '!' : step.number}
                  </span>
                  <span className={styles.wizStepNavLabel}>{step.label}</span>
                </button>
              );
            })}
          </nav>

          <div className={styles.wizSidebarHelp}>
            <span className={styles.wizSidebarHelpIcon}>
              {renderIconByName('help', 18, '#5c7080')}
            </span>
            <div className={styles.wizSidebarHelpText}>
              <span className={styles.wizSidebarHelpTitle}>¿Necesitas ayuda?</span>
              <span className={styles.wizSidebarHelpDesc}>Consulta la documentación de Source setup</span>
            </div>
            <div className={styles.wizSidebarHelpActions}>
              <button className={styles.wizSidebarHelpBtn} disabled>
                Abrir
                {renderIconByName('arrow-top-right', 12, 'currentColor')}
              </button>
              <button
                className={styles.wizSidebarHelpAskBtn}
                onClick={() => window.dispatchEvent(new CustomEvent('node:open-ciro'))}
              >
                <img src="/logos/doberman-orange.svg" alt="" width={14} height={14} />
                Ask Dob
              </button>
            </div>
          </div>
        </aside>

        {/* ── RIGHT CONTENT ── */}
        <main className={styles.wizMain}>
          <div className={styles.wizMainInner}>
            {currentStep === 'overview' && (
              <OverviewStep serviceName={integration.name} serviceLogo={integration.logo} />
            )}
            {currentStep === 'name' && (
              <NameLocationStep
                serviceName={integration.name} sourceName={sourceName}
                onSourceNameChange={setSourceName} userId={userId}
                selectedLocation={projectLocation} onLocationChange={setProjectLocation}
                warehouseDestination={warehouseDestination} onWarehouseDestinationChange={setWarehouseDestination}
              />
            )}
            {currentStep === 'connection' && (
              <ConnectionDetailsStep
                integrationId={integration.id} serviceName={integration.name}
                credentials={credentials} onCredentialChange={handleCredentialChange}
                userId={userId} onOAuthInitiate={handleOAuthInitiate}
                oauthConnected={oauthConnected}
                egressPolicies={egressPolicies} onEgressPoliciesChange={setEgressPolicies}
              />
            )}
            {currentStep === 'summary' && (
              <SummaryStep
                serviceName={integration.name} serviceLogo={integration.logo}
                sourceName={sourceName}
                projectLocation={projectLocation}
                warehouseDestination={warehouseDestination}
                onExplore={handleExplore}
                isConnecting={isConnecting}
              />
            )}
          </div>

          {/* ── Bottom nav bar ── */}
          <div className={styles.wizBottomBar}>
            {!isFirst && (
              <button className={styles.wizBackBtn} onClick={goPrev}>
                {renderIconByName('arrow-left', 14, 'currentColor')}
                Back
              </button>
            )}
            <div className={styles.wizBottomSpacer} />
            {!isLast && (
              <div style={{ position: 'relative' }}>
                {/* Click-catcher so an outside click dismisses the popover. */}
                {showCredWarn && (
                  <div
                    onClick={() => setShowCredWarn(false)}
                    style={{ position: 'fixed', inset: 0, zIndex: 49 }}
                  />
                )}
                {showCredWarn && (
                  <div
                    role="dialog"
                    style={{
                      position: 'absolute', bottom: 'calc(100% + 12px)', right: 0, width: 372,
                      background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)',
                      borderRadius: 8, boxShadow: '0 10px 30px rgba(0,0,0,0.20)', padding: '16px 18px',
                      zIndex: 50, textAlign: 'left',
                    }}
                  >
                    <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)', marginBottom: 8 }}>
                      Are you sure you want to continue without valid credentials?
                    </div>
                    <p style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--ws-text-secondary)', margin: '0 0 16px' }}>
                      Valid credentials are required for Node to connect to your source. Continuing without
                      them will create the source unverified — you won&apos;t be able to preview its data until
                      you add them.
                    </p>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                      <button
                        onClick={() => setShowCredWarn(false)}
                        style={{
                          padding: '7px 14px', borderRadius: 4, border: '1px solid var(--ws-border)',
                          background: 'var(--ws-bg-elevated)', color: 'var(--ws-text-secondary)',
                          fontSize: 12.5, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit',
                        }}
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() => { setShowCredWarn(false); setProceedUnverified(true); goNext(); }}
                        style={{
                          padding: '7px 14px', borderRadius: 4, border: 'none',
                          background: '#d9822b', color: '#fff', fontSize: 12.5, fontWeight: 600,
                          cursor: 'pointer', fontFamily: 'inherit',
                        }}
                      >
                        Continue without adding
                      </button>
                    </div>
                    {/* Downward pointer to the button. */}
                    <div style={{
                      position: 'absolute', top: '100%', right: 64, width: 0, height: 0,
                      borderLeft: '8px solid transparent', borderRight: '8px solid transparent',
                      borderTop: '8px solid var(--ws-bg-elevated)',
                      filter: 'drop-shadow(0 2px 1px rgba(0,0,0,0.08))',
                    }} />
                  </div>
                )}
                <button
                  className={styles.wizContinueBtn}
                  onClick={handleContinue}
                  disabled={testingConn || (!currentStepValid && !canBypassCreds)}
                  title={!currentStepValid && !canBypassCreds ? currentStepReason : undefined}
                  style={(testingConn || (!currentStepValid && !canBypassCreds)) ? { opacity: 0.6, cursor: testingConn ? 'wait' : 'not-allowed' } : undefined}
                >
                  {testingConn ? (
                    'Verificando conexión…'
                  ) : (
                    <>
                      {getContinueLabel()}
                      {renderIconByName('arrow-right', 14, 'currentColor')}
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
