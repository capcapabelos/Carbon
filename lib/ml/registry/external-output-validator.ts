// lib/ml/registry/external-output-validator.ts
//
// EH-2.2 — Validate the upstream /predict response against the
// version's `signature.outputs` declaration.
//
// Why it exists:
//   An external endpoint's contract can change underneath us. The
//   user's data scientist edits their model, redeploys, and now the
//   output keys are different — our proxy happily passes through
//   misshapen data and downstream consumers break silently. With a
//   declared `signature.outputs`, we can catch the drift at the
//   proxy boundary and surface a precise error instead.
//
// Gating:
//   • Empty `signature.outputs` ⇒ no validation, pass-through. Users
//     who haven't declared an output contract keep the permissive
//     pre-EH-2.2 behaviour.
//   • Non-empty `signature.outputs` ⇒ validation runs. A failure
//     surfaces as `EXTERNAL_SCHEMA_DRIFT` in the proxy.
//
// What the validator checks:
//   1. Predictions array can be located in the upstream body. We
//      probe a handful of canonical shapes (array, `.predictions`,
//      `.outputs`, scalar) and surface SHAPE_UNRECOGNISED otherwise.
//   2. Each prediction row has every NON-OPTIONAL declared field.
//   3. Each present declared field's value is consistent with the
//      declared MLflow DataType. Unknown declared types pass through
//      uninspected (forward-compat with vocabulary growth).
//
// What it intentionally does NOT do:
//   • Reject unknown / extra fields. Upstream MAY return more than
//     the declared contract — that's not drift, it's enrichment.
//   • Enforce array length. The caller's `instances` array length
//     equals the response array length; that's the predict route's
//     business, not the schema's.

import type { ModelSignatureField } from './types';


// ──────────────────────────────────────────────────────────────────
// Result types
// ──────────────────────────────────────────────────────────────────


export type SchemaDriftCode =
  | 'SHAPE_UNRECOGNISED'
  | 'FIELD_MISSING'
  | 'TYPE_MISMATCH';


/** A single discrepancy between the declared signature and the
 *  upstream payload. Multiple errors are returned at once so the
 *  operator sees the full picture in a single round trip. */
export interface SchemaDriftError {
  code:     SchemaDriftCode;
  /** JSON-path-ish locator inside the upstream body. Examples:
   *    "$.predictions"           — top-level shape problem
   *    "$.predictions[3].score"  — field missing in row 3
   *    "$.score"                 — scalar response, single field
   */
  path:     string;
  message:  string;
  /** Declared MLflow type (only populated for TYPE_MISMATCH). */
  expected?: string;
  /** Actual JavaScript typeof / shape descriptor (only populated for
   *  TYPE_MISMATCH). */
  actual?:   string;
}


export type ValidationResult =
  | { ok: true }
  | { ok: false; errors: SchemaDriftError[] };


// ──────────────────────────────────────────────────────────────────
// Locate the predictions array in the upstream body
// ──────────────────────────────────────────────────────────────────


/** Heuristically locate where the prediction rows live inside the
 *  upstream body, and return them as an array. Returns null when
 *  the shape is so foreign we can't even start validating. */
export function extractPredictions(body: unknown): unknown[] | null {
  if (body === null || body === undefined) return null;

  // Canonical: response itself is the array.
  if (Array.isArray(body)) return body;

  if (typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    if (Array.isArray(obj.predictions)) return obj.predictions;
    if (Array.isArray(obj.outputs))     return obj.outputs;

    // Single-row response: caller passed one instance, endpoint
    // returns the prediction directly (e.g. `{score: 0.9}`). Treat
    // as a 1-element array so the row-level validator handles it
    // uniformly.
    return [obj];
  }

  return null;
}


// ──────────────────────────────────────────────────────────────────
// Per-field type check
// ──────────────────────────────────────────────────────────────────


/** Best-effort MLflow-type compatibility check. Returns null on
 *  match, a short reason string on mismatch. */
