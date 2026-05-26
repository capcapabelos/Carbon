/* eslint-disable no-console */
// scripts/check-ml-contracts.ts
//
// Phase 0 drift validator for the Node Trainer contract.
//
// Compares the TypeScript (Zod) and Python (Pydantic) declarations
// of TrainRequest v2 to make sure they stay in lockstep. Catches the
// kind of drift that's painful to debug at runtime:
//
//   1. Catalog literal sets (metrics, presets, model types, frequency
//      aliases) defined on one side but not the other.
//   2. Mismatched values within a catalog (e.g. dropped or renamed
//      member on one side).
//   3. Top-level fields on TrainRequestV2 present in one declaration
//      but missing in the other.
//
// We don't (yet) try to codegen one side from the other. The two
// surfaces are small enough that hand-mirroring + this validator is
// less hassle than a codegen toolchain.
//
// Pattern: text-level extraction. We parse the two files as text and
// pull out the enums + the root field list with regex. The schemas
// are small and the patterns are unambiguous (closed enums, no
// computed values, no string interpolation in literal lists).
//
// Run with:  npx tsx scripts/check-ml-contracts.ts

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const TS_PATH = path.join(ROOT, 'lib', 'ml', 'contracts', 'train-v2.ts');
const PY_PATH = path.join(
  ROOT,
  'services',
  'ml-runner',
  'app',
  'contracts',
  'train_v2.py',
);

// ─────────────────────────────────────────────────────────────────
// Diagnostics accumulator
// ─────────────────────────────────────────────────────────────────

interface Drift {
  area: string;
  detail: string;
}
const drifts: Drift[] = [];
function record(area: string, detail: string): void {
  drifts.push({ area, detail });
}

// ─────────────────────────────────────────────────────────────────
// Sanity: both files exist
// ─────────────────────────────────────────────────────────────────

for (const p of [TS_PATH, PY_PATH]) {
  if (!existsSync(p)) {
    console.error(`FATAL: contract file missing: ${p}`);
    process.exit(2);
  }
}
const tsSrc = readFileSync(TS_PATH, 'utf-8');
const pySrc = readFileSync(PY_PATH, 'utf-8');

// ─────────────────────────────────────────────────────────────────
// 1. Extract catalogs (enums of string literals)
// ─────────────────────────────────────────────────────────────────
//
// TS:   export const NameEnum = z.enum([...string-literal-list...]);
// PY:   Name = Literal[...string-literal-list...]
//       Name: TypeAlias = Literal[...]          (also tolerated)
//
// We normalize Python names by stripping a trailing pseudo-suffix —
// the TS side uses ``XxxEnum`` consistently while Python uses bare
// names (``XxxMetric``, ``Purpose``). Reconciliation table below.

const PY_TO_TS_NAME: Record<string, string> = {
  Purpose: 'PurposeEnum',
  ForecastEvaluationMetric: 'ForecastEvaluationMetricEnum',
  ForecastTrainingPreset: 'ForecastTrainingPresetEnum',
  ForecastMissingFillStrategy: 'ForecastMissingFillStrategyEnum',
  ForecastFrequencyUnit: 'ForecastFrequencyUnitEnum',
  ForecastNumericAgg: 'ForecastNumericAggEnum',
  ForecastCategoricalAgg: 'ForecastCategoricalAggEnum',
  ForecastModelType: 'ForecastModelTypeEnum',
  TabularPreset: 'TabularPresetEnum',
  TabularModelType: 'TabularModelTypeEnum',
  RegressionEvaluationMetric: 'RegressionEvaluationMetricEnum',
  ClassificationEvaluationMetric: 'ClassificationEvaluationMetricEnum',
  ColumnSelectionMode: 'ColumnSelectionModeEnum',
  // SSE event catalogs (Phase 2)
  TrainV2Phase: 'TrainV2PhaseEnum',
  TrainV2ArtifactKind: 'TrainV2ArtifactKindEnum',
};

function parseLiteralList(raw: string): string[] {
  // Strip whitespace, comments, and trailing commas; return string literals.
  const out: string[] = [];
  // Match quoted strings (both single and double quotes).
  const re = /(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    out.push(m[1] ?? m[2] ?? '');
  }
  return out;
}

