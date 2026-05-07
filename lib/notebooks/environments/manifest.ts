// lib/notebooks/environments/manifest.ts
//
// Manifest parser, validator, and normalizer.
//
// Pipeline:
//
//   raw YAML text  ──parse──▶  AST  ──validate──▶  ParsedManifest
//                                                     │
//                                                     │ + required pkgs
//                                                     ▼
//                                              normalized YAML
//
// Normalization is deterministic: same input → same output bytes.
// That keeps lock-cache hits stable (a manifest hash that flips
// because we re-ordered keys would invalidate cached locks for no
// real reason). We use `yaml` (not `js-yaml`) because it preserves
// document structure better and lets us round-trip with comments.
//
// Validation is structural only — we DON'T resolve packages here.
// Real solve happens in Phase 2's env-builder via micromamba.
// What we catch at this layer:
//
//   · Syntactic YAML errors (the parser throws → friendly error).
//   · Missing or empty `dependencies`.
//   · Non-string conda deps (e.g. someone wrote `pandas: 3.0`
//     instead of `- pandas=3.0`).
//   · Multiple `python=` pins.
//   · `pip:` group with non-string entries.
//   · Channels list with non-string entries.

import YAML from 'yaml';
import type {
  ManifestValidationIssue,
  ManifestValidationResult,
  ParsedManifest,
} from './types';
import {
  DEFAULT_CHANNELS,
  DEFAULT_PYTHON_VERSION,
  REQUIRED_CONDA_PACKAGES,
  REQUIRED_PIP_PACKAGES,
} from './defaults';

const PYTHON_PIN_RE = /^python(?:[=<>!~ ].*)?$/i;

/**
 * Parse + structurally validate + normalize a manifest YAML.
 * Returns `{ ok: false, issues, normalizedYaml: null }` if the
 * structure is unrecoverable; the caller (an API endpoint or the
 * env-builder service) should surface the issues to the user
 * without persisting the broken manifest.
 *
 * On success, `normalizedYaml` is what we persist — possibly with
 * required packages auto-appended.
 */
