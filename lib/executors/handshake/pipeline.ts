// lib/executors/handshake/pipeline.ts
// ═══════════════════════════════════════════════════════════════════
// Handshake pipeline stages — Fase 4
// ═══════════════════════════════════════════════════════════════════
//
// Tres funciones puras (mostly) que el executor orquesta:
//
//   resolveOutbound   → outbound bindings → Map<serviceField, value>
//                       (vía source-interpreter)
//
//   resolveIdentity   → handshake.identity + otRow → ResolvedIdentity
//                       (shape service-agnostic que el adapter consume)
//
//   applyInbound      → ParsedResponseItem[] + handshake.inbound[]
//                       → ResolvedOtItem[] (con normalization aplicada)
//
// Service-agnostic. Cero ramas por servicio.
// ═══════════════════════════════════════════════════════════════════

import {
  resolveBindingSource,
  type ResolverContext,
} from '@/lib/handshake/source-interpreter';
import type {
  Handshake,
  Identity,
  InboundBinding,
  NormalizationRule,
  OutboundBinding,
} from '@/lib/handshake/types';
import type { ParsedResponseItem } from '@/lib/handshake/adapters/types';
import type { ResolvedIdentity, ResolvedOtItem } from './types';

// ──────────────────────────────────────────────────────────────────
// resolveOutbound
// ──────────────────────────────────────────────────────────────────

export async function resolveOutbound(
  outbound: OutboundBinding[],
  ctx:      ResolverContext,
): Promise<Record<string, unknown>> {
  if (outbound.length === 0) return {};

  // Resolución paralela — bindings independientes entre sí.
  const entries = await Promise.all(
    outbound.map(async (b) => {
      try {
        const r = await resolveBindingSource(b.source, ctx);
        return [b.serviceField, r.value] as const;
      } catch (err) {
        // Si la binding NO es required y falla, omitimos (devolvemos
        // sentinel undefined que el caller filtra). Si ES required,
        // el error sube — el executor decide policy.
        if (b.required) throw err;
        return [b.serviceField, undefined] as const;
      }
    }),
  );

  const out: Record<string, unknown> = {};
  for (const [k, v] of entries) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

// ──────────────────────────────────────────────────────────────────
// resolveIdentity
// ──────────────────────────────────────────────────────────────────

export async function resolveIdentity(
  handshake: Handshake,
  ctx:       ResolverContext,
  resolvedOutbound: Record<string, unknown>,
): Promise<ResolvedIdentity> {
  const id = handshake.identity;

  switch (id.kind) {
    case 'none':
      return { kind: 'none' };

    case 'externalId': {
      // Leemos el OT property declarado como identity. El adapter
      // sabrá qué serviceField es destino.
      if (!ctx.otRow) {
        throw new Error(`externalId identity requires otRow (otProperty='${id.otProperty}')`);
      }
      const value = ctx.otRow[id.otProperty];
      if (value == null) {
        throw new Error(`externalId identity: otRow.${id.otProperty} is null/undefined`);
      }
      return { kind: 'externalId', value, serviceField: id.serviceField };
    }

    case 'fieldMatch': {
      // mergeKeys apuntan a outbound bindings POR ID. Tenemos que
      // mapear cada mergeKey a su outbound binding para extraer
      // el serviceField, y luego al value resuelto.
      const outboundById = new Map(handshake.outbound.map((o) => [o.id, o]));
      const mergeFields: Record<string, unknown> = {};
      for (const mk of id.mergeKeys) {
        const ob = outboundById.get(mk.outboundBindingId);
        if (!ob) {
          throw new Error(`fieldMatch identity references unknown outbound binding ${mk.outboundBindingId}`);
        }
        const fieldName = ob.serviceField.startsWith('fields.')
          ? ob.serviceField.slice('fields.'.length)
          : ob.serviceField;
        if (Object.prototype.hasOwnProperty.call(resolvedOutbound, ob.serviceField)) {
          mergeFields[fieldName] = resolvedOutbound[ob.serviceField];
        }
      }
      if (Object.keys(mergeFields).length === 0) {
        throw new Error('fieldMatch identity resolved zero merge fields');
      }
      return { kind: 'fieldMatch', mergeFields };
    }

    case 'compound': {
      // compound usa JSONata. Lo expresamos como un BindingSource
      // computed con otRow como input y delegamos al interpreter.
      // Por ahora: out of scope v1 — devolvemos error explícito.
      throw new Error(`identity.kind='compound' is declared but not yet supported in v1`);
    }

    case 'insertOnly':
      return { kind: 'insertOnly' };

    default: {
      const exhaustive: never = id;
      throw new Error(`Unknown identity kind: ${JSON.stringify(exhaustive)}`);
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// applyInbound
// ──────────────────────────────────────────────────────────────────

export function applyInbound(
  items:   ParsedResponseItem[],
  inbound: InboundBinding[],
): ResolvedOtItem[] {
  if (items.length === 0) return [];

  return items.map((item) => {
    const properties: Record<string, unknown> = {};

    for (const ib of inbound) {
      // Lee el campo del item. Si no existe y hay fallback, lo aplicaremos
      // — pero el fallback es BindingSource, que necesita resolver async
      // con un context. Por simplicidad v1, fallback se maneja en una
      // fase posterior; por ahora si no existe el campo, omitimos.
      const has = Object.prototype.hasOwnProperty.call(item.fields, ib.serviceField);
      if (!has) {
        if (ib.fallback) {
          // TODO Fase futura: resolver fallback BindingSource — requiere
          // pasar ctx a applyInbound o devolver async. Por ahora skip.
          continue;
        }
        continue;
      }

      let value = item.fields[ib.serviceField];
      // Aplicar normalization si está declarada.
      if (ib.normalization) {
        value = applyNormalization(value, ib.normalization);
      }
      properties[ib.otProperty] = value;
    }

    return {
      properties,
      externalIdentity: item.identity,
      raw: item.raw,
    };
  });
}

// ──────────────────────────────────────────────────────────────────
// Normalization (consume slot inboundNormalization forward-compat)
// ──────────────────────────────────────────────────────────────────

function applyNormalization(value: unknown, rule: NormalizationRule): unknown {
  if (value == null) return value;
  switch (rule.operator) {
    case 'lower':
      return typeof value === 'string' ? value.toLowerCase() : value;
    case 'upper':
      return typeof value === 'string' ? value.toUpperCase() : value;
    case 'trim':
      return typeof value === 'string' ? value.trim() : value;
    case 'normalize_email':
      return typeof value === 'string' ? value.trim().toLowerCase() : value;
    case 'normalize_phone':
      // Strip todos los non-digits except leading '+'
      if (typeof value !== 'string') return value;
      return value.replace(/(?!^\+)\D/g, '');
    case 'parse_date': {
      if (value == null) return value;
      const d = new Date(value as string | number);
      return Number.isNaN(d.getTime()) ? value : d.toISOString();
    }
    default: {
      const exhaustive: never = rule.operator;
      throw new Error(`Unknown normalization operator: ${String(exhaustive)}`);
    }
  }
}
