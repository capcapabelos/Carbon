// lib/handshake/schemas.ts
// ═══════════════════════════════════════════════════════════════════
// Handshake Paradigm v1 — Zod runtime schemas
// ═══════════════════════════════════════════════════════════════════
//
// Validación runtime de los tipos declarados en lib/handshake/types.ts.
// Los inferred types (z.infer<typeof X>) deben coincidir 1:1 con los
// tipos exportados desde types.ts. Si divergen, types.ts es la verdad
// y este archivo se ajusta — nunca al revés.
//
// Punto crítico: BindingSource es recursivo. Usamos z.lazy() + el cast
// explícito a z.ZodType<BindingSource> que la documentación de Zod
// recomienda para tipos auto-referenciados.
// ═══════════════════════════════════════════════════════════════════

import { z } from 'zod';
import type {
  BindingSource,
  HandshakeValidationCode,
} from './types';

// ──────────────────────────────────────────────────────────────────
// Canonical OT data types (los 28) — espejo de CanonicalDataType en
// lib/handshake/types.ts y de BASE_TYPES+LEGACY en lib/types/base-types.ts
// ──────────────────────────────────────────────────────────────────
export const CanonicalDataTypeSchema = z.enum([
  'String', 'Text', 'Enum',
  'Short', 'Integer', 'Long', 'Float', 'Double', 'Decimal',
  'Boolean',
  'Date', 'Time', 'Timestamp',
  'GeoPoint', 'Geohash', 'Geometry',
  'Object', 'Array', 'Vector',
  'Binary', 'Attachment', 'Media', 'MediaReference',
  'Email', 'URL', 'Phone', 'UUID',
  'TimeSeries',
]);

// ──────────────────────────────────────────────────────────────────
// Contract
// ──────────────────────────────────────────────────────────────────
export const HandshakeContractSchema = z.enum(['reciprocal', 'inbound', 'outbound']);

// ──────────────────────────────────────────────────────────────────
// BindingSource — recursivo via z.lazy()
// ──────────────────────────────────────────────────────────────────

export const ContextualTokenSchema = z.enum([
  'user.id',
  'user.email',
  'workspace.id',
  'now',
  'today',
  'execution.id',
]);

export const TransformFnSchema = z.enum([
  'lower',
  'upper',
  'trim',
  'parse_date',
  'format_date',
  'to_string',
  'to_number',
  'to_boolean',
  'json_parse',
  'json_stringify',
]);

// Zod auto-referenciado: el cast `as z.ZodType<BindingSource>` es la
// convención oficial para tipos recursivos. Es necesario también porque
// `z.unknown()` infiere como `unknown | undefined` (Zod marca campos
// unknown como opcionales por compatibilidad), lo que hace divergir el
// inferred shape del declared shape sin cast.
export const BindingSourceSchema: z.ZodType<BindingSource> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('property'),
      otProperty: z.string().min(1),
    }),
    z.object({
      kind: z.literal('static'),
      value: z.unknown(),
      literalType: CanonicalDataTypeSchema,
    }),
    z.object({
      kind: z.literal('contextual'),
      token: ContextualTokenSchema,
    }),
    z.object({
      kind: z.literal('transform'),
      fn: TransformFnSchema,
      input: BindingSourceSchema,
      params: z.record(z.unknown()).optional(),
    }),
    z.object({
      kind: z.literal('computed'),
      expression: z.string().min(1),
      inputs: z.record(BindingSourceSchema),
    }),
    z.object({
      kind: z.literal('lookup'),
      fromObjectType: z.string().min(1),
      key: BindingSourceSchema,
    }),
  ]),
) as z.ZodType<BindingSource>;

// ──────────────────────────────────────────────────────────────────
// Identity
// ──────────────────────────────────────────────────────────────────

export const MergeKeySchema = z.object({
  outboundBindingId: z.string().uuid(),
  priority: z.number().int().nonnegative(),
});

export const DeduplicationStrategySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('byField'), otProperty: z.string().min(1) }),
  z.object({ kind: z.literal('byHash'),  fields: z.array(z.string().min(1)).min(1) }),
]);

export const IdentitySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({
    kind: z.literal('externalId'),
    otProperty: z.string().min(1),
    serviceField: z.string().min(1),
  }),
  z.object({
    kind: z.literal('fieldMatch'),
    mergeKeys: z.array(MergeKeySchema).min(1),
  }),
  z.object({
    kind: z.literal('compound'),
    expression: z.string().min(1),
  }),
  z.object({
    kind: z.literal('insertOnly'),
    deduplicationStrategy: DeduplicationStrategySchema.optional(),
  }),
]);

// ──────────────────────────────────────────────────────────────────
// Forward-compat slots
// ──────────────────────────────────────────────────────────────────

export const SHACLValidationSchema = z.object({
  rule: z.enum([
    'minLength',
    'maxLength',
    'pattern',
    'minInclusive',
    'maxInclusive',
    'in',
  ]),
  params: z.record(z.unknown()),
  severity: z.enum(['blocking', 'warning', 'info']),
  message: z.string().optional(),
});

export const NormalizationRuleSchema = z.object({
  operator: z.enum([
    'lower',
    'upper',
    'trim',
    'normalize_email',
    'normalize_phone',
    'parse_date',
  ]),
  params: z.record(z.unknown()).optional(),
});

