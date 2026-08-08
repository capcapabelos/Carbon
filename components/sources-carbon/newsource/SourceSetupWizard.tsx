// components/sources-carbon/newsource/SourceSetupWizard.tsx
// Versión Carbon de components/sources/newsource/SourceSetupWizard.tsx —
// mismo contrato de props (drop-in) y EXACTAMENTE la misma orquestación
// (validación por paso, flujo OAuth, test de conexión, POST al endpoint de
// connect, restauración desde sessionStorage) — sólo cambia la presentación:
// el nav de pasos pasa a ser un `ProgressIndicator` vertical nativo de
// Carbon en vez de una lista de botones a mano.
//
'use client';

import { useState, useCallback, useMemo, useEffect } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import {
  Button,
  IconButton,
  ProgressIndicator,
  ProgressStep,
  Modal,
} from '@carbon/react';
import { ArrowLeft, ArrowRight } from '@carbon/icons-react';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import type { IntegrationDefinition } from '@/app/(app)/[slug]/integraciones/lib/registry';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { WarehouseDestination } from './WarehouseDestinationCard';
import type { EgressPolicy } from './NetworkConnectivityCard';

import OverviewStep from './OverviewStep';
import NameLocationStep from './NameLocationStep';
import ConnectionDetailsStep from './ConnectionDetailsStep';
import SummaryStep from './SummaryStep';
import styles from './wizard.module.css';

interface SourceSetupWizardProps {
  integration: IntegrationDefinition;
  onBack: () => void;
  onComplete: (config: SourceConfig) => void;
  userId?: string;
  oauthConnected?: boolean;
  resumeStep?: string;
  hideHeader?: boolean;
  onSourceNameChange?: (name: string) => void;
}

export interface SourceConfig {
  integrationId: string;
  sourceName: string;
  credentials: Record<string, any>;
  projectLocation?: LocationSelection | null;
  warehouseDestination?: WarehouseDestination | null;
  egressPolicies?: EgressPolicy[];
  credentialId?: string | null;
  sourceFileId?: string | null;
}

const STEPS = [
  { id: 'overview', label: 'Overview', number: 1 },
  { id: 'name', label: 'Nombre y ubicación', number: 2 },
  { id: 'connection', label: 'Connection details', number: 3 },
  { id: 'summary', label: 'Summary', number: 4 },
] as const;

type StepId = typeof STEPS[number]['id'];

const OAUTH_SERVICES = new Set(['microsoft', 'calendar', 'shopify']);
const TESTABLE_SERVICES = new Set(['postgresql', 'mysql', 'oracle', 'sqlserver', 'dynamodb', 'hubspot', 'excel', 'azure', 'hbase', 'snowflake', 's3', 'kafka', 'jdbc', 'restapi']);

