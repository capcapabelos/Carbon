// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/contract-artifact.ts
//
// Fase 9.1.0 — Canonical `ConnectorContract` artifact.
//
// El contract es la unidad de primer orden del paradigma:
//   OT (semántico) ↔ service operation (mecánico) bajo un contract type.
//
// Esta capa es PURA: proyecta desde `LoadedActionType` (que ya combina
// record + version snapshot + ot + contract). Cero I/O, cero side
// effects. Sirve como vocabulario compartido entre wizard, workflow
// builder, executor wrapper y observabilidad.
//
// Forward-compatible: los slots `identityStrategy`, `validations`,
// `inboundNormalization` y `roleAwareness` viven como opcionales y
// se materializan en fases posteriores (9.2-9.8). Hoy se leen
// defensivamente desde `config.*` — el JSONB admite claves nuevas sin
// migración.
//
// Service-agnostic: no se ramifica por servicio. Cualquier executor
// que cumpla `ServiceExecutor` produce contracts válidos vía esta
// proyección — los 51 services existentes hoy son compatibles.
// ═══════════════════════════════════════════════════════════════════

import type {
  Contract,
  ConnectorConfig,
  LoadedActionType,
  MappingRowRuntime,
  OtProperty,
} from './types';

// ────────────────────────────────────────────────────────────────────
// CORE TYPES
// ────────────────────────────────────────────────────────────────────

export interface ConnectorContractRef {
  actionTypeId:  string;
  versionId:     string | null;
  versionNumber: number | null;
  hash:          string | null;
}

export interface ConnectorContractBinding {
  service:   string;
  resource:  string;
  operation: string;
}

export interface ConnectorContractOt {
  id:               string;
  name:             string;
  primaryKeyColumn: string | null;
  titleColumn:      string | null;
  properties:       OtProperty[];
}

// ────────────────────────────────────────────────────────────────────
// FORWARD-COMPAT SLOTS — opcionales, materializados por fases 9.2-9.8
// ────────────────────────────────────────────────────────────────────

export type IdentityStrategyKind =
  | 'external-id'
  | 'field-match'
  | 'compound'
  | 'insert-only';

export interface IdentityStrategy {
  kind:    IdentityStrategyKind;
  fields?: string[];
}

export type ValidationSeverity = 'blocking' | 'warning' | 'info';

export interface SHACLValidation {
  property: string;
  rule:     string;
  params:   Record<string, unknown>;
  severity: ValidationSeverity;
}

export interface NormalizationRule {
  field:    string;
  operator: string;
  params:   Record<string, unknown>;
}

export interface RoleAwareness {
  identityField?: string;
  titleField?:    string;
  semanticRoles?: Record<string, string>;
}

// ────────────────────────────────────────────────────────────────────
// CANONICAL ARTIFACT
// ────────────────────────────────────────────────────────────────────

export interface ConnectorContract {
  ref:      ConnectorContractRef;
  type:     Contract;
  binding:  ConnectorContractBinding;
  ot:       ConnectorContractOt | null;
  mappings: MappingRowRuntime[];

  identityStrategy?:     IdentityStrategy;
  validations?:          SHACLValidation[];
  inboundNormalization?: NormalizationRule[];
  roleAwareness?:        RoleAwareness;
}

// ────────────────────────────────────────────────────────────────────
// PROJECTION — LoadedActionType → ConnectorContract
// ────────────────────────────────────────────────────────────────────

export function toConnectorContract(loaded: LoadedActionType): ConnectorContract {
  const cfg = loaded.config ?? ({} as ConnectorConfig);

  return {
    ref: {
      actionTypeId:  loaded.record.id,
      versionId:     loaded.version?.id     ?? null,
      versionNumber: loaded.version?.number ?? null,
      hash:          loaded.version?.hash   ?? null,
    },
    type: loaded.contract,
    binding: {
      service:   String(cfg.service   ?? ''),
      resource:  String(cfg.resource  ?? ''),
      operation: String(cfg.operation ?? loaded.record.operation ?? ''),
    },
    ot: loaded.ot
      ? {
          id:               loaded.ot.id,
          name:             loaded.ot.name,
          primaryKeyColumn: loaded.ot.primaryKeyColumn,
          titleColumn:      loaded.ot.titleColumn,
          properties:       loaded.ot.properties,
        }
      : null,
    mappings: Array.isArray(cfg.mapping?.rows) ? cfg.mapping!.rows : [],
    identityStrategy:     readIdentityStrategy(cfg),
    validations:          readValidations(cfg),
    inboundNormalization: readNormalization(cfg),
    roleAwareness:        readRoleAwareness(cfg),
  };
}

// ────────────────────────────────────────────────────────────────────
// SELECTORS / DERIVATIONS
// ────────────────────────────────────────────────────────────────────

// Direction predicates — single source of truth para qué cuenta como
// request vs response. Bidirectional aparece en AMBOS buckets (es input
// y output simultáneamente). Compartido entre `requestRows`,
// `responseRows`, y `contractSummaryFromVersionRow` para que cualquier
// cambio en la lógica direccional viva en un único sitio.
function isRequestRow(row: MappingRowRuntime): boolean {
  return row.field.direction === 'input' || row.field.direction === 'bidirectional';
}

function isResponseRow(row: MappingRowRuntime): boolean {
  return row.field.direction === 'output' || row.field.direction === 'bidirectional';
}

export function requestRows(contract: ConnectorContract): MappingRowRuntime[] {
  return contract.mappings.filter(isRequestRow);
}