function extractTsEnums(src: string): Map<string, string[]> {
  const enums = new Map<string, string[]>();
  // export const FooEnum = z.enum([ ...literals... ]);
  const re = /export const (\w+Enum)\s*=\s*z\.enum\(\[([\s\S]*?)\]\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    enums.set(m[1], parseLiteralList(m[2]));
  }
  return enums;
}

function extractPyEnums(src: string): Map<string, string[]> {
  const enums = new Map<string, string[]>();
  // Name = Literal[ ...literals... ]   (multi-line tolerated)
  const re = /^(\w+)\s*=\s*Literal\[([\s\S]*?)\]/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    enums.set(m[1], parseLiteralList(m[2]));
  }
  return enums;
}

const tsEnums = extractTsEnums(tsSrc);
const pyEnums = extractPyEnums(pySrc);

// Cross-check: each Python enum must map to a TS enum with the same
// (ordered) value set.
for (const [pyName, pyValues] of pyEnums.entries()) {
  const tsName = PY_TO_TS_NAME[pyName];
  if (!tsName) {
    record('enum.mapping', `Python catalog '${pyName}' has no entry in PY_TO_TS_NAME — add it to scripts/check-ml-contracts.ts`);
    continue;
  }
  const tsValues = tsEnums.get(tsName);
  if (!tsValues) {
    record('enum.missing-ts', `Python catalog ${pyName} declared but TS counterpart ${tsName} missing in train-v2.ts`);
    continue;
  }
  if (tsValues.length !== pyValues.length) {
    record(
      'enum.size',
      `${pyName} has ${pyValues.length} values in Python and ${tsValues.length} in TS (${tsName})`,
    );
  }
  const pySet = new Set(pyValues);
  const tsSet = new Set(tsValues);
  const onlyPy = pyValues.filter(v => !tsSet.has(v));
  const onlyTs = tsValues.filter(v => !pySet.has(v));
  if (onlyPy.length > 0) {
    record('enum.only-python', `${pyName}: values only in Python: ${onlyPy.join(', ')}`);
  }
  if (onlyTs.length > 0) {
    record('enum.only-ts', `${pyName}: values only in TS (${tsName}): ${onlyTs.join(', ')}`);
  }
}

// And vice-versa: every TS enum referenced in the mapping table must
// be present (drift in the other direction).
const tsExpectedNames = new Set(Object.values(PY_TO_TS_NAME));
for (const tsName of tsExpectedNames) {
  if (!tsEnums.has(tsName)) {
    record('enum.missing-ts-decl', `Mapping table expects TS enum ${tsName} but it's missing from train-v2.ts`);
  }
}

// ─────────────────────────────────────────────────────────────────
// 2. Extract TrainRequestV2 root field set
// ─────────────────────────────────────────────────────────────────
//
// Compare the *names* of top-level fields. Type-level drift (e.g. a
// field being nullable on one side only) is out of scope here — that's
// caught by the round-trip test in services/ml-runner/tests.
//
// TS: TrainRequestV2Schema = z.object({ ...key: ... }).superRefine(…)
// PY: class TrainRequestV2(BaseModel): … snake-case attributes …