// ──────────────────────────────────────────────────────────────────
// Bindings
// ──────────────────────────────────────────────────────────────────

export const OutboundBindingSchema = z.object({
  id: z.string().uuid(),
  handshakeId: z.string().uuid(),
  serviceField: z.string().min(1),
  serviceNativeType: z.string().min(1),
  required: z.boolean(),
  source: BindingSourceSchema,
  validations: z.array(SHACLValidationSchema).optional(),
  sortOrder: z.number().int().nonnegative(),
});

export const InboundBindingSchema = z.object({
  id: z.string().uuid(),
  handshakeId: z.string().uuid(),
  otProperty: z.string().min(1),
  otDataType: CanonicalDataTypeSchema,
  serviceField: z.string().min(1),
  serviceNativeType: z.string().min(1),
  normalization: NormalizationRuleSchema.optional(),
  fallback: BindingSourceSchema.optional(),
  sortOrder: z.number().int().nonnegative(),
});

// ──────────────────────────────────────────────────────────────────
// Policies
// ──────────────────────────────────────────────────────────────────

export const HandshakePoliciesSchema = z.object({
  conflictResolution: z
    .enum(['service-wins', 'ot-wins', 'last-write-wins', 'manual'])
    .optional(),
  onMissingRequired: z.enum(['fail', 'skip-row', 'use-default']).optional(),
  onTypeMismatch: z.enum(['coerce', 'fail', 'warn']).optional(),
});

// ──────────────────────────────────────────────────────────────────
// ServiceSchemaSnapshot
// ──────────────────────────────────────────────────────────────────

export const ServiceSchemaSnapshotSchema = z.object({
  service: z.string().min(1),
  version: z.string().min(1),
  discoveredAt: z.string().datetime(),
  serviceData: z.record(z.unknown()),
});

// Airtable-specific
export const AirtableFieldDescriptorSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.string().min(1),
  nativeType: z.string().min(1),
  options: z.record(z.unknown()).optional(),
});

export const AirtableSchemaDataSchema = z.object({
  base: z.object({ id: z.string().min(1), name: z.string().min(1) }),
  table: z.object({ id: z.string().min(1), name: z.string().min(1) }),
  fields: z.array(AirtableFieldDescriptorSchema),
});

export const AirtableSchemaSnapshotSchema = z.object({
  service: z.literal('airtable'),
  version: z.string().min(1),
  discoveredAt: z.string().datetime(),
  serviceData: AirtableSchemaDataSchema,
});

// ──────────────────────────────────────────────────────────────────
// Handshake (full document — post-sign)
// ──────────────────────────────────────────────────────────────────

const HASH_HEX_64 = /^[0-9a-f]{64}$/;

export const HandshakeSchema = z.object({
  id: z.string().uuid(),
  actionTypeId: z.string().uuid(),
  actionTypeVersionId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  objectTypeId: z.string().uuid(),

  contract: HandshakeContractSchema,
  service: z.string().min(1),
  resource: z.string().min(1),
  operation: z.string().min(1),

  identity: IdentitySchema,
  outbound: z.array(OutboundBindingSchema),
  inbound: z.array(InboundBindingSchema),
  policies: HandshakePoliciesSchema,
  serviceSchemaSnapshot: ServiceSchemaSnapshotSchema,

  handshakeHash: z.string().regex(HASH_HEX_64, 'must be SHA-256 hex (64 lowercase chars)'),
  signedAt: z.string().datetime(),
  signedBy: z.string().min(1),
});

// ──────────────────────────────────────────────────────────────────
// HandshakeDraft (pre-sign — sin id, hash, audit, version)
// ──────────────────────────────────────────────────────────────────

export const HandshakeDraftSchema = HandshakeSchema.omit({
  id: true,
  actionTypeVersionId: true,
  handshakeHash: true,
  signedAt: true,
  signedBy: true,
}).extend({
  // En el draft, los bindings todavía no tienen id ni handshakeId asignados.
  // Permitimos que sean strings vacíos / placeholders hasta el momento del sign.
  outbound: z.array(
    OutboundBindingSchema.extend({
      id: z.string().optional(),
      handshakeId: z.string().optional(),
    }),
  ),
  inbound: z.array(
    InboundBindingSchema.extend({
      id: z.string().optional(),
      handshakeId: z.string().optional(),
    }),
  ),
});

// ──────────────────────────────────────────────────────────────────
// Validation issue (UI + runtime)
// ──────────────────────────────────────────────────────────────────

export const HandshakeValidationCodeSchema = z.enum([
  'missing_identity',
  'invalid_identity',
  'missing_outbound_for_merge_key',
  'unknown_ot_property',
  'unknown_service_field',
  'type_mismatch',
  'missing_required_outbound',
  'duplicate_binding',
  'invalid_binding_source',
  'invalid_normalization',
  'schema_drift',
]) satisfies z.ZodType<HandshakeValidationCode>;

export const HandshakeValidationIssueSchema = z.object({
  severity: z.enum(['error', 'warning']),
  path: z.string().min(1),
  code: HandshakeValidationCodeSchema,
  message: z.string().min(1),
});
