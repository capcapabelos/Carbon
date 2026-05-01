// ═══════════════════════════════════════════════════════════════════
// contract/handshake/HandshakePanel.tsx
//
// El handshake declara cómo el SERVICIO se adapta al OBJECT TYPE.
// Tres secciones condicionalmente renderizadas según action profile:
//
//   IDENTITY   recordId (1 OT prop) | mergeKeys (N service fields)
//   OUTBOUND   por OT prop → service field (request)
//   INBOUND    por service field → OT prop (response)
//
// El OT es invariante. Si una OT prop no aparece en outbound, no se
// envía. Si un service field no aparece en inbound, no se captura.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Plus, X, AlertCircle } from 'lucide-react';
import { renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { useDarkMode } from '@/context/DarkModeContext';
import s from './HandshakePanel.module.css';
import { getActionProfile, validateHandshake, type ActionProfile } from './actionProfile';
import IdentityEditor from './editor/IdentityEditor';
import OutboundEditor from './editor/OutboundEditor';
import InboundEditor from './editor/InboundEditor';
import PoliciesEditor from './editor/PoliciesEditor';
import type {
  Identity,
  HandshakeDraftOutboundBinding as OutboundBinding,
  HandshakeDraftInboundBinding as InboundBinding,
  HandshakePolicies,
  ServiceSchemaSnapshot,
} from './types';
import { tryGetUIAdapter } from '@/lib/handshake/ui/adapters/registry';
import { tryGetAdapter } from '@/lib/handshake/adapters/registry';
import { extractServiceFields } from './editor/widgets/ServiceFieldPicker.helpers';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export interface OtPropertyView {
  column_name: string;
  display_name: string | null;
  data_type:   string | null;
}

/**
 * Slice editable del `HandshakeDraftValue` que este panel manipula.
 * El header (actionTypeId/workspaceId/snapshot/signedAs) vive en el
 * componente padre (`HandshakeView`); este panel solo edita el body.
 *
 * `identity` puede ser `null` durante edición temprana (kind aún no
 * elegido). Al firmar, el server-side validate rechaza `null`; el
 * UI lo defiende con `validateHandshake` antes del Sign.
 */
export interface HandshakePanelBody {
  identity:  Identity | null;
  outbound:  OutboundBinding[];
  inbound:   InboundBinding[];
  policies?: HandshakePolicies;
}

export interface HandshakePanelProps {
  service:   string;
  resource:  string;
  operation: string;
  contract:  string;

  /** Propiedades del OT al que apunta este action_type. */
  otProperties: OtPropertyView[];
  /** Columna PK del OT (para auto-derivar Identity). */
  primaryKeyColumn: string | null;

  /**
   * Snapshot del schema descubierto (Fase 6.6). Cuando está presente,
   * los editors muestran autocomplete de service fields + nativeType
   * disambiguator. Vacío/undefined → free-text fallback.
   */
  serviceSchemaSnapshot?: ServiceSchemaSnapshot | null;

  value:    HandshakePanelBody;
  onChange: (next: HandshakePanelBody) => void;
}

// ────────────────────────────────────────────────────────────────────
// Component
// ────────────────────────────────────────────────────────────────────

export default function HandshakePanel({
  service, resource, operation, contract,
  otProperties, primaryKeyColumn,
  serviceSchemaSnapshot,
  value, onChange,
}: HandshakePanelProps) {
  // Fase 6.6 — derive autocomplete fields + adapter para los pickers.
  // Service-agnostic: si el adapter no está registrado, los editors
  // caen al free-text fallback automáticamente.
  const availableServiceFields = useMemo(
    () => extractServiceFields(serviceSchemaSnapshot ?? null),
    [serviceSchemaSnapshot],
  );
  const backendAdapter = useMemo(
    () => tryGetAdapter(service) ?? undefined,
    [service],
  );
  // Reference for future use (UIAdapter slots) — keeps lookup hot.
  void tryGetUIAdapter;
  // Aplicamos la clase .dark a NUESTRO scope local. CSS Modules scopea
  // los class names — el .dark del ContractDefinitionPanel no es visible
  // aquí, así que las reglas .dark .X en HandshakePanel.module.css no
  // se activarían sin esto.
  const { darkMode } = useDarkMode();
  const rootClass = darkMode ? `${s.root} ${s.dark}` : s.root;

  const profile = useMemo(
    () => getActionProfile(service, resource, operation, contract),
    [service, resource, operation, contract],
  );

  const errors = useMemo(
    () => validateHandshake(value, profile),
    [value, profile],
  );
  const errorsBySection = useMemo(() => {
    const map: Record<string, string[]> = { identity: [], outbound: [], inbound: [] };
    for (const err of errors) map[err.section].push(err.message);
    return map;
  }, [errors]);

  // Sin nada que mostrar (governed o sin profile resuelto): mensaje vacío.
  // El wizard ya skipea governed, esto es defensivo para otros entry points.
  if (!profile.needsIdentity && !profile.hasOutbound && !profile.hasInbound) {
    return (
      <div className={rootClass}>
        <div className={s.empty}>
          This action has no semantic bridge with the Object Type.
        </div>
      </div>
    );
  }

  return (
    <div className={rootClass}>
      {profile.needsIdentity && (
        <IdentitySection
          profile={profile}
          otProperties={otProperties}
          primaryKeyColumn={primaryKeyColumn}
          outbound={value.outbound}
          identity={value.identity}
          errors={errorsBySection.identity}
          onChange={(identity) => onChange({ ...value, identity })}
        />
      )}

      {profile.hasOutbound && (
        <OutboundSection
          otProperties={otProperties}
          primaryKeyColumn={primaryKeyColumn}
          bindings={value.outbound}
          errors={errorsBySection.outbound}
          onChange={(outbound) => onChange({ ...value, outbound })}
          availableServiceFields={availableServiceFields}
          adapter={backendAdapter}
        />
      )}

      {profile.hasInbound && (
        <InboundSection
          profile={profile}
          otProperties={otProperties}
          primaryKeyColumn={primaryKeyColumn}
          bindings={value.inbound}
          errors={errorsBySection.inbound}
          onChange={(inbound) => onChange({ ...value, inbound })}
        />
      )}

      {/* Fase 5.8 — Policies siempre visible cuando hay handshake activo. */}
      <PoliciesSection
        value={value.policies}
        onChange={(policies) => onChange({ ...value, policies })}
      />
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// IDENTITY — Fase 5.5: thin wrapper que delega al IdentityEditor
// ════════════════════════════════════════════════════════════════════

function IdentitySection({
  profile, otProperties, primaryKeyColumn,
  outbound, identity, errors, onChange,
}: {
  profile: ActionProfile;
  otProperties: OtPropertyView[];
  primaryKeyColumn: string | null;
  outbound: OutboundBinding[];
  identity: Identity | null;
  errors: string[];
  onChange: (next: Identity | null) => void;
}) {
  const subtitle =
    profile.identityKind === 'fieldMatch'  ? 'Match key for upsert'      :
    profile.identityKind === 'insertOnly'  ? 'Batch ingest (no match)'   :
                                             'How the service identifies the record';

  return (
    <div className={s.section}>
      <div className={s.sectionHeader}>
        <span className={s.sectionTitle}>
          Identity
          <span className={s.requiredDot} title="Required" />
        </span>
        <span className={s.sectionSubtitle}>{subtitle}</span>
      </div>

      <IdentityEditor
        profile={profile}
        identity={identity}
        onChange={onChange}
        otProperties={otProperties}
        primaryKeyColumn={primaryKeyColumn}
        outbound={outbound}
      />

      {errors.map((msg, i) => <ValidationLine key={i} message={msg} />)}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// OUTBOUND — Fase 5.6: thin wrapper que delega al OutboundEditor
// ════════════════════════════════════════════════════════════════════

function OutboundSection({
  otProperties, primaryKeyColumn, titleColumn,
  bindings, errors, onChange,
  availableServiceFields, adapter,
}: {
  otProperties: OtPropertyView[];
  primaryKeyColumn: string | null;
  titleColumn?:    string | null;
  bindings: OutboundBinding[];
  errors: string[];
  onChange: (next: OutboundBinding[]) => void;
  availableServiceFields: ReturnType<typeof extractServiceFields>;
  adapter:                ReturnType<typeof tryGetAdapter>;
}) {
  return (
    <div className={s.section}>
      <div className={s.sectionHeader}>
        <span className={s.sectionTitle}>Outbound</span>
        <span className={s.sectionSubtitle}>OT → Service</span>
      </div>

      <OutboundEditor
        bindings={bindings}
        onChange={onChange}
        otProperties={otProperties}
        primaryKeyColumn={primaryKeyColumn}
        titleColumn={titleColumn}
        availableServiceFields={availableServiceFields}
        adapter={adapter ?? undefined}
      />

      {errors.map((msg, i) => <ValidationLine key={i} message={msg} />)}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// INBOUND — Fase 5.7: thin wrapper que delega al InboundEditor
// ════════════════════════════════════════════════════════════════════

function InboundSection({
  profile, otProperties, primaryKeyColumn, titleColumn,
  bindings, errors, onChange,
}: {
  profile: ActionProfile;
  otProperties: OtPropertyView[];
  primaryKeyColumn: string | null;
  titleColumn?:    string | null;
  bindings: InboundBinding[];
  errors: string[];
  onChange: (next: InboundBinding[]) => void;
}) {
  // Construye `schemaFields` desde profile.staticResponseFields. En
  // Fase 5.9 esto se enriquecerá con los fields del schema snapshot
  // del adapter (descubiertos at sign-time vía discoverSchema).
  const schemaFields = useMemo(
    () => profile.staticResponseFields.map((f) => ({
      serviceField: f,
      serviceNativeType: '',
      isStatic: true,
    })),
    [profile.staticResponseFields],
  );

  return (
    <div className={s.section}>
      <div className={s.sectionHeader}>
        <span className={s.sectionTitle}>Inbound</span>
        <span className={s.sectionSubtitle}>
          Service Response → OT
          {profile.batchInbound && (
            <>
              {' '}
              <span className={s.batchBadge}>per record</span>
            </>
          )}
        </span>
      </div>

      <InboundEditor
        bindings={bindings}
        onChange={onChange}
        otProperties={otProperties}
        primaryKeyColumn={primaryKeyColumn}
        titleColumn={titleColumn}
        schemaFields={schemaFields.length > 0 ? schemaFields : undefined}
      />

      {errors.map((msg, i) => <ValidationLine key={i} message={msg} />)}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// POLICIES — Fase 5.8: thin wrapper que delega al PoliciesEditor
// ════════════════════════════════════════════════════════════════════

function PoliciesSection({
  value, onChange,
}: {
  value:    HandshakePolicies | undefined;
  onChange: (next: HandshakePolicies) => void;
}) {
  return (
    <div className={s.section}>
      <div className={s.sectionHeader}>
        <span className={s.sectionTitle}>Policies</span>
        <span className={s.sectionSubtitle}>How the executor handles edge cases</span>
      </div>

      <PoliciesEditor value={value} onChange={onChange} />
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// Shared
// ════════════════════════════════════════════════════════════════════

function ValidationLine({ message }: { message: string }) {
  return (
    <div className={s.validation}>
      <AlertCircle size={12} style={{ flexShrink: 0, marginTop: 1 }} />
      <span>{message}</span>
    </div>
  );
}
