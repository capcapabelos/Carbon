/* eslint-disable no-console */
// scripts/check-sdk-spec.ts
//
// Phase 8 hardening — drift validator for docs/sdk-v1.openapi.yaml.
//
// Compares the OpenAPI spec against the canonical TS + Python
// declarations the runtime actually uses. Exits non-zero when
// either side drifts. Catches the most common omissions:
//
//   1. SdkErrorCode enum (spec) vs. SDK_ERROR_STATUS map
//      (lib/sdk/types.ts). Adding a new error code in code without
//      the spec — or vice versa — fails here.
//
//   2. Wire-level header constants. SDK_HEADER_* in lib/sdk/types.ts
//      must each correspond to a parameter or response header in
//      the spec.
//
//   3. Python SDK header constants (`_HEADER_*` in
//      services/jupyterhub/node-sdk/node/transforms.py) must match
//      the spec set as well — the kernel client speaks this wire
//      and any miss is a runtime hazard.
//
//   4. Spec must list every endpoint that lives under
//      app/api/sdk/v1/* (or app/api/sdk/internal/*) on disk. Adding
//      a route without documenting it fails here.
//
// Run with:  npx tsx scripts/check-sdk-spec.ts
//
// We deliberately do NOT codegen TS / Python types from the spec.
// That's a swamp for another day — this validator gives us the
// drift-detection benefit without the codegen lock-in.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';

const ROOT = path.resolve(__dirname, '..');
const SPEC_PATH = path.join(ROOT, 'docs', 'sdk-v1.openapi.yaml');
const TS_TYPES_PATH = path.join(ROOT, 'lib', 'sdk', 'types.ts');
const PY_TRANSFORMS_PATH = path.join(
  ROOT,
  'services',
  'jupyterhub',
  'node-sdk',
  'node',
  'transforms.py',
);
const SDK_ROUTES_DIR = path.join(ROOT, 'app', 'api', 'sdk');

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
// Load the spec
// ─────────────────────────────────────────────────────────────────

const specText = readFileSync(SPEC_PATH, 'utf-8');
const spec = parseYaml(specText) as {
  openapi?: string;
  paths?: Record<string, Record<string, unknown>>;
  components?: {
    schemas?: Record<string, { enum?: unknown[]; [k: string]: unknown }>;
    parameters?: Record<string, { name?: string; in?: string }>;
    headers?: Record<string, unknown>;
  };
};

if (!spec || typeof spec !== 'object') {
  console.error('FATAL: openapi YAML does not parse');
  process.exit(2);
}
if (!spec.openapi || !spec.openapi.startsWith('3.')) {
  record('spec', `unexpected openapi version: ${spec.openapi}`);
}

// ─────────────────────────────────────────────────────────────────
// Check 1 — SdkErrorCode enum vs. SDK_ERROR_STATUS map
// ─────────────────────────────────────────────────────────────────

const tsTypesText = readFileSync(TS_TYPES_PATH, 'utf-8');

const specErrorCodes = new Set<string>(
  ((spec.components?.schemas?.SdkErrorCode?.enum ?? []) as unknown[]).map(
    (v) => String(v),
  ),
);

// Extract SDK_ERROR_STATUS keys from the TS file. The map is one
// big object literal — pick lines like `  KEY_NAME: 401,`.
const statusBlockMatch = tsTypesText.match(
  /export\s+const\s+SDK_ERROR_STATUS[\s\S]*?\}\s*;/,
);
const tsErrorCodes = new Set<string>();
if (statusBlockMatch) {
  const statusBody = statusBlockMatch[0];
  const re = /^\s*([A-Z_]+):\s*\d{3}\s*,/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(statusBody)) !== null) {
    tsErrorCodes.add(m[1]);
  }
} else {
  record('ts/types', 'SDK_ERROR_STATUS map not found');
}