export function valueMatchesType(value: unknown, declared: string): string | null {
  if (value === null || value === undefined) return null; // null is handled by optional-ness check upstream
  switch (declared) {
    case 'boolean':
      return typeof value === 'boolean' ? null : `expected boolean, got ${typeof value}`;
    case 'integer':
    case 'long':
      if (typeof value !== 'number') return `expected ${declared}, got ${typeof value}`;
      if (!Number.isInteger(value))  return `expected ${declared}, got non-integer number`;
      return null;
    case 'float':
    case 'double':
      return typeof value === 'number' && Number.isFinite(value)
        ? null
        : `expected ${declared}, got ${typeof value}`;
    case 'string':
      return typeof value === 'string' ? null : `expected string, got ${typeof value}`;
    case 'binary':
      // Wire format: base64 string OR Uint8Array. Accept both shapes.
      return typeof value === 'string' || value instanceof Uint8Array
        ? null
        : `expected binary, got ${typeof value}`;
    case 'datetime':
      // Wire format: ISO-8601 string OR epoch ms number. Accept either.
      if (typeof value === 'string') {
        return Number.isNaN(Date.parse(value)) ? 'not an ISO-8601 datetime' : null;
      }
      if (typeof value === 'number') return null;
      return `expected datetime, got ${typeof value}`;
    default:
      // Unknown declared type — pass through (forward-compat). Adapters
      // can introduce new types without breaking this validator.
      return null;
  }
}


// ──────────────────────────────────────────────────────────────────
// Top-level validation
// ──────────────────────────────────────────────────────────────────


/** Validate `body` against `outputs`. Returns `{ ok: true }` when the
 *  contract is satisfied, or `{ ok: false, errors }` listing every
 *  discrepancy. When `outputs` is empty the response is `{ ok: true }`
 *  unconditionally — that's the gate for "no signature declared,
 *  pass through". */
export function validateUpstreamResponse(
  body: unknown,
  outputs: readonly ModelSignatureField[],
): ValidationResult {
  if (!outputs || outputs.length === 0) return { ok: true };

  const predictions = extractPredictions(body);
  if (predictions === null) {
    return {
      ok: false,
      errors: [{
        code: 'SHAPE_UNRECOGNISED',
        path: '$',
        message:
          'upstream response is not a recognised predictions shape (expected '
          + 'an array, or an object with `.predictions` / `.outputs`, or a '
          + 'single prediction object)',
      }],
    };
  }

  const errors: SchemaDriftError[] = [];
  for (let i = 0; i < predictions.length; i += 1) {
    const row = predictions[i];
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      // A scalar-only output (e.g. signature has one field "score" of
      // type float, response is `[0.9, 0.1, ...]`). Coerce the row by
      // implicitly naming the single output and treating the scalar
      // as its value.
      if (outputs.length === 1) {
        const declared = outputs[0]!;
        const reason = valueMatchesType(row, declared.type);
        if (reason !== null) {
          errors.push({
            code:    'TYPE_MISMATCH',
            path:    `$.predictions[${i}]`,
            message: `row ${i} (scalar): ${reason}`,
            expected: declared.type,
            actual:   describeShape(row),
          });
        }
        continue;
      }
      errors.push({
        code:    'SHAPE_UNRECOGNISED',
        path:    `$.predictions[${i}]`,
        message: `row ${i} is ${describeShape(row)}; signature declares ${outputs.length} fields`,
      });
      continue;
    }
    const rowObj = row as Record<string, unknown>;
    for (const field of outputs) {
      const value = rowObj[field.name];
      const present = field.name in rowObj && value !== undefined;
      if (!present) {
        const isRequired = !(field.optional ?? field.nullable ?? false);
        if (isRequired) {
          errors.push({
            code:    'FIELD_MISSING',
            path:    `$.predictions[${i}].${field.name}`,
            message: `required field "${field.name}" is missing`,
          });
        }
        continue;
      }
      const reason = valueMatchesType(value, field.type);
      if (reason !== null) {
        errors.push({
          code:    'TYPE_MISMATCH',
          path:    `$.predictions[${i}].${field.name}`,
          message: reason,
          expected: field.type,
          actual:   describeShape(value),
        });
      }
    }
  }

  if (errors.length === 0) return { ok: true };
  return { ok: false, errors };
}


// ──────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────


function describeShape(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Uint8Array) return 'Uint8Array';
  return typeof value;
}