function getVisibleRequiredFields(integrationId: string, credentials: Record<string, any>): { name: string; displayName: string }[] {
  const allFields = IntegrationRegistry.getCredentialFields(integrationId);
  const invisibleTypes = new Set(['hidden', 'notice']);
  return allFields.filter((field) => {
    if (!field.required) return false;
    if (invisibleTypes.has(field.type)) return false;
    if (field.displayOptions?.show) {
      for (const [parentField, allowedValues] of Object.entries(field.displayOptions.show)) {
        const currentValue = credentials[parentField] ?? allFields.find((f) => f.name === parentField)?.default;
        if (Array.isArray(allowedValues) && !allowedValues.includes(currentValue)) return false;
      }
    }
    return true;
  }).map((f) => ({ name: f.name, displayName: f.displayName }));
}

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

  const [currentStep, setCurrentStep] = useState<StepId>((resumeStep as StepId) || 'overview');
  const [sourceName, setSourceName] = useState(`${integration.name} - ${new Date().toISOString().slice(0, 19)}Z`);

  useEffect(() => {
    onSourceNameChange?.(sourceName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceName]);

  const [credentials, setCredentials] = useState<Record<string, any>>({});
  const [projectLocation, setProjectLocation] = useState<LocationSelection | null>(null);
  const [warehouseDestination, setWarehouseDestination] = useState<WarehouseDestination | null>(null);
  const [egressPolicies, setEgressPolicies] = useState<EgressPolicy[]>([]);
  const [isConnecting, setIsConnecting] = useState(false);
  const [showCredWarn, setShowCredWarn] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [proceedUnverified, setProceedUnverified] = useState(false);

  useEffect(() => {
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
        integrationId: integration.id, sourceName, credentials, projectLocation, warehouseDestination, egressPolicies,
      }));
    } catch {}
  }, [integration.id, sourceName, credentials, projectLocation, warehouseDestination, egressPolicies]);

  const currentIndex = STEPS.findIndex((s) => s.id === currentStep);
  const isFirst = currentIndex === 0;
  const isLast = currentIndex === STEPS.length - 1;
  const isOAuth = OAUTH_SERVICES.has(integration.id);

  const stepValidation = useMemo(() => {
    const nameValid = !!sourceName.trim();
    const locationValid = !!projectLocation;
    const warehouseValid = !!(warehouseDestination?.catalogId && warehouseDestination?.schemaId);
    const step2Valid = nameValid && locationValid && warehouseValid;
    const step2Reason = !nameValid ? 'Ingresa un nombre para el source'
      : !locationValid ? 'Selecciona una ubicación en Project & Files'
      : !warehouseValid ? 'Elige el destino en el Warehouse (catalog y schema)' : '';

    let step3Valid = true;
    let step3Reason = '';
    if (isOAuth) {
      step3Valid = !!oauthConnected;
      step3Reason = !oauthConnected ? `Conecta ${integration.name} via OAuth` : '';
    } else if (integration.id === 'jdbc') {
      const url = String(credentials.url ?? '').trim();
      const driverClass = String(credentials.driverClass ?? '').trim();
      const driverCount = Array.isArray(credentials.jdbcDrivers) ? credentials.jdbcDrivers.length : 0;
      const missing: string[] = [];
      if (!url) missing.push('URL');
      if (!driverClass) missing.push('Driver class');
      if (driverCount === 0) missing.push('Drivers');
      if (missing.length > 0) { step3Valid = false; step3Reason = `Completa: ${missing.join(', ')}`; }
    } else if (integration.id === 'restapi') {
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
      secrets.forEach((s, i) => {
        const nameSet = !!String(s?.name ?? '').trim();
        const valueSet = !!String(s?.value ?? '').trim();
        if (!nameSet) missing.push(`nombre de secret ${i + 1}`);
        else if (!valueSet) missing.push(`valor de "${String(s.name).trim()}"`);
      });
      if (missing.length > 0) { step3Valid = false; step3Reason = `Completa: ${missing.join(', ')}`; }
    } else if (integration.id === 's3') {
      const bucket = String(credentials.url ?? '').replace(/^s3a?:\/\//i, '').replace(/^\/+/, '').split('/')[0].trim();
      const method = credentials.authMethod || 'none';
      const missing: string[] = [];
      if (!bucket) missing.push('URL del bucket');
      if (method === 'accessKey') {
        if (!String(credentials.accessKeyId ?? '').trim()) missing.push('Access key ID');
        if (!String(credentials.secretAccessKey ?? '').trim()) missing.push('Secret access key');
      }
      if (missing.length > 0) { step3Valid = false; step3Reason = `Completa: ${missing.join(', ')}`; }
    } else {
      const visibleRequired = getVisibleRequiredFields(integration.id, credentials);
      const missingFields = visibleRequired.filter((f) => {
        const val = credentials[f.name];
        return val === undefined || val === null || val === '';
      });
      if (missingFields.length > 0) { step3Valid = false; step3Reason = `Completa: ${missingFields.map((f) => f.displayName).join(', ')}`; }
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

  const goNext = useCallback(() => { if (currentIndex < STEPS.length - 1) setCurrentStep(STEPS[currentIndex + 1].id); }, [currentIndex]);
  const canBypassCreds = currentStep === 'connection' && !isOAuth;

  const buildEffectiveCredentials = useCallback((): Record<string, any> => {
    const withDefaults: Record<string, any> = {};
    for (const f of IntegrationRegistry.getCredentialFields(integration.id)) {
      if (f.default !== undefined) withDefaults[f.name] = f.default;
    }
    return { ...withDefaults, ...credentials };
  }, [integration.id, credentials]);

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
      if (resp.ok && data?.success) { setProceedUnverified(false); goNext(); }
      else { setShowCredWarn(true); }
    } catch {
      setShowCredWarn(true);
    } finally {
      setTestingConn(false);
    }
  }, [canBypassCreds, currentStepValid, goNext, integration.id, buildEffectiveCredentials]);

  const goPrev = useCallback(() => { if (currentIndex > 0) setCurrentStep(STEPS[currentIndex - 1].id); }, [currentIndex]);
  const goToStep = useCallback((stepId: StepId) => setCurrentStep(stepId), []);

  const handleCredentialChange = useCallback((field: string, value: any) => {
    setCredentials((prev) => ({ ...prev, [field]: value }));
    setProceedUnverified(false);
  }, []);

  const handleExplore = useCallback(async () => {
    if (isOAuth) {
      onComplete({ integrationId: integration.id, sourceName, credentials, projectLocation, warehouseDestination, egressPolicies });
      return;
    }
    const allowUnverified = proceedUnverified;
    const effectiveCredentials = buildEffectiveCredentials();
    setIsConnecting(true);
    try {
      const connectPath = integration.connectPath || `/api/integrations/${integration.id}/connect`;
      const response = await fetch(connectPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId, credentials: effectiveCredentials, sourceName,
          projectId: projectLocation?.projectId || null,
          parentFolderId: projectLocation?.folderId || null,
          folderPath: projectLocation?.folderPath || null,
          projectName: projectLocation?.projectName || null,
          warehouseCatalogId: warehouseDestination?.catalogId || null,
          warehouseSchemaId: warehouseDestination?.schemaId || null,
          warehouseCatalogName: warehouseDestination?.catalogName || null,
          warehouseSchemaName: warehouseDestination?.schemaName || null,
          egressPolicyIds: egressPolicies.map((p) => p.id),
          allowUnverified,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'Failed to connect');

      toast.success(data.unverified ? `${integration.name} source created` : `${integration.name} conectado`, {
        description: data.unverified
          ? 'Saved without valid credentials. Add them in Connection settings to preview data.'
          : data.discovery === 'dispatched' ? 'Discovery job iniciado. Los datos se importarán automáticamente.' : 'Credenciales guardadas correctamente.',
        duration: 4000,
      });

      onComplete({
        integrationId: integration.id, sourceName, credentials: effectiveCredentials, projectLocation, warehouseDestination, egressPolicies,
        credentialId: data.credentialId || null, sourceFileId: data.sourceFileId || null,
      });
    } catch (err: any) {
      console.error('[SourceSetupWizard/Carbon] Connect error:', err);
      toast.error(`Error al conectar ${integration.name}`, { description: err.message || 'Verifica tus credenciales e intenta de nuevo.', duration: 8000 });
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

  return (
    <div className={styles.wizContainer}>
      {!hideHeader && (
        <div className={styles.wizHeader}>
          <IconButton kind="ghost" size="sm" label="Back" onClick={onBack}>
            <ArrowLeft size={16} />
          </IconButton>
          <div className={styles.wizBreadcrumb}>
            <span>Ingestion Pipeline</span>
            <span className={styles.wizBreadcrumbSep}>›</span>
            <span className={styles.wizBreadcrumbCurrent}>New Source</span>
          </div>
        </div>
      )}

      <div className={styles.wizBody}>
        <aside className={styles.wizSidebar}>
          <Button kind="ghost" size="sm" renderIcon={ArrowLeft} onClick={onBack} className={styles.wizSidebarBack}>
            Atrás
          </Button>

          <div className={styles.wizSidebarIdentity}>
            <div className={styles.wizSidebarLogo}>
              <Image src={integration.logo} alt={integration.name} fill style={{ objectFit: 'contain', transform: integration.id === 'azure' ? 'scale(1.8)' : undefined }} />
            </div>
            <div className={styles.wizSidebarMeta}>
              <span className={styles.wizSidebarName}>{sourceName || 'Untitled'}</span>
              <span className={styles.wizSidebarType}>{integration.name}</span>
            </div>
          </div>

          <ProgressIndicator vertical currentIndex={currentIndex} onChange={(idx) => goToStep(STEPS[idx].id)} className={styles.wizProgress}>
            {STEPS.map((step, idx) => {
              const isCompleted = idx < currentIndex;
              const validation = stepValidation[step.id as StepId];
              return (
                <ProgressStep
                  key={step.id}
                  label={step.label}
                  complete={isCompleted && validation?.valid}
                  current={step.id === currentStep}
                  invalid={isCompleted && !validation?.valid}
                />
              );
            })}
          </ProgressIndicator>

          <div className={styles.wizSidebarHelp}>
            <span className={styles.wizSidebarHelpTitle}>¿Necesitas ayuda?</span>
            <p className={styles.wizSidebarHelpDesc}>Consulta la documentación de Source setup</p>
            <Button
              kind="ghost"
              size="sm"
              onClick={() => window.dispatchEvent(new CustomEvent('node:open-ciro'))}
            >
              Ask Dob
            </Button>
          </div>
        </aside>

        <main className={styles.wizMain}>
          <div className={styles.wizMainInner}>
            {currentStep === 'overview' && <OverviewStep serviceName={integration.name} serviceLogo={integration.logo} />}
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

          <div className={styles.wizBottomBar}>
            {!isFirst && <Button kind="ghost" size="md" renderIcon={ArrowLeft} onClick={goPrev}>Back</Button>}
            <div className={styles.wizBottomSpacer} />
            {!isLast && (
              <Button
                kind="primary"
                size="md"
                renderIcon={ArrowRight}
                onClick={handleContinue}
                disabled={testingConn || (!currentStepValid && !canBypassCreds)}
                title={!currentStepValid && !canBypassCreds ? currentStepReason : undefined}
              >
                {testingConn ? 'Verificando conexión…' : getContinueLabel()}
              </Button>
            )}
          </div>
        </main>
      </div>

      <Modal
        open={showCredWarn}
        modalHeading="¿Continuar sin credenciales válidas?"
        primaryButtonText="Continue without adding"
        secondaryButtonText="Cancel"
        onRequestClose={() => setShowCredWarn(false)}
        onSecondarySubmit={() => setShowCredWarn(false)}
        onRequestSubmit={() => { setShowCredWarn(false); setProceedUnverified(true); goNext(); }}
      >
        <p>
           Necesitas credenciales válidas para conectarse a tu source. Continuar sin ellas creará el source
          <strong> sin verificar</strong> — no vas a poder previsualizar sus datos hasta que las agregues.
        </p>
      </Modal>
    </div>
  );
}
