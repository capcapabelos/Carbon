// components/sources/newsource/SourceSetupWizard.tsx
// Multi-step wizard for creating a new source — Palantir Foundry style
// Left sidebar with numbered steps + right content area + bottom nav buttons

'use client';

import React, { useState, useCallback } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import { ArrowLeftIcon } from '@/components/sources/Icons';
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
}

// ============================================================================
// STEP DEFINITIONS
// ============================================================================

const STEPS = [
  { id: 'overview', label: 'Overview', number: 1 },
  { id: 'name', label: 'Nombre y ubicación', number: 2 },
  { id: 'connection', label: 'Connection details', number: 3 },
  { id: 'output', label: 'Output folder', number: 4 },
  { id: 'summary', label: 'Summary', number: 5 },
] as const;

type StepId = typeof STEPS[number]['id'];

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
  // ── Get userId from Clerk if not provided as prop ──
  const { user } = useUser();
  const userId = userIdProp || user?.id || '';

  const [currentStep, setCurrentStep] = useState<StepId>(
    (resumeStep as StepId) || 'overview'
  );
  const [sourceName, setSourceName] = useState(
    `${integration.name} - ${new Date().toISOString().slice(0, 19)}Z`
  );
  const [credentials, setCredentials] = useState<Record<string, any>>({});

  // ── Real project location state ──
  const [projectLocation, setProjectLocation] = useState<LocationSelection | null>(null);
  const [outputFolderInfo, setOutputFolderInfo] = useState<OutputFolderInfo | null>(null);

  // Legacy string path for backward compat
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

  const handleExplore = useCallback(() => {
    onComplete({
      integrationId: integration.id,
      sourceName,
      credentials,
      outputFolder,
      projectLocation,
      outputFolderInfo,
    });
  }, [integration.id, sourceName, credentials, outputFolder, projectLocation, outputFolderInfo, onComplete]);

  const getContinueLabel = () => {
    switch (currentStep) {
      case 'name': return 'Crear source y continuar →';
      case 'connection': return 'Guardar y continuar →';
      default: return 'Continuar →';
    }
  };

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div className={styles.wizContainer}>
      {/* ── TOP BREADCRUMB BAR (hidden when parent provides nav) ── */}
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
              <Image
                src={integration.logo}
                alt={integration.name}
                fill
                style={{ objectFit: 'contain' }}
              />
            </div>
            <div className={styles.wizSidebarMeta}>
              <span className={styles.wizSidebarName}>
                {sourceName || 'Untitled'}
              </span>
              <span className={styles.wizSidebarType}>{integration.name}</span>
            </div>
          </div>

          <nav className={styles.wizStepNav}>
            {STEPS.map((step, idx) => {
              const isCurrent = step.id === currentStep;
              const isCompleted = idx < currentIndex;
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
                  <span className={styles.wizStepNavNumber}>{step.number}</span>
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
            <button className={styles.wizSidebarHelpBtn} disabled>
              Abrir ↗
            </button>
          </div>
        </aside>

        {/* ── RIGHT CONTENT ── */}
        <main className={styles.wizMain}>
          <div className={styles.wizMainInner}>
            {currentStep === 'overview' && (
              <OverviewStep
                serviceName={integration.name}
                serviceLogo={integration.logo}
              />
            )}
            {currentStep === 'name' && (
              <NameLocationStep
                serviceName={integration.name}
                sourceName={sourceName}
                onSourceNameChange={setSourceName}
                userId={userId}
                selectedLocation={projectLocation}
                onLocationChange={setProjectLocation}
              />
            )}
            {currentStep === 'connection' && (
              <ConnectionDetailsStep
                integrationId={integration.id}
                serviceName={integration.name}
                credentials={credentials}
                onCredentialChange={handleCredentialChange}
                userId={userId}
                onOAuthInitiate={handleOAuthInitiate}
                oauthConnected={oauthConnected}
              />
            )}
            {currentStep === 'output' && (
              <OutputFolderStep
                serviceName={integration.name}
                sourceName={sourceName}
                userId={userId}
                projectLocation={projectLocation}
                outputFolder={outputFolderInfo}
                onOutputFolderChange={setOutputFolderInfo}
              />
            )}
            {currentStep === 'summary' && (
              <SummaryStep
                serviceName={integration.name}
                serviceLogo={integration.logo}
                sourceName={sourceName}
                outputFolder={outputFolder}
                onExplore={handleExplore}
              />
            )}
          </div>

          {/* ── Bottom nav bar ── */}
          <div className={styles.wizBottomBar}>
            {!isFirst && (
              <button className={styles.wizBackBtn} onClick={goPrev}>
                Atrás
              </button>
            )}
            <div className={styles.wizBottomSpacer} />
            {!isLast && (
              <button className={styles.wizContinueBtn} onClick={goNext}>
                {getContinueLabel()}
              </button>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}