export function validateManifest(rawYaml: string): ManifestValidationResult {
  const issues: ManifestValidationIssue[] = [];

  if (typeof rawYaml !== 'string' || rawYaml.trim().length === 0) {
    issues.push({ severity: 'error', message: 'Manifest is empty.' });
    return { ok: false, parsed: null, issues, normalizedYaml: null };
  }
  if (rawYaml.length > 64 * 1024) {
    // 64 KB is generous — a typical manifest is ~500 bytes. The
    // cap protects the DB column from accidental paste-bombs.
    issues.push({
      severity: 'error',
      message: 'Manifest is too large (max 64 KB).',
    });
    return { ok: false, parsed: null, issues, normalizedYaml: null };
  }

  let raw: unknown;
  try {
    raw = YAML.parse(rawYaml);
  } catch (err) {
    issues.push({
      severity: 'error',
      message: err instanceof Error ? `YAML parse error: ${err.message}` : 'YAML parse error',
    });
    return { ok: false, parsed: null, issues, normalizedYaml: null };
  }

  if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) {
    issues.push({
      severity: 'error',
      message: 'Manifest must be a YAML mapping at the top level.',
    });
    return { ok: false, parsed: null, issues, normalizedYaml: null };
  }

  const root = raw as Record<string, unknown>;

  // ── channels ────────────────────────────────────────────────
  let channels: string[];
  if (root.channels === undefined) {
    channels = [...DEFAULT_CHANNELS];
  } else if (Array.isArray(root.channels)) {
    channels = [];
    for (const c of root.channels) {
      if (typeof c !== 'string' || c.trim().length === 0) {
        issues.push({
          severity: 'error',
          message: '`channels` must be a list of non-empty strings.',
          near: typeof c === 'string' ? c : JSON.stringify(c),
        });
        continue;
      }
      channels.push(c.trim());
    }
    if (channels.length === 0) {
      channels = [...DEFAULT_CHANNELS];
    }
  } else {
    issues.push({
      severity: 'error',
      message: '`channels` must be a list of strings (or omitted entirely).',
    });
    return { ok: false, parsed: null, issues, normalizedYaml: null };
  }

  // ── dependencies ────────────────────────────────────────────
  if (!Array.isArray(root.dependencies)) {
    issues.push({
      severity: 'error',
      message: '`dependencies` is required and must be a YAML list.',
    });
    return { ok: false, parsed: null, issues, normalizedYaml: null };
  }
  if (root.dependencies.length === 0) {
    issues.push({
      severity: 'error',
      message: '`dependencies` must include at least one package.',
    });
    return { ok: false, parsed: null, issues, normalizedYaml: null };
  }

  const condaDeps: string[] = [];
  const pipDeps: string[] = [];
  let pythonPinSeen = false;

  for (const entry of root.dependencies) {
    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (trimmed.length === 0) {
        issues.push({
          severity: 'error',
          message: 'Empty dependency entry.',
        });
        continue;
      }
      if (PYTHON_PIN_RE.test(trimmed.split(/[=<>!~ ]/)[0])) {
        if (pythonPinSeen) {
          issues.push({
            severity: 'error',
            message: 'Manifest may contain only one `python=` pin.',
            near: trimmed,
          });
          continue;
        }
        pythonPinSeen = true;
      }
      condaDeps.push(trimmed);
      continue;
    }

    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      // The only object form we accept is the pip sub-section.
      const obj = entry as Record<string, unknown>;
      const keys = Object.keys(obj);
      if (keys.length !== 1 || keys[0] !== 'pip') {
        issues.push({
          severity: 'error',
          message:
            'Object dependency entries must be a `pip:` group only. Got: ' +
            keys.join(', '),
        });
        continue;
      }
      const pipList = obj.pip;
      if (!Array.isArray(pipList)) {
        issues.push({
          severity: 'error',
          message: '`pip:` must be a YAML list.',
        });
        continue;
      }
      for (const pipEntry of pipList) {
        if (typeof pipEntry !== 'string' || pipEntry.trim().length === 0) {
          issues.push({
            severity: 'error',
            message: 'Each `pip:` entry must be a non-empty string.',
            near: typeof pipEntry === 'string' ? pipEntry : JSON.stringify(pipEntry),
          });
          continue;
        }
        pipDeps.push(pipEntry.trim());
      }
      continue;
    }

    issues.push({
      severity: 'error',
      message:
        'Dependency entries must be strings (e.g. `pandas`, `pandas=3.0`) or a `pip:` group.',
      near: JSON.stringify(entry),
    });
  }

  if (issues.some((i) => i.severity === 'error')) {
    return { ok: false, parsed: null, issues, normalizedYaml: null };
  }

  // ── inject required packages ───────────────────────────────
  // ipykernel: silently appended if absent. The user can override
  // with a version pin (e.g. `ipykernel=6.30`) and we won't dup.
  for (const required of REQUIRED_CONDA_PACKAGES) {
    const baseName = required.split(/[=<>!~ ]/)[0];
    const has = condaDeps.some((d) => d.split(/[=<>!~ ]/)[0] === baseName);
    if (!has) {
      condaDeps.push(required);
      issues.push({
        severity: 'warning',
        message: `Auto-added required package "${required}". Without it the kernel cannot register.`,
      });
    }
  }
  for (const required of REQUIRED_PIP_PACKAGES) {
    const baseName = required.split(/[ @<>=]/)[0];
    const has = pipDeps.some((d) => d.split(/[ @<>=]/)[0] === baseName);
    if (!has) {
      pipDeps.push(required);
      issues.push({
        severity: 'warning',
        message: `Auto-added required pip package "${baseName}". The notebook needs it to import the Node SDK.`,
      });
    }
  }

  // ── derive python version (advisory) ─────────────────────
  let pythonVersion: string | null = null;
  for (const d of condaDeps) {
    const baseName = d.split(/[=<>!~ ]/)[0];
    if (baseName.toLowerCase() === 'python') {
      const m = d.match(/^python\s*=\s*([0-9][0-9.]*)/i);
      pythonVersion = m ? m[1] : null;
      break;
    }
  }

  // ── normalize back to YAML (deterministic shape) ────────
  const normalized = serializeManifest({
    channels,
    dependencies: pipDeps.length > 0
      ? [...condaDeps, { pip: pipDeps }]
      : condaDeps,
    pythonVersion: pythonVersion ?? DEFAULT_PYTHON_VERSION,
  });

  return {
    ok: true,
    parsed: {
      channels,
      dependencies: pipDeps.length > 0
        ? [...condaDeps, { pip: pipDeps }]
        : condaDeps,
      pythonVersion,
    },
    issues,
    normalizedYaml: normalized,
  };
}

/**
 * Serializes a parsed manifest back to YAML. Deterministic: same
 * input → same bytes. Used both as the normalize step in
 * validateManifest and standalone for the env-builder when it
 * persists a freshly resolved manifest.
 */
export function serializeManifest(manifest: ParsedManifest): string {
  const out = new YAML.Document();
  out.commentBefore =
    ' Notebook environment manifest.\n' +
    ' Edit packages below and click Build to apply changes.';
  const root: Record<string, unknown> = {
    channels: manifest.channels,
    dependencies: manifest.dependencies,
  };
  out.contents = out.createNode(root);
  return out.toString({ indent: 2, lineWidth: 0 });
}

/**
 * SHA-256 hash of the normalized manifest. Used as the cache key
 * for the env-builder's solver — two notebooks with identical
 * manifests should resolve to the same lock without two solver
 * runs. Implementation uses Web Crypto so it works in Edge / Node
 * runtimes alike.
 */
export async function hashManifest(normalizedYaml: string): Promise<string> {
  const data = new TextEncoder().encode(normalizedYaml);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
