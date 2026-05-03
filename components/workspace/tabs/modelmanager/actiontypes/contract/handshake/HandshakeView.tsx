// ═══════════════════════════════════════════════════════════════════
// contract/handshake/HandshakeView.tsx — Fase 5.11
//
// Cierre del loop persistence. El componente orquesta dos modos:
//
//   draft   → editor (HandshakePanel) + validation server-side debounced
//             + Sign button con loading/error states
//   signed  → vista read-only del handshake firmado (hash, version,
//             audit) + Fork-as-draft para volver a editar
//
// El `signedAs` flag del HandshakeDraftValue es el discriminador.
// Toda la lógica pura vive en HandshakeView.helpers.ts; este file
// solo orquesta efectos (fetch, debounce, AbortController).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, GitBranch, Loader2, Lock, ShieldAlert } from 'lucide-react';
import s from './HandshakeView.module.css';
import HandshakePanel, {
  type HandshakePanelBody,
  type OtPropertyView,
} from './HandshakePanel';
import { getActionProfile, validateHandshake } from './actionProfile';
import {
  signHandshakeApi,
  validateHandshakeApi,
  type SignHandshakeResponse,
} from '@/lib/handshake/ui/api';
import {
  aggregateIssues,
  applySignedFlag,
  countIssuesBySeverity,
  forkAsDraft,
  formatSignedAt,
  hasBlockingIssue,
  shortHandshakeHash,
  toHandshakeDraft,
  viewModeOf,
} from './HandshakeView.helpers';
import {
  detectSchemaDrift,
  extractServiceFieldsFromSnapshot,
  unionServiceFields,
} from './HandshakeView.drift';
import { tryGetUIAdapter } from '@/lib/handshake/ui/adapters/registry';
import {
  effectivePolicies,
  CONFLICT_RESOLUTION_LABELS,
  ON_MISSING_REQUIRED_LABELS,
  ON_TYPE_MISMATCH_LABELS,
} from './editor/PoliciesEditor.helpers';
import type {
  HandshakeDraftValue,
  HandshakePolicies,
  HandshakeValidationError,
  HandshakeValidationIssue,
  Identity,
} from './types';

const VALIDATE_DEBOUNCE_MS = 500;

// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────

export interface HandshakeViewProps {
  value:    HandshakeDraftValue;
  onChange: (next: HandshakeDraftValue) => void;
  otProperties:     OtPropertyView[];
  primaryKeyColumn: string | null;
  /** Notified after a successful sign — caller may want to refresh state. */
  onSigned?: (response: SignHandshakeResponse) => void;
}

