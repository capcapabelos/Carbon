// ═══════════════════════════════════════════════════════════════════
// contract/handshake/DiscoveryStep.tsx — Fase 6.3
//
// Step 2 del wizard: el usuario pickea base+table (Airtable) o
// equivalente (channel en Slack…) y dispara la discovery del schema.
// El resultado popula el `serviceSchemaSnapshot` del handshake draft.
//
// Modes (drived por DiscoveryStep.helpers):
//
//   no-adapter         — service no registrado en el UI registry
//   no-credential      — adapter OK, falta credentialId
//   awaiting-locators  — credentialId OK, falta resolver locators
//   ready              — todo listo, esperando click "Discover"
//   discovering        — request en flight (loading)
//   error              — último intento falló (error inline + retry)
//   success            — snapshot poblado (modo colapsado + Re-discover)
//
// Service-agnostic. No conoce a Airtable. La lógica de plug-in vive
// en `adapter.locators` que el ServiceLocatorPicker consume.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Database, Loader2, RotateCcw, Sparkles } from 'lucide-react';
import s from './DiscoveryStep.module.css';
import ServiceLocatorPicker from './editor/widgets/ServiceLocatorPicker';
import { tryGetUIAdapter } from '@/lib/handshake/ui/adapters/registry';
import { discoverSchemaApi } from '@/lib/handshake/ui/api';
import {
  describeMode,
  isReadyToDiscover,
  listMissingLocators,
  resolveDiscoveryMode,
  summarizeSnapshot,
  type DiscoveryMode,
} from './DiscoveryStep.helpers';
import { formatSignedAt } from './HandshakeView.helpers';
import type { ServiceSchemaSnapshot } from '@/lib/handshake/types';
import type { AdapterDiscoveryParams } from '@/lib/handshake/adapters/types';

// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────

export interface DiscoveryStepProps {
  /** Service key (ej. 'airtable'). */
  service:      string;
  /** Credencial ya seleccionada por el usuario en otra parte del wizard. */
  credentialId: string | null;
  /** Locator params actuales (preserved across re-discovers). */
  params:       AdapterDiscoveryParams;
  /** Snapshot ya descubierto (null en primera vez). */
  snapshot:     ServiceSchemaSnapshot | null;
  /** Notifica al parent que el usuario eligió otro locator value. */
  onParamsChange:    (next: AdapterDiscoveryParams) => void;
  /** Notifica al parent que el snapshot cambió (post-discover o post-clear). */
  onSnapshotChange:  (next: ServiceSchemaSnapshot | null) => void;
}

// ──────────────────────────────────────────────────────────────────
// Component
// ──────────────────────────────────────────────────────────────────

