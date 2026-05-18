/* eslint-disable no-console */
// scripts/check-spec-compiler-drift.ts
//
// Phase 2 — drift validator for the Pipelines transform catalog.
//
// Compares each `TransformSpec` in lib/pipelines/transformSpecs.ts
// against the corresponding compiler module under
// lib/pipelines/compilers/<category>.ts. Exits non-zero when:
//
//   1. DECLARED_NOT_READ — a spec declares `field.id = X` but the
//      compiler module never reads `state.params.X`.
//      → Caught the Phase-2 "Format phone number" UI lie (the spec
//        offered E.164/National/International, but the compiler
//        ignored the param entirely).
//
//   2. READ_NOT_DECLARED — a compiler module reads `state.params.X`
//      but no spec in that module declares a field with id 'X'.
//      → Catches typos and orphan reads.
//
// Limitations (v1):
//   - Per-module grep, not per-function. Two transforms in the same
//     module sharing a param name escape per-transform precision.
//   - Compilers that pass `state.params` wholesale to a helper (only
//     `coerceAggregations` today) opt out via the WHOLESALE_HELPERS
//     allowlist — the lint can't statically know which keys the
//     helper reads.
//
// Run with:  npx tsx scripts/check-spec-compiler-drift.ts

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { TRANSFORMS } from '../lib/pipelines/transformSpecs';

const ROOT = path.resolve(__dirname, '..');
const COMPILER_DIR = path.join(ROOT, 'lib', 'pipelines', 'compilers');

const COMPILER_MODULES = [
  'aggregate',
  'cast',
  'data-preparation',
  'string',
  'numeric',
  'boolean',
  'date-time',
  'geo',
  'structured',
  'binary',
  'identity',
  'series',
] as const;

// Helpers that consume `state.params` wholesale — when present in a
// module, we skip the per-spec DECLARED_NOT_READ check for that
// module (the lint can't peer inside the helper). Keep the list
// short and explicit; expanding it weakens the lint.
const WHOLESALE_HELPERS = ['coerceAggregations'];

interface DriftIssue {
  type: 'DECLARED_NOT_READ' | 'READ_NOT_DECLARED';
  module: string;
  paramId: string;
  /** For DECLARED_NOT_READ — the spec name that owns the orphan field. */
  transform?: string;
}

function readModule(mod: string): string {
  return readFileSync(path.join(COMPILER_DIR, `${mod}.ts`), 'utf-8');
}

function paramReadsInModule(source: string): Set<string> {
  // Match `state.params.foo` and `state.params['foo']` / `state.params["foo"]`.
  const re = /state\.params(?:\.([a-zA-Z_$][\w$]*)|\[\s*['"]([^'"]+)['"]\s*\])/g;
  const reads = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    reads.add(m[1] ?? m[2]);
  }
  return reads;
}

function moduleConsumesAllParams(source: string): boolean {
  // (a) Wholesale helper (e.g. coerceAggregations(state.params))
  for (const fn of WHOLESALE_HELPERS) {
    const re = new RegExp(`\\b${fn}\\s*\\(\\s*state\\.params\\s*[,)]`);
    if (re.test(source)) return true;
  }
  // (b) Dynamic param indexing (e.g. predicateStep factory uses
  // `state.params[fieldId]` where `fieldId` is a runtime variable).
  // The lint can't statically know which keys are accessed; opt the
  // whole module out of DECLARED_NOT_READ.
  if (/state\.params\[\s*(?!['"])/.test(source)) return true;
  return false;
}

/** Build a map: transform-name → module-it-lives-in by parsing each
 *  module's `export const X_COMPILERS = { 'Name': fn, ... }` block. */
function buildTransformToModule(): Map<string, string> {
  const map = new Map<string, string>();
  for (const mod of COMPILER_MODULES) {
    const src = readModule(mod);
    const exportMatch = src.match(
      /export\s+const\s+\w+_COMPILERS\s*=\s*\{([\s\S]*?)\}\s*as\s+const/,
    );
    if (!exportMatch) continue;
    const body = exportMatch[1];
    const keyRe = /['"]([^'"]+)['"]\s*:/g;
    let km: RegExpExecArray | null;
    while ((km = keyRe.exec(body)) !== null) {
      map.set(km[1], mod);
    }
  }
  return map;
}

const transformToModule = buildTransformToModule();
const moduleSourceCache = new Map<string, string>();
function getModuleSource(mod: string): string {
  let src = moduleSourceCache.get(mod);
  if (src === undefined) {
    src = readModule(mod);
    moduleSourceCache.set(mod, src);
  }
  return src;
}

const issues: DriftIssue[] = [];

// ── 1. DECLARED_NOT_READ — per spec ────────────────────────────────
for (const spec of TRANSFORMS) {
  const mod = transformToModule.get(spec.name);
  if (!mod) continue; // spec without registered compiler — skip
  const src = getModuleSource(mod);
  if (moduleConsumesAllParams(src)) continue; // wholesale opt-out
  const reads = paramReadsInModule(src);
  for (const field of spec.fields) {
    if (!reads.has(field.id)) {
      issues.push({
        type: 'DECLARED_NOT_READ',
        module: mod,
        paramId: field.id,
        transform: spec.name,
      });
    }
  }
}

// ── 2. READ_NOT_DECLARED — per module ──────────────────────────────
const moduleToDeclaredIds = new Map<string, Set<string>>();
for (const spec of TRANSFORMS) {
  const mod = transformToModule.get(spec.name);
  if (!mod) continue;
  let set = moduleToDeclaredIds.get(mod);
  if (!set) {
    set = new Set();
    moduleToDeclaredIds.set(mod, set);
  }
  for (const f of spec.fields) set.add(f.id);
}
for (const mod of COMPILER_MODULES) {
  const reads = paramReadsInModule(getModuleSource(mod));
  const declared = moduleToDeclaredIds.get(mod) ?? new Set<string>();
  for (const read of reads) {
    if (!declared.has(read)) {
      issues.push({ type: 'READ_NOT_DECLARED', module: mod, paramId: read });
    }
  }
}

// ── Report ─────────────────────────────────────────────────────────

if (issues.length === 0) {
  console.log(`✓ Spec/compiler drift: clean (${TRANSFORMS.length} transforms, ${COMPILER_MODULES.length} modules).`);
  process.exit(0);
}

console.error(`✗ Spec/compiler drift detected (${issues.length} issue${issues.length === 1 ? '' : 's'}):`);
console.error('');

for (const issue of issues) {
  if (issue.type === 'DECLARED_NOT_READ') {
    console.error(`  [${issue.module}.ts] "${issue.transform}" declares field id "${issue.paramId}" in spec — compiler never reads state.params.${issue.paramId}`);
    console.error(`      → Either remove the field from the spec, or wire the compiler to read it.`);
  } else {
    console.error(`  [${issue.module}.ts] reads state.params.${issue.paramId} — no spec in this module declares it`);
    console.error(`      → Either typo, orphan code, or add the field to the corresponding spec.`);
  }
}
console.error('');
console.error(`Run \`npx tsx scripts/check-spec-compiler-drift.ts\` after fixing to re-validate.`);
process.exit(1);
