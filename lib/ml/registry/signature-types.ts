// lib/ml/registry/signature-types.ts
// ═══════════════════════════════════════════════════════════════════
// Bridge — model signature type vocabulary → pipeline BASE_TYPES.
//
// A ModelSignatureField.type can arrive in three flavours that all flow
// through here, so the mapping vocabulary stays consistent across the
// model-inputs editor and (later) the inference compiler:
//   • MLflow ColSpec DataType — boolean/integer/long/float/double/
//     string/binary/datetime, plus the legacy 'category' (classification
//     outputs, signature.ts).
//   • numpy / pandas dtypes — int8..int64, float16..float64, bool_,
//     object/str — supplied by externally-imported models.
//   • raw DB types — produced by inferSignature (`.type` = snapshot
//     column type, e.g. 'double precision', 'timestamptz'); these fall
//     through to normalizeDbType, the existing column-type normalizer.
//
// Single source of truth for the crossing: change the table here and
// every model mapping surface inherits it.
// ═══════════════════════════════════════════════════════════════════

import { normalizeDbType } from '@/lib/types/base-types';
import type { ModelSignatureField } from './types';

// ML-vocabulary dtype → canonical BASE_TYPES value. Lowercased keys.
// Scalars land in the precise base type (int64 → Long, float64 →
// Double) rather than the imprecise group floor normalizeDbType's
// substring fallback would give (int64 → Integer, float64 → Float).
const SIGNATURE_TYPE_TO_BASE: Record<string, string> = {
  // boolean
  boolean: 'Boolean', bool: 'Boolean', bool_: 'Boolean',
  // integer — width-aware
  int8: 'Short', int16: 'Short', short: 'Short',
  uint8: 'Short', uint16: 'Short',
  integer: 'Integer', int: 'Integer', int32: 'Integer', uint32: 'Integer',
  long: 'Long', int64: 'Long', uint64: 'Long', bigint: 'Long',
  // floating point
  float16: 'Float', float32: 'Float', float: 'Float',
  float64: 'Double', double: 'Double',
  // string-ish (category = MLflow's pre-DataType classification label)
  string: 'String', str: 'String', object: 'String',
  category: 'String', categorical: 'String',
  // binary
  binary: 'Binary', bytes: 'Binary',
  // temporal
  datetime: 'Timestamp', datetime64: 'Timestamp', timestamp: 'Timestamp',
  date: 'Date',
  // tensor / sequence inputs collapse to Array
  tensor: 'Array', ndarray: 'Array', array: 'Array', list: 'Array',
};

/** Map a model signature field type to its canonical pipeline base
 *  type. Unknown values delegate to normalizeDbType (covers the raw-DB
 *  signatures inferSignature emits) and ultimately fall back to String. */
export function signatureTypeToBaseType(sigType: string): string {
  if (!sigType) return 'String';
  const key = sigType.toLowerCase().trim();
  return SIGNATURE_TYPE_TO_BASE[key] ?? normalizeDbType(sigType);
}

export interface BridgedSignatureField {
  name: string;
  /** Canonical BASE_TYPES value. */
  baseType: string;
  /** Raw signature type, kept for display/tooltip. */
  rawType: string;
  optional: boolean;
}

/** Bridge a signature field list (inputs or outputs) to base-typed
 *  fields. Used by the inputs editor for the mapping target type, and
 *  by the predictions-output schema (model outputs → produced dataset
 *  columns). `optional` mirrors MLflow's required-by-default. */
export function bridgeSignatureFields(fields: ModelSignatureField[]): BridgedSignatureField[] {
  return fields.map((f) => ({
    name: f.name,
    baseType: signatureTypeToBaseType(f.type),
    rawType: f.type,
    optional: f.optional ?? f.nullable ?? false,
  }));
}
