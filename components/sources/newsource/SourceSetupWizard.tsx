// components/sources/newsource/SourceSetupWizard.tsx
// Multi-step wizard for creating a new source — Palantir Foundry style
//
// v4: Step 4 (OutputFolderStep) removed.
//     The location chosen in Step 2 is now the source's home in Project & Files
//     AND the default output folder for new syncs/datasets created from it.
//     The connect endpoint creates a `source` file at that location.
//
// v3: Auto-connect credential services on "Explorar" click
// v2: Step validation — Continue button disabled when step is incomplete

'use client';

import React, { useState, useCallback, useMemo } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { ArrowLeftIcon } from '@/components/sources/Icons';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import type { IntegrationDefinition } from '@/app/(app)/[slug]/integraciones/lib/registry';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';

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
}: SourceSetupWizardProps) {
  const { user } = useUser();
  const userId = userIdProp || user?.id || '';

  const [currentStep, setCurrentStep] = useState<StepId>(
    (resumeStep as StepId) || 'overview'
  );
  const [sourceName, setSourceName] = useState(
    `${integration.name} - ${new Date().toISOString().slice(0, 19)}Z`
  );
  const [credentials, setCredentials] = useState<Record<string, any>>({});

  const [projectLocation, setProjectLocation] = useState<LocationSelection | null>(null);

  // 🆕 v3: connecting state for the Explore button
  const [isConnecting, setIsConnecting] = useState(false);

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
      }));
    } catch {}
  }, [integration.id, sourceName, credentials, projectLocation]);

  const currentIndex = STEPS.findIndex(s => s.id === currentStep);
  const isFirst = currentIndex === 0;
  const isLast = currentIndex === STEPS.length - 1;

  const isOAuth = OAUTH_SERVICES.has(integration.id);

  // ════════════════════════════════════════════════════
  // STEP VALIDATION — v3: respects displayOptions.show
  // ════════════════════════════════════════════════════

  const stepValidation = useMemo(() => {
    // Step 2: Name + project
    const nameValid = !!sourceName.trim();
    const locationValid = !!projectLocation;
    const step2Valid = nameValid && locationValid;
    const step2Reason = !nameValid ? 'Ingresa un nombre para el source'
      : !locationValid ? 'Selecciona un proyecto' : '';

    // Step 3: Connection
    let step3Valid = true;
    let step3Reason = '';
    if (isOAuth) {
      step3Valid = !!oauthConnected;
      step3Reason = !oauthConnected ? `Conecta ${integration.name} via OAuth` : '';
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
  }, [sourceName, projectLocation, oauthConnected, isOAuth, integration.id, integration.name, credentials]);

  const currentStepValid = stepValidation[currentStep]?.valid ?? true;
  const currentStepReason = stepValidation[currentStep]?.reason ?? '';

  // ════════════════════════════════════════════════════

  const goNext = useCallback(() => {
    if (currentIndex < STEPS.length - 1) {
      setCurrentStep(STEPS[currentIndex + 1].id);
    }
  }, [currentIndex]);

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
      });
      return;
    }

    // For credential services: POST to connect endpoint to test + encrypt + save.
    // The endpoint also creates the `source` file in project_files at the
    // location chosen in Step 2 (passed via projectId + parentFolderId).
    setIsConnecting(true);
    try {
      const connectPath = integration.connectPath || `/api/integrations/${integration.id}/connect`;

      const response = await fetch(connectPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          credentials,
          sourceName,
          projectId: projectLocation?.projectId || null,
          parentFolderId: projectLocation?.folderId || null,
          folderPath: projectLocation?.folderPath || null,
          projectName: projectLocation?.projectName || null,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Failed to connect');
      }

      toast.success(`${integration.name} conectado`, {
        description: data.discovery === 'dispatched'
          ? 'Discovery job iniciado. Los datos se importarán automáticamente.'
          : 'Credenciales guardadas correctamente.',
        duration: 4000,
      });

      onComplete({
        integrationId: integration.id,
        sourceName,
        credentials,
        projectLocation,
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
  }, [isOAuth, integration, sourceName, credentials, projectLocation, userId, onComplete]);

  const getContinueLabel = () => {
    switch (currentStep) {
      case 'name': return 'Save and continue →';
      case 'connection': return 'Save and continue →';
      default: return 'Continue →';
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
            <span className={styles.selectorBreadcrumbParent}>Data Connection</span>
            <span className={styles.selectorBreadcrumbSep}>›</span>
            <span className={styles.selectorBreadcrumbCurrent}>New Source</span>
          </div>
        </div>
      )}

      <div className={styles.wizBody}>
        {/* ── LEFT SIDEBAR ── */}
        <aside className={styles.wizSidebar}>
          <button className={styles.wizSidebarBack} onClick={onBack}>
            ← Atrás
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
            <span className={styles.wizSidebarHelpIcon}>❓</span>
            <div className={styles.wizSidebarHelpText}>
              <span className={styles.wizSidebarHelpTitle}>¿Necesitas ayuda?</span>
              <span className={styles.wizSidebarHelpDesc}>Consulta la documentación de Source setup</span>
            </div>
            <button className={styles.wizSidebarHelpBtn} disabled>Abrir ↗</button>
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
              />
            )}
            {currentStep === 'connection' && (
              <ConnectionDetailsStep
                integrationId={integration.id} serviceName={integration.name}
                credentials={credentials} onCredentialChange={handleCredentialChange}
                userId={userId} onOAuthInitiate={handleOAuthInitiate}
                oauthConnected={oauthConnected}
              />
            )}
            {currentStep === 'summary' && (
              <SummaryStep
                serviceName={integration.name} serviceLogo={integration.logo}
                sourceName={sourceName}
                projectLocation={projectLocation}
                onExplore={handleExplore}
                isConnecting={isConnecting}
              />
            )}
          </div>

          {/* ── Bottom nav bar ── */}
          <div className={styles.wizBottomBar}>
            {!isFirst && (
              <button className={styles.wizBackBtn} onClick={goPrev}>
                ← Back
              </button>
            )}
            <div className={styles.wizBottomSpacer} />
            {!isLast && (
              <button
                className={styles.wizContinueBtn}
                onClick={goNext}
                disabled={!currentStepValid}
                title={!currentStepValid ? currentStepReason : undefined}
                style={!currentStepValid ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
              >
                {getContinueLabel()}
              </button>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}