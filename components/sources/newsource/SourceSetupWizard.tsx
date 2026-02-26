// components/sources/newsource/SourceSetupWizard.tsx
// Multi-step wizard for creating a new source — Palantir Foundry style
// v3: Auto-connect credential services on "Explorar" click
//     - For non-OAuth services: POSTs to /api/integrations/[service]/connect before completing
//     - Step 3 validation respects displayOptions.show (conditional fields)
//     - Shows connecting state on Explore button
//
// v2: Step validation — Continue button disabled when step is incomplete

'use client';

import React, { useState, useCallback, useMemo } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import { ArrowLeftIcon } from '@/components/sources/Icons';
import { IntegrationRegistry } from '@/app/dashboard/integraciones/lib/registry';
import type { IntegrationDefinition } from '@/app/dashboard/integraciones/lib/registry';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { OutputFolderInfo } from './OutputFolderStep';

import OverviewStep from './OverviewStep';
import NameLocationStep from './NameLocationStep';
import ConnectionDetailsStep from './ConnectionDetailsStep';
import OutputFolderStep from './OutputFolderStep';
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
  outputFolder: string | null;
  projectLocation?: LocationSelection | null;
  outputFolderInfo?: OutputFolderInfo | null;
  credentialId?: string | null; // 🆕 v3: returned from connect endpoint
}

// ============================================================================
// STEPS
// ============================================================================

const STEPS = [
  { id: 'overview', label: 'Overview', number: 1 },
  { id: 'name', label: 'Nombre y ubicación', number: 2 },
  { id: 'connection', label: 'Connection details', number: 3 },
  { id: 'output', label: 'Output folder', number: 4 },
  { id: 'summary', label: 'Summary', number: 5 },
] as const;

type StepId = typeof STEPS[number]['id'];

// OAuth services — these save credentials via redirect flow, not via connect endpoint
const OAUTH_SERVICES = new Set([
  'gmail', 'slack', 'microsoft', 'calendar', 'drive', 'meta', 'notion', 'box', 'shopify',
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
  const [outputFolderInfo, setOutputFolderInfo] = useState<OutputFolderInfo | null>(null);

  // 🆕 v3: connecting state for the Explore button
  const [isConnecting, setIsConnecting] = useState(false);

  const outputFolder = outputFolderInfo?.folderPath || null;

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
            if (state.outputFolderInfo) setOutputFolderInfo(state.outputFolderInfo);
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
        outputFolderInfo,
      }));
    } catch {}
  }, [integration.id, sourceName, credentials, projectLocation, outputFolderInfo]);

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

    // Step 4: Output folder
    const step4Valid = !!outputFolderInfo;
    const step4Reason = !outputFolderInfo ? 'Configura una carpeta de salida' : '';

    return {
      overview: { valid: true, reason: '' },
      name: { valid: step2Valid, reason: step2Reason },
      connection: { valid: step3Valid, reason: step3Reason },
      output: { valid: step4Valid, reason: step4Reason },
      summary: { valid: true, reason: '' },
    };
  }, [sourceName, projectLocation, oauthConnected, isOAuth, integration.id, integration.name, credentials, outputFolderInfo]);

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
    // For OAuth services, credentials are already saved via the redirect flow
    if (isOAuth) {
      onComplete({
        integrationId: integration.id,
        sourceName,
        credentials,
        outputFolder,
        projectLocation,
        outputFolderInfo,
      });
      return;
    }

    // For credential services: POST to connect endpoint to test + encrypt + save
    setIsConnecting(true);
    try {
      const connectPath = integration.connectPath || `/api/integrations/${integration.id}/connect`;

      const response = await fetch(connectPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, credentials }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Failed to connect');
      }

      // Success — pass credentialId to parent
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
        outputFolder,
        projectLocation,
        outputFolderInfo,
        credentialId: data.credentialId || null,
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
  }, [isOAuth, integration, sourceName, credentials, outputFolder, projectLocation, outputFolderInfo, userId, onComplete]);

  const getContinueLabel = () => {
    switch (currentStep) {
      case 'name': return 'Save and continue →';
      case 'connection': return 'Save and continue →';
      case 'output': return 'Save and continue →';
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
              <Image src={integration.logo} alt={integration.name} fill style={{ objectFit: 'contain' }} />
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
            {currentStep === 'output' && (
              <OutputFolderStep
                serviceName={integration.name} sourceName={sourceName}
                userId={userId} projectLocation={projectLocation}
                outputFolder={outputFolderInfo} onOutputFolderChange={setOutputFolderInfo}
              />
            )}
            {currentStep === 'summary' && (
              <SummaryStep
                serviceName={integration.name} serviceLogo={integration.logo}
                sourceName={sourceName} outputFolder={outputFolder}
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