export function responseRows(contract: ConnectorContract): MappingRowRuntime[] {
  return contract.mappings.filter(isResponseRow);
}

export function isPinned(contract: ConnectorContract): boolean {
  return contract.ref.versionId !== null;
}

export function isOntologicalArtifact(contract: ConnectorContract): boolean {
  return contract.type === 'reciprocal'
      || contract.type === 'inbound'
      || contract.type === 'outbound';
}

// Subset apto para emitir en eventos de observabilidad — no incluye
// mappings completos (potencialmente grandes), solo identidad + shape.
export function contractMetadata(contract: ConnectorContract) {
  return {
    actionTypeId:  contract.ref.actionTypeId,
    versionId:     contract.ref.versionId,
    versionNumber: contract.ref.versionNumber,
    hash:          contract.ref.hash,
    type:          contract.type,
    service:       contract.binding.service,
    resource:      contract.binding.resource,
    operation:     contract.binding.operation,
    otId:          contract.ot?.id ?? null,
    mappingCount:  contract.mappings.length,
    requestCount:  requestRows(contract).length,
    responseCount: responseRows(contract).length,
  } as const;
}

// Fase 9.1.2.2 — proyección directa desde un row de `action_type_versions`
// sin pasar por `loadActionType` ni `toConnectorContract`. Pensado para
// el endpoint `[id]/versions` que necesita un summary por cada version
// sin disparar N+1 queries (OT schema + properties por versión).
//
// El shape devuelto es estructuralmente idéntico al de `contractMetadata`
// (mismos keys, misma semántica), garantizando que UI consumers pueden
// tratar ambos como una única clase de objeto.
//
// Pure: zero I/O. Defensive sobre config malformada (config null,
// mapping ausente, etc) — devuelve campos vacíos antes de fallar.
export function contractSummaryFromVersionRow(input: {
  actionTypeId:       string;
  versionId:          string;
  versionNumber:      number;
  hash:               string;
  contract:           Contract;
  config:             Record<string, any> | null | undefined;
  targetObjectTypeId: string | null;
}) {
  const cfg = input.config ?? {};
  const mappings: MappingRowRuntime[] = Array.isArray(cfg.mapping?.rows)
    ? cfg.mapping.rows
    : [];

  return {
    actionTypeId:  input.actionTypeId,
    versionId:     input.versionId,
    versionNumber: input.versionNumber,
    hash:          input.hash,
    type:          input.contract,
    service:       String(cfg.service   ?? ''),
    resource:      String(cfg.resource  ?? ''),
    operation:     String(cfg.operation ?? ''),
    otId:          input.targetObjectTypeId,
    mappingCount:  mappings.length,
    requestCount:  mappings.filter(isRequestRow).length,
    responseCount: mappings.filter(isResponseRow).length,
  } as const;
}

// ────────────────────────────────────────────────────────────────────
// PRIVATE — readers defensivos para slots forward-compat
// ────────────────────────────────────────────────────────────────────

function readIdentityStrategy(cfg: ConnectorConfig): IdentityStrategy | undefined {
  const raw = (cfg as any).identityStrategy;
  if (!raw || typeof raw !== 'object') return undefined;
  const kind = raw.kind;
  if (kind !== 'external-id' && kind !== 'field-match'
   && kind !== 'compound'    && kind !== 'insert-only') {
    return undefined;
  }
  const fields = Array.isArray(raw.fields)
    ? raw.fields.filter((f: unknown): f is string => typeof f === 'string')
    : undefined;
  return fields ? { kind, fields } : { kind };
}

function readValidations(cfg: ConnectorConfig): SHACLValidation[] | undefined {
  const raw = (cfg as any).validations;
  if (!Array.isArray(raw)) return undefined;
  const out: SHACLValidation[] = [];
  for (const v of raw) {
    if (!v || typeof v !== 'object')                 continue;
    if (typeof v.property !== 'string')              continue;
    if (typeof v.rule     !== 'string')              continue;
    if (!v.params || typeof v.params !== 'object')   continue;
    const sev = v.severity;
    if (sev !== 'blocking' && sev !== 'warning' && sev !== 'info') continue;
    out.push({
      property: v.property,
      rule:     v.rule,
      params:   v.params,
      severity: sev,
    });
  }
  return out.length > 0 ? out : undefined;
}

function readNormalization(cfg: ConnectorConfig): NormalizationRule[] | undefined {
  const raw = (cfg as any).inboundNormalization;
  if (!Array.isArray(raw)) return undefined;
  const out: NormalizationRule[] = [];
  for (const n of raw) {
    if (!n || typeof n !== 'object')                  continue;
    if (typeof n.field    !== 'string')               continue;
    if (typeof n.operator !== 'string')               continue;
    if (!n.params || typeof n.params !== 'object')    continue;
    out.push({ field: n.field, operator: n.operator, params: n.params });
  }
  return out.length > 0 ? out : undefined;
}

function readRoleAwareness(cfg: ConnectorConfig): RoleAwareness | undefined {
  const raw = (cfg as any).roleAwareness;
  if (!raw || typeof raw !== 'object') return undefined;
  const out: RoleAwareness = {};
  if (typeof raw.identityField === 'string') out.identityField = raw.identityField;
  if (typeof raw.titleField    === 'string') out.titleField    = raw.titleField;
  if (raw.semanticRoles && typeof raw.semanticRoles === 'object') {
    const roles: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.semanticRoles)) {
      if (typeof v === 'string') roles[k] = v;
    }
    if (Object.keys(roles).length > 0) out.semanticRoles = roles;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
