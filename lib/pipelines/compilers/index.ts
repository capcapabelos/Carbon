// lib/pipelines/compilers/index.ts
// ═══════════════════════════════════════════════════════════════════
// Phase F — Aggregated registry of every per-transform SQL compiler,
// assembled from the per-category modules.
// ═══════════════════════════════════════════════════════════════════

import type { CompileFn } from './_helpers';
import { AGGREGATE_COMPILERS }        from './aggregate';
import { CAST_COMPILERS }             from './cast';
import { DATA_PREPARATION_COMPILERS } from './data-preparation';
import { STRING_COMPILERS }           from './string';
import { NUMERIC_COMPILERS }          from './numeric';
import { BOOLEAN_COMPILERS }          from './boolean';
import { DATE_TIME_COMPILERS }        from './date-time';
import { GEO_COMPILERS }              from './geo';
import { STRUCTURED_COMPILERS }       from './structured';
import { BINARY_COMPILERS }           from './binary';
import { IDENTITY_COMPILERS }         from './identity';
import { SERIES_COMPILERS }           from './series';

export const COMPILERS: Record<string, CompileFn> = {
  ...AGGREGATE_COMPILERS,
  ...CAST_COMPILERS,
  ...DATA_PREPARATION_COMPILERS,
  ...STRING_COMPILERS,
  ...NUMERIC_COMPILERS,
  ...BOOLEAN_COMPILERS,
  ...DATE_TIME_COMPILERS,
  ...GEO_COMPILERS,
  ...STRUCTURED_COMPILERS,
  ...BINARY_COMPILERS,
  ...IDENTITY_COMPILERS,
  ...SERIES_COMPILERS,
};

export function getCompiler(transformName: string): CompileFn | undefined {
  return COMPILERS[transformName];
}

export type { CompileFn, CompiledStep, RuntimeFallbackInfo, SchemaColumn } from './_helpers';