function extractTsRootFields(src: string): Set<string> {
  // Find the z.object({...}) immediately following TrainRequestV2Schema =.
  const start = src.indexOf('TrainRequestV2Schema');
  if (start < 0) return new Set();
  const objIdx = src.indexOf('z.object({', start);
  if (objIdx < 0) return new Set();
  // Match balanced braces from objIdx + 'z.object('.length (which is 9).
  let depth = 0;
  let i = objIdx + 'z.object('.length;
  let bodyStart = -1;
  let bodyEnd = -1;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') {
      if (depth === 0) bodyStart = i + 1;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        bodyEnd = i;
        break;
      }
    }
  }
  if (bodyStart < 0 || bodyEnd < 0) return new Set();
  const body = src.slice(bodyStart, bodyEnd);
  // Match `keyname:` at the start of a line (modulo whitespace). Skip
  // anything inside nested {…}; we already constrained to top-level
  // by balanced-brace extraction.
  const fields = new Set<string>();
  let nested = 0;
  let token = '';
  let atKeyPos = true;
  for (const ch of body) {
    if (ch === '{' || ch === '[' || ch === '(') {
      nested++;
      token = '';
      atKeyPos = false;
      continue;
    }
    if (ch === '}' || ch === ']' || ch === ')') {
      nested--;
      token = '';
      continue;
    }
    if (nested > 0) continue;
    if (ch === ',') {
      token = '';
      atKeyPos = true;
      continue;
    }
    if (ch === ':' && atKeyPos) {
      const name = token.trim();
      if (/^[a-z_][a-z0-9_]*$/.test(name)) fields.add(name);
      token = '';
      atKeyPos = false;
      continue;
    }
    if (ch === '\n') {
      if (token.trim().length === 0) atKeyPos = true;
      continue;
    }
    token += ch;
  }
  return fields;
}

function extractPyRootFields(src: string): Set<string> {
  // Locate the class block: from "class TrainRequestV2(BaseModel):"
  // up to the next top-level `class ` or end of file. JS regex has no
  // `\Z`, so we slice manually and stop at the next class header.
  const start = src.indexOf('class TrainRequestV2(BaseModel):');
  if (start < 0) return new Set();
  const tail = src.slice(start);
  const nextClass = tail.search(/\nclass\s+\w+/);
  const body = nextClass > 0 ? tail.slice(0, nextClass) : tail;
  const fields = new Set<string>();
  for (const line of body.split('\n')) {
    // Stop at the validator block; class attributes only.
    if (/@model_validator/.test(line)) break;
    const fm = line.match(/^\s{4}([a-z_][a-z0-9_]*)\s*:/);
    if (fm) fields.add(fm[1]);
  }
  return fields;
}

const tsFields = extractTsRootFields(tsSrc);
const pyFields = extractPyRootFields(pySrc);

// `model_config` is a Pydantic v2 sentinel, not a wire field — ignore.
pyFields.delete('model_config');

const onlyTsFields = [...tsFields].filter(f => !pyFields.has(f));
const onlyPyFields = [...pyFields].filter(f => !tsFields.has(f));
if (onlyTsFields.length > 0) {
  record('root.only-ts', `TrainRequestV2 fields only in TS: ${onlyTsFields.join(', ')}`);
}
if (onlyPyFields.length > 0) {
  record('root.only-py', `TrainRequestV2 fields only in Python: ${onlyPyFields.join(', ')}`);
}

// ─────────────────────────────────────────────────────────────────
// 3. Verify CONFIG_VERSION agreement
// ─────────────────────────────────────────────────────────────────

const tsVerMatch = tsSrc.match(/CONFIG_VERSION\s*=\s*(\d+)/);
const pyVerMatch = pySrc.match(/CONFIG_VERSION\s*=\s*(\d+)/);
if (!tsVerMatch || !pyVerMatch) {
  record('version', 'CONFIG_VERSION declaration missing from one of the contract files');
} else if (tsVerMatch[1] !== pyVerMatch[1]) {
  record(
    'version',
    `CONFIG_VERSION mismatch: TS=${tsVerMatch[1]} vs Python=${pyVerMatch[1]}`,
  );
}

// ─────────────────────────────────────────────────────────────────
// Report
// ─────────────────────────────────────────────────────────────────

if (drifts.length === 0) {
  const enumCount = pyEnums.size;
  const fieldCount = pyFields.size;
  console.log(
    `OK — TrainRequestV2 contract aligned: ${enumCount} catalogs, ${fieldCount} root fields, version ${pyVerMatch?.[1]}.`,
  );
  process.exit(0);
}

console.error(`DRIFT DETECTED — ${drifts.length} issue(s):\n`);
for (const d of drifts) {
  console.error(`  [${d.area}] ${d.detail}`);
}
console.error('\nFix train-v2.ts and train_v2.py and re-run check:ml-contracts.');
process.exit(1);