export default function HandshakeView({
  value, onChange, otProperties, primaryKeyColumn, onSigned,
}: HandshakeViewProps) {
  const mode = viewModeOf(value);

  return (
    <section className={s.root} aria-label="Handshake contract">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={mode}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          {mode === 'signed' ? (
            <SignedHandshakeReadOnly
              value={value}
              onForkAsDraft={() => onChange(forkAsDraft(value))}
            />
          ) : (
            <DraftHandshakeEditor
              value={value}
              onChange={onChange}
              otProperties={otProperties}
              primaryKeyColumn={primaryKeyColumn}
              onSigned={onSigned}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </section>
  );
}

// ════════════════════════════════════════════════════════════════════
// DRAFT MODE — editor + validate (debounced) + sign
// ════════════════════════════════════════════════════════════════════

function DraftHandshakeEditor({
  value, onChange, otProperties, primaryKeyColumn, onSigned,
}: HandshakeViewProps) {
  // ── Profile + client-side validation ────────────────────────────
  const profile = useMemo(
    () => getActionProfile(value.service, value.resource, value.operation, value.contract),
    [value.service, value.resource, value.operation, value.contract],
  );

  const clientErrors = useMemo(() => {
    const body = projectToBody(value);
    return validateHandshake(body, profile).map(legacyToIssue);
  }, [value, profile]);

  // ── Schema drift warnings (non-blocking) ────────────────────────
  const driftWarnings = useMemo(() => {
    const validServiceFields = unionServiceFields(
      extractServiceFieldsFromSnapshot(value.serviceSchemaSnapshot),
      profile.staticResponseFields,
    );
    if (validServiceFields.length === 0) return []; // no snapshot to drift against
    const validOtProperties = otProperties.map((p) => p.column_name);
    return detectSchemaDrift({
      outbound: value.outbound,
      inbound:  value.inbound,
      identity: value.identity,
      validServiceFields,
      validOtProperties,
    });
  }, [value, profile, otProperties]);

  // ── Adapter-specific validation (Fase 8.5) ──────────────────────
  // Cada UI adapter expone un `validateBody` opcional para reglas
  // service-specific que el core no conoce (e.g. DynamoDB exige
  // count(mergeKeys) == keySchema arity). Cheap + sync — corre cada
  // render. Los issues se agregan al pool con clientErrors + drift.
  const adapterIssues = useMemo(() => {
    const adapter = tryGetUIAdapter(value.service);
    if (!adapter?.validateBody) return [];
    return adapter.validateBody(toHandshakeDraft(value));
  }, [value]);

  // ── Server-side validation (debounced) ──────────────────────────
  const [serverIssues, setServerIssues] = useState<HandshakeValidationIssue[]>([]);
  const [validating, setValidating] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setValidating(true);
      const result = await validateHandshakeApi(toHandshakeDraft(value), { signal: controller.signal });
      if (controller.signal.aborted) return;
      setValidating(false);
      if (result.ok) {
        setServerIssues(result.data.issues);
      }
      // Network errors surface only via Sign — validate is best-effort.
    }, VALIDATE_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value]);

  const issues = useMemo(
    () => aggregateIssues(
      [...clientErrors, ...driftWarnings, ...adapterIssues],
      serverIssues,
    ),
    [clientErrors, driftWarnings, adapterIssues, serverIssues],
  );
  const blocked = hasBlockingIssue(issues);
  const counts = countIssuesBySeverity(issues);

  // ── Sign mutation ───────────────────────────────────────────────
  const [signing, setSigning] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);
  const signControllerRef = useRef<AbortController | null>(null);

  const handleSign = useCallback(async () => {
    if (blocked || signing) return;
    setSignError(null);
    setSigning(true);

    signControllerRef.current?.abort();
    const controller = new AbortController();
    signControllerRef.current = controller;

    const result = await signHandshakeApi(toHandshakeDraft(value), { signal: controller.signal });
    if (controller.signal.aborted) return;

    setSigning(false);
    if (!result.ok) {
      setSignError(result.error || 'Sign failed.');
      // Server-side issues take priority over local cache for Sign feedback.
      if (result.issues && result.issues.length > 0) setServerIssues(result.issues);
      return;
    }
    onChange(applySignedFlag(value, result.data));
    onSigned?.(result.data);
  }, [blocked, signing, value, onChange, onSigned]);

  useEffect(() => () => signControllerRef.current?.abort(), []);

  // ── Panel adapter (HandshakePanel edits a body slice) ───────────
  const panelValue = useMemo(() => projectToBody(value), [value]);
  const handlePanelChange = useCallback((next: HandshakePanelBody) => {
    onChange(mergeFromBody(value, next));
  }, [value, onChange]);

  return (
    <div aria-busy={signing} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <ModeBar
        mode="draft"
        right={
          <SignControls
            disabled={blocked}
            signing={signing}
            validating={validating}
            errorCount={counts.errors}
            warningCount={counts.warnings}
            onSign={handleSign}
          />
        }
      />

      <HandshakePanel
        service={value.service}
        resource={value.resource}
        operation={value.operation}
        contract={value.contract}
        otProperties={otProperties}
        primaryKeyColumn={primaryKeyColumn}
        serviceSchemaSnapshot={value.serviceSchemaSnapshot}
        value={panelValue}
        onChange={handlePanelChange}
      />

      {signError && (
        <div className={s.signError} role="alert" aria-live="assertive">
          {signError}
        </div>
      )}

      {issues.length > 0 && <IssuesPanel issues={issues} />}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// SIGNED MODE — read-only summary + fork-as-draft
// ════════════════════════════════════════════════════════════════════

function SignedHandshakeReadOnly({
  value, onForkAsDraft,
}: {
  value: HandshakeDraftValue;
  onForkAsDraft: () => void;
}) {
  if (!value.signedAs) return null;
  const flag = value.signedAs;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <ModeBar
        mode="signed"
        right={
          <button
            type="button"
            className={`${s.btn} ${s.btnGhost}`}
            onClick={onForkAsDraft}
            aria-label="Fork as a new editable draft"
            title="Create a new editable draft from this signed contract"
          >
            <GitBranch size={13} aria-hidden="true" />
            Fork as new draft
          </button>
        }
        meta={
          <>
            <span className={s.metaItem} aria-label={`Version ${flag.versionNumber}`}>
              <Lock size={11} aria-hidden="true" />
              <strong>v{flag.versionNumber}</strong>
            </span>
            <span className={s.metaItem} title="Handshake hash (SHA-256)">
              <span className={s.hashChip} aria-label={`Hash ${flag.handshakeHash}`}>
                {shortHandshakeHash(flag.handshakeHash)}
              </span>
            </span>
            <span className={s.metaItem}>{formatSignedAt(flag.signedAt)}</span>
          </>
        }
      />

      <div className={s.readOnly} role="region" aria-label="Signed handshake summary">
        <ReadOnlyEnvelope value={value} />
        <ReadOnlyIdentity identity={value.identity} />
        <ReadOnlyOutbound bindings={value.outbound} />
        <ReadOnlyInbound bindings={value.inbound} />
        <ReadOnlyPolicies policies={value.policies} />
      </div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// Mode bar — top chrome that shows draft|signed status
// ──────────────────────────────────────────────────────────────────

function ModeBar({
  mode, meta, right,
}: {
  mode: 'draft' | 'signed';
  meta?: React.ReactNode;
  right: React.ReactNode;
}) {
  const isDraft = mode === 'draft';
  return (
    <div className={`${s.modeBar} ${isDraft ? s.modeBarDraft : s.modeBarSigned}`}>
      <div className={s.modeBarLeft}>
        <span className={`${s.modeLabel} ${isDraft ? s.modeLabelDraft : s.modeLabelSigned}`}>
          {isDraft ? 'Draft' : 'Signed'}
        </span>
        {meta}
      </div>
      <div className={s.modeBarRight}>{right}</div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// Sign controls — Sign button + counters
// ──────────────────────────────────────────────────────────────────

function SignControls({
  disabled, signing, validating, errorCount, warningCount, onSign,
}: {
  disabled:     boolean;
  signing:      boolean;
  validating:   boolean;
  errorCount:   number;
  warningCount: number;
  onSign:       () => void;
}) {
  const buttonLabel =
    signing  ? 'Signing in progress, please wait' :
    disabled ? 'Sign contract is disabled — fix validation errors first' :
               'Sign contract';

  return (
    <>
      {(errorCount > 0 || warningCount > 0) && (
        <span
          className={s.metaItem}
          aria-label={
            `${errorCount} error${errorCount === 1 ? '' : 's'}` +
            (warningCount > 0 ? `, ${warningCount} warning${warningCount === 1 ? '' : 's'}` : '')
          }
        >
          {errorCount > 0 && (
            <>
              <ShieldAlert size={11} color="#b3261e" aria-hidden="true" />
              <strong>{errorCount}</strong>
            </>
          )}
          {warningCount > 0 && (
            <>
              <span style={{ marginLeft: 4 }} aria-hidden="true">·</span>
              <span>{warningCount} warn</span>
            </>
          )}
        </span>
      )}
      {validating && (
        <span
          className={s.metaItem}
          role="status"
          aria-live="polite"
        >
          <Loader2 size={11} aria-hidden="true" />
          validating…
        </span>
      )}
      <button
        type="button"
        className={`${s.btn} ${s.btnPrimary}`}
        disabled={disabled || signing}
        onClick={onSign}
        aria-label={buttonLabel}
        aria-busy={signing}
      >
        {signing ? <Loader2 size={13} aria-hidden="true" /> : <CheckCircle2 size={13} aria-hidden="true" />}
        {signing ? 'Signing…' : 'Sign contract'}
      </button>
    </>
  );
}

// ──────────────────────────────────────────────────────────────────
// Issues panel
// ──────────────────────────────────────────────────────────────────

function IssuesPanel({ issues }: { issues: HandshakeValidationIssue[] }) {
  const hasErrors = issues.some((i) => i.severity === 'error');
  return (
    <div
      className={s.issuesPanel}
      role={hasErrors ? 'alert' : 'status'}
      aria-live={hasErrors ? 'assertive' : 'polite'}
      aria-label="Handshake validation results"
    >
      <div className={s.issuesHeader}>Validation</div>
      {issues.map((iss, i) => (
        <div key={i} className={s.issueLine}>
          <span className={`${s.issueSeverity} ${
            iss.severity === 'error' ? s.severityError : s.severityWarning
          }`}>
            {iss.severity}
          </span>
          {iss.path && iss.path !== '$' && (
            <span className={s.issuePath}>{iss.path}</span>
          )}
          <span className={s.issueMessage}>{iss.message}</span>
        </div>
      ))}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// Read-only renders — signed mode
// ════════════════════════════════════════════════════════════════════

function ReadOnlyEnvelope({ value }: { value: HandshakeDraftValue }) {
  return (
    <div className={s.section}>
      <div className={s.sectionHeader}>
        <span className={s.sectionTitle}>Envelope</span>
      </div>
      <div className={s.kv}>
        <span className={s.kvKey}>Service</span>     <span className={s.kvVal}>{value.service}</span>
        <span className={s.kvKey}>Resource</span>    <span className={s.kvVal}>{value.resource}</span>
        <span className={s.kvKey}>Operation</span>   <span className={s.kvVal}>{value.operation}</span>
        <span className={s.kvKey}>Contract</span>    <span className={s.kvVal}>{value.contract}</span>
        <span className={s.kvKey}>Object Type</span> <span className={s.kvVal}>{value.objectTypeId}</span>
      </div>
    </div>
  );
}

function ReadOnlyIdentity({ identity }: { identity: Identity }) {
  return (
    <div className={s.section}>
      <div className={s.sectionHeader}><span className={s.sectionTitle}>Identity</span></div>
      <div className={s.kv}>
        <span className={s.kvKey}>Kind</span>
        <span className={s.kvVal}>{identity.kind}</span>
        {identity.kind === 'externalId' && (
          <>
            <span className={s.kvKey}>OT property</span>
            <span className={s.kvVal}>{identity.otProperty}</span>
            <span className={s.kvKey}>Service field</span>
            <span className={s.kvVal}>{identity.serviceField}</span>
          </>
        )}
        {identity.kind === 'fieldMatch' && (
          <>
            <span className={s.kvKey}>Merge keys</span>
            <span className={s.kvVal}>{identity.mergeKeys.length} field{identity.mergeKeys.length === 1 ? '' : 's'}</span>
          </>
        )}
        {identity.kind === 'compound' && (
          <>
            <span className={s.kvKey}>Expression</span>
            <span className={s.kvVal}>{identity.expression}</span>
          </>
        )}
      </div>
    </div>
  );
}

function ReadOnlyOutbound({ bindings }: { bindings: HandshakeDraftValue['outbound'] }) {
  if (bindings.length === 0) {
    return (
      <div className={s.section}>
        <div className={s.sectionHeader}><span className={s.sectionTitle}>Outbound</span></div>
        <span className={s.sectionEmpty}>No outbound bindings.</span>
      </div>
    );
  }
  return (
    <div className={s.section}>
      <div className={s.sectionHeader}><span className={s.sectionTitle}>Outbound</span></div>
      <div className={s.bindings}>
        {bindings.map((b, i) => (
          <div key={b.id ?? i} className={s.bindingRow}>
            <span className={s.bindingTag}>{describeSource(b.source)}</span>
            <span className={s.bindingArrow}>→</span>
            <span className={s.bindingTag}>{b.serviceField}</span>
            {b.required ? <span className={s.requiredTag}>required</span> : <span />}
          </div>
        ))}
      </div>
    </div>
  );
}

function ReadOnlyInbound({ bindings }: { bindings: HandshakeDraftValue['inbound'] }) {
  if (bindings.length === 0) {
    return (
      <div className={s.section}>
        <div className={s.sectionHeader}><span className={s.sectionTitle}>Inbound</span></div>
        <span className={s.sectionEmpty}>No inbound bindings.</span>
      </div>
    );
  }
  return (
    <div className={s.section}>
      <div className={s.sectionHeader}><span className={s.sectionTitle}>Inbound</span></div>
      <div className={s.bindings}>
        {bindings.map((b, i) => (
          <div key={b.id ?? i} className={s.bindingRow}>
            <span className={s.bindingTag}>{b.serviceField}</span>
            <span className={s.bindingArrow}>→</span>
            <span className={s.bindingTag}>{b.otProperty}</span>
            <span className={s.bindingTag}>{b.otDataType}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ReadOnlyPolicies({ policies }: { policies: HandshakePolicies }) {
  const eff = effectivePolicies(policies);
  return (
    <div className={s.section}>
      <div className={s.sectionHeader}><span className={s.sectionTitle}>Policies</span></div>
      <div className={s.kv}>
        <span className={s.kvKey}>Conflict resolution</span>
        <span className={s.kvVal}>{CONFLICT_RESOLUTION_LABELS[eff.conflictResolution]}</span>
        <span className={s.kvKey}>On missing required</span>
        <span className={s.kvVal}>{ON_MISSING_REQUIRED_LABELS[eff.onMissingRequired]}</span>
        <span className={s.kvKey}>On type mismatch</span>
        <span className={s.kvVal}>{ON_TYPE_MISMATCH_LABELS[eff.onTypeMismatch]}</span>
      </div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// Adapters between HandshakeDraftValue and the panel body slice
// ──────────────────────────────────────────────────────────────────

function projectToBody(value: HandshakeDraftValue): HandshakePanelBody {
  return {
    identity: value.identity,
    outbound: value.outbound,
    inbound:  value.inbound,
    policies: value.policies,
  };
}

function mergeFromBody(
  current: HandshakeDraftValue,
  next:    HandshakePanelBody,
): HandshakeDraftValue {
  return {
    ...current,
    identity: next.identity ?? { kind: 'none' },
    outbound: next.outbound,
    inbound:  next.inbound,
    policies: next.policies ?? current.policies,
  };
}

// ──────────────────────────────────────────────────────────────────
// Local helpers
// ──────────────────────────────────────────────────────────────────

function legacyToIssue(err: HandshakeValidationError): HandshakeValidationIssue {
  return {
    severity: 'error',
    path: `$.${err.section}`,
    code: 'invalid_identity',
    message: err.message,
  };
}

function describeSource(source: HandshakeDraftValue['outbound'][number]['source']): string {
  switch (source.kind) {
    case 'property':   return `ot.${source.otProperty}`;
    case 'static':     return `static:${source.literalType}`;
    case 'contextual': return `${source.token}`;
    case 'transform':  return `${source.fn}(…)`;
    case 'computed':   return `computed`;
    case 'lookup':     return `lookup ${source.fromObjectType}`;
  }
}