export default function DiscoveryStep({
  service, credentialId, params, snapshot,
  onParamsChange, onSnapshotChange,
}: DiscoveryStepProps) {
  const adapter = tryGetUIAdapter(service);

  const [isDiscovering, setIsDiscovering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mode: DiscoveryMode = resolveDiscoveryMode({
    adapter, credentialId, params, snapshot, isDiscovering, error,
  });
  const ready = isReadyToDiscover({
    adapter, credentialId, params, snapshot, isDiscovering, error,
  });

  // Cancela requests en flight si el componente se desmonta.
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const handleDiscover = useCallback(async () => {
    if (!ready || !credentialId) return;
    setError(null);
    setIsDiscovering(true);

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const result = await discoverSchemaApi(
      { service, credentialId, params },
      { signal: ctrl.signal },
    );
    if (ctrl.signal.aborted) return;
    setIsDiscovering(false);

    if (!result.ok) {
      setError(result.error || 'Discovery failed.');
      return;
    }
    onSnapshotChange(result.data);
  }, [ready, credentialId, service, params, onSnapshotChange]);

  const handleRediscover = useCallback(() => {
    setError(null);
    onSnapshotChange(null); // limpia snapshot — el componente vuelve a awaiting/ready
  }, [onSnapshotChange]);

  return (
    <section
      className={
        `${s.root} ` +
        (mode === 'success' ? s.rootSuccess :
         mode === 'error'   ? s.rootError   : '')
      }
      aria-label="Schema discovery"
      aria-busy={isDiscovering}
    >
      <Header
        mode={mode}
        snapshot={snapshot}
        onRediscover={handleRediscover}
      />

      {/* Body — varía según mode */}
      {mode === 'success' ? (
        <SuccessSummary snapshot={snapshot!} />
      ) : mode === 'discovering' ? (
        <LoadingSkeleton />
      ) : (
        <DraftBody
          adapter={adapter}
          credentialId={credentialId}
          params={params}
          mode={mode}
          ready={ready}
          isDiscovering={isDiscovering}
          error={error}
          onParamsChange={onParamsChange}
          onDiscover={handleDiscover}
        />
      )}
    </section>
  );
}

// ──────────────────────────────────────────────────────────────────
// Loading skeleton — placeholder rows mientras corre discoverSchema
// ──────────────────────────────────────────────────────────────────

function LoadingSkeleton() {
  return (
    <div className={s.skeleton} aria-hidden="true">
      <div className={s.skeletonRow} />
      <div className={s.skeletonRow} />
      <div className={s.skeletonRow} />
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// Header — status dot + title + (success: re-discover button)
// ──────────────────────────────────────────────────────────────────

function Header({
  mode, snapshot, onRediscover,
}: {
  mode: DiscoveryMode;
  snapshot: ServiceSchemaSnapshot | null;
  onRediscover: () => void;
}) {
  return (
    <div className={s.header}>
      <div className={s.headerLeft}>
        <span
          className={`${s.statusDot} ${
            mode === 'success'                ? s.statusDotSuccess :
            mode === 'error'                  ? s.statusDotError   :
            mode === 'discovering' || mode === 'ready' ? s.statusDotPending :
                                                s.statusDotIdle
          }`}
          aria-hidden="true"
        />
        <span className={s.title}>Schema discovery</span>
        <span className={s.message}>{describeMode(mode)}</span>
      </div>
      {mode === 'success' && snapshot && (
        <button
          type="button"
          className={`${s.btn} ${s.btnGhost}`}
          onClick={onRediscover}
          aria-label="Re-discover the service schema"
        >
          <RotateCcw size={12} aria-hidden="true" />
          Re-discover
        </button>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// Draft body — locator picker + Discover button
// ──────────────────────────────────────────────────────────────────

function DraftBody({
  adapter, credentialId, params, mode, ready, isDiscovering, error,
  onParamsChange, onDiscover,
}: {
  adapter:       ReturnType<typeof tryGetUIAdapter>;
  credentialId:  string | null;
  params:        AdapterDiscoveryParams;
  mode:          DiscoveryMode;
  ready:         boolean;
  isDiscovering: boolean;
  error:         string | null;
  onParamsChange: (next: AdapterDiscoveryParams) => void;
  onDiscover:    () => void;
}) {
  const locators = adapter?.locators ?? [];
  const missing  = listMissingLocators(adapter, params);

  return (
    <div className={s.body}>
      {/* Locators — solo cuando el adapter los expone */}
      {locators.length > 0 && (
        <div className={s.subsection}>
          <ServiceLocatorPicker
            locators={locators}
            credentialId={credentialId}
            value={params}
            onChange={onParamsChange}
          />
        </div>
      )}

      {/* Pending hint */}
      {mode === 'awaiting-locators' && missing.length > 0 && (
        <div className={s.missingHints} role="status" aria-live="polite">
          Waiting on:&nbsp;
          {missing.map((id, i) => (
            <React.Fragment key={id}>
              {i > 0 && ', '}
              <strong>{id}</strong>
            </React.Fragment>
          ))}
        </div>
      )}

      {/* Error */}
      {error && (
        <div className={s.errorBlock} role="alert" aria-live="assertive">
          {error}
        </div>
      )}

      {/* Discover button */}
      <div>
        <button
          type="button"
          className={`${s.btn} ${s.btnPrimary}`}
          disabled={!ready}
          onClick={onDiscover}
          aria-label={
            ready          ? 'Discover the service schema'
          : isDiscovering  ? 'Discovery in progress'
                           : 'Discover schema is disabled — resolve the locators first'
          }
          aria-busy={isDiscovering}
        >
          {isDiscovering ? (
            <Loader2 size={13} aria-hidden="true" />
          ) : (
            <Sparkles size={13} aria-hidden="true" />
          )}
          {isDiscovering ? 'Discovering…' : 'Discover schema'}
        </button>
      </div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// Success summary — compact view of discovered schema
// ──────────────────────────────────────────────────────────────────

function SuccessSummary({ snapshot }: { snapshot: ServiceSchemaSnapshot }) {
  const summary = summarizeSnapshot(snapshot);
  if (!summary) return null;

  return (
    <div className={s.summary}>
      <CheckCircle2 size={13} color="#198754" aria-hidden="true" />
      {summary.resourceLabel ? (
        <span className={s.resourceLabel}>{summary.resourceLabel}</span>
      ) : (
        <span className={s.resourceLabel}>Discovered</span>
      )}
      <span
        className={s.badge}
        aria-label={`${summary.fieldCount} field${summary.fieldCount === 1 ? '' : 's'}`}
      >
        <Database size={10} aria-hidden="true" />
        {summary.fieldCount} {summary.fieldCount === 1 ? 'field' : 'fields'}
      </span>
      <span className={s.badge}>{snapshot.service} {summary.version}</span>
      <span className={s.discoveredAt}>{formatSignedAt(summary.discoveredAt)}</span>
    </div>
  );
}