for (const code of specErrorCodes) {
  if (!tsErrorCodes.has(code)) {
    record(
      'errorcode/spec→ts',
      `${code} listed in spec but missing from SDK_ERROR_STATUS in lib/sdk/types.ts`,
    );
  }
}
for (const code of tsErrorCodes) {
  if (!specErrorCodes.has(code)) {
    record(
      'errorcode/ts→spec',
      `${code} present in SDK_ERROR_STATUS but missing from spec SdkErrorCode enum`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────
// Check 2 — TS header constants vs. spec parameters/headers
// ─────────────────────────────────────────────────────────────────

const tsHeaderConstants = new Set<string>();
{
  const re = /export\s+const\s+(SDK_HEADER_[A-Z_]+)\s*=\s*['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tsTypesText)) !== null) {
    tsHeaderConstants.add(m[2].toLowerCase());
  }
}

// Pull every `name:` declared on a header parameter (in: header) or
// response header from the spec.
const specHeaderNames = new Set<string>();
for (const param of Object.values(spec.components?.parameters ?? {})) {
  if (param?.in === 'header' && typeof param.name === 'string') {
    specHeaderNames.add(param.name.toLowerCase());
  }
}
// Response headers under components.headers don't carry their own
// name — the key in the map is the canonical name.
for (const k of Object.keys(spec.components?.headers ?? {})) {
  // Spec `headers` keys are PascalCase aliases (e.g. XNodeAPI), not
  // the wire name. Skip — wire names appear in the per-response
  // header blocks. Walk paths for completeness.
}
// Walk paths and collect per-response header names too.
for (const pathItem of Object.values(spec.paths ?? {})) {
  for (const op of Object.values(pathItem) as Array<Record<string, unknown>>) {
    if (!op || typeof op !== 'object') continue;
    const responses = (op as { responses?: Record<string, { headers?: Record<string, unknown> }> })
      .responses ?? {};
    for (const r of Object.values(responses)) {
      for (const hname of Object.keys(r?.headers ?? {})) {
        specHeaderNames.add(hname.toLowerCase());
      }
    }
  }
}

for (const h of tsHeaderConstants) {
  if (!specHeaderNames.has(h)) {
    record(
      'header/ts→spec',
      `${h} declared in lib/sdk/types.ts (SDK_HEADER_*) but never appears in the spec`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────
// Check 3 — Python SDK header constants must match spec
// ─────────────────────────────────────────────────────────────────

const pyText = readFileSync(PY_TRANSFORMS_PATH, 'utf-8');
const pyHeaders = new Set<string>();
{
  const re = /^\s*_HEADER_[A-Z_]+\s*=\s*"([^"]+)"/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(pyText)) !== null) {
    pyHeaders.add(m[1].toLowerCase());
  }
}
for (const h of pyHeaders) {
  if (!specHeaderNames.has(h)) {
    record(
      'header/py→spec',
      `${h} declared in services/jupyterhub/node-sdk/node/transforms.py (_HEADER_*) but never appears in the spec`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────
// Check 4 — every route on disk must appear in the spec paths
// ─────────────────────────────────────────────────────────────────

function walkRoutes(dir: string, prefix: string, out: string[]): void {
  if (!statSync(dir).isDirectory()) return;
  for (const ent of readdirSync(dir)) {
    const full = path.join(dir, ent);
    const st = statSync(full);
    if (st.isDirectory()) {
      // Convert [param] segments to {param} for OpenAPI alignment.
      const seg = ent.replace(/^\[(.+)]$/, '{$1}');
      walkRoutes(full, prefix + '/' + seg, out);
    } else if (ent === 'route.ts') {
      out.push(prefix || '/');
    }
  }
}

const fsRoutes: string[] = [];
walkRoutes(SDK_ROUTES_DIR, '', fsRoutes);

// The spec's paths keys are normalised relative to the `/api/sdk`
// server, e.g. `/v1/datasets/{nameOrId}/schema`. The on-disk routes
// live at `app/api/sdk/...`. Strip the leading `/v1` or `/internal`
// from on-disk paths to make them comparable.
function normaliseFsRoute(p: string): string {
  // Inputs look like `/v1/datasets/{nameOrId}/schema` already because
  // we walked from `app/api/sdk` and segmented through `[id]` → `{id}`.
  return p;
}

const specRoutes = new Set<string>(Object.keys(spec.paths ?? {}));
for (const r of fsRoutes) {
  const norm = normaliseFsRoute(r);
  if (!specRoutes.has(norm)) {
    record(
      'route/fs→spec',
      `${norm} (route.ts on disk) is not documented in spec paths`,
    );
  }
}

// Inverse: spec lists a path that doesn't exist on disk.
const fsRouteSet = new Set(fsRoutes.map(normaliseFsRoute));
for (const r of specRoutes) {
  if (!fsRouteSet.has(r)) {
    record(
      'route/spec→fs',
      `${r} is documented in the spec but no matching route.ts exists`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────
// Report
// ─────────────────────────────────────────────────────────────────

console.log('SDK spec drift check');
console.log('────────────────────');
console.log(`Spec:        ${path.relative(ROOT, SPEC_PATH)}`);
console.log(`Endpoints:   ${specRoutes.size} in spec | ${fsRouteSet.size} on disk`);
console.log(`Error codes: ${specErrorCodes.size} in spec | ${tsErrorCodes.size} in TS`);
console.log(`Headers:     ${specHeaderNames.size} in spec | ${tsHeaderConstants.size} in TS | ${pyHeaders.size} in Python SDK`);

if (drifts.length === 0) {
  console.log('\n✓ No drift detected — spec, TS, Python and on-disk routes agree.');
  process.exit(0);
}

console.error(`\n✗ ${drifts.length} drift item(s) detected:\n`);
for (const d of drifts) {
  console.error(`  [${d.area}] ${d.detail}`);
}
process.exit(1);
