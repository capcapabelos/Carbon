// lib/pipelines/mappingValidation.ts
// ═══════════════════════════════════════════════════════════════════
// Uniform type-compatibility check for a mapped operand against a
// target base type. Completes the "cotejado" across all three operand
// kinds (column / value / expression) — columns are already filtered +
// auto-cast by the picker, so this catches the literals and expressions
// the picker can't pre-filter. Pure + server-reachable so the inference
// compiler reuses the exact same verdict the editor shows.
// ═══════════════════════════════════════════════════════════════════

import { getCompatGroup } from '@/lib/types/base-types';
import { computeAcceptableCompatGroups } from '@/lib/pipelines/typeCompat';
import { inferBaseTypeOfValue } from '@/lib/pipelines/conditionValueType';
import type { ConditionValue } from '@/lib/pipelines/conditionValue';

interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

export interface MappingProblem {
  code: 'TYPE_MISMATCH';
  message: string;
  /** Resolved base type of the operand (left side of the mismatch). */
  valueBaseType: string;
  /** The target base type the operand was mapped to. */
  targetBaseType: string;
}

/** Validate a bound operand against the target base type. Returns null
 *  when compatible, when nothing is bound, when the target is unknown,
 *  or when the operand's type can't be statically resolved (no false
 *  positives). Required-ness is the caller's concern, not this. */
export function validateMapping(
  value: ConditionValue,
  targetBaseType: string | null,
  columns: SchemaColumn[],
): MappingProblem | null {
  if (!value || !targetBaseType) return null;
  // Empty literal is "unmapped", not a type error — let the caller's
  // required check own it.
  if (value.kind === 'value' && value.value.trim() === '') return null;

  const acceptable = computeAcceptableCompatGroups(targetBaseType);
  if (!acceptable) return null;

  const effective = inferBaseTypeOfValue(value, columns);
  if (!effective) return null;

  const group = getCompatGroup(effective);
  if (acceptable.includes(group)) return null;

  return {
    code: 'TYPE_MISMATCH',
    valueBaseType: effective,
    targetBaseType,
    message: `Type ${effective} is not compatible with this input's ${targetBaseType} (and can't be cast to it).`,
  };
}
