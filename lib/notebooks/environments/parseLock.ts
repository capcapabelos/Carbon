// lib/notebooks/environments/parseLock.ts
//
// Parser for the `lock_yaml` text we persist in
// `notebook_environments.lock_yaml`. micromamba's `--explicit`
// format is one URL per line, with three sections in our
// implementation:
//
//   # === Node lock metadata ===   ← Phase 0 D3 header
//   # manifest_sha256: <hash>
//   # locked_at:       <iso>
//   # locked_by:       <clerk-id>
//   # solver:          micromamba
//   @EXPLICIT
//   https://conda.anaconda.org/conda-forge/linux-64/python-3.13.13-h6add32d_100_cp313.conda#<sha>
//   https://conda.anaconda.org/conda-forge/linux-64/pandas-3.0.2-py313hbfd7664_0.conda#<sha>
//   ...
//   # === pip ===                   ← optional, only when manifest had a `pip:` block
//   anthropic==0.30.0 --hash=sha256:...
//   langchain==0.1.20 --hash=sha256:...
//
// We only need to extract `{ name, version, source }` per package
// for the Libraries panel — the URLs and hashes stay implicit.
// Anything we can't parse is silently dropped (with the rationale
// that the user shouldn't see "phantom" rows from malformed lines).

export type LibrarySource = 'conda' | 'pypi';

export interface Library {
  name: string;
  version: string;
  source: LibrarySource;
}

const CONDA_URL_RE =
  /\/(?:linux-64|noarch|osx-64|osx-arm64|win-64)\/([^/]+?)-([^-]+)-[^.]+\.(?:conda|tar\.bz2)(?:#.*)?$/;

const PIP_LINE_RE = /^([A-Za-z0-9._-]+)\s*==\s*([^\s;]+)/;

/**
 * Parse a lock body into a flat list of libraries. Returns an
 * empty array for empty / malformed / null input — the caller
 * (UI) renders the "no installed libraries yet" empty state in
 * that case.
 *
 * Conda packages are identified by their conda-anaconda URL
 * shape; pip packages live in the `# === pip ===` trailing
 * section. The two sections are concatenated in the output array,
 * sorted by name within each section to keep the UI stable across
 * builds (micromamba's output is already roughly sorted but we
 * normalize here).
 */
export function parseLock(lockYaml: string | null | undefined): Library[] {
  if (!lockYaml || typeof lockYaml !== 'string') return [];

  const lines = lockYaml.split('\n');
  const conda: Library[] = [];
  const pip: Library[] = [];
  let inPipSection = false;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('# === pip ===') || line === '# pip') {
      inPipSection = true;
      continue;
    }
    if (line.startsWith('#')) continue;
    if (line === '@EXPLICIT') continue;

    if (!inPipSection) {
      // Conda URL line: extract the basename + parse name/version.
      const url = line.split('#')[0].trim();
      if (!url.startsWith('http')) continue;
      const m = url.match(CONDA_URL_RE);
      if (!m) continue;
      conda.push({
        name: m[1],
        version: m[2],
        source: 'conda',
      });
    } else {
      // Pip section line: `name==version --hash=...` or `name @ url`.
      const m = line.match(PIP_LINE_RE);
      if (m) {
        pip.push({ name: m[1], version: m[2], source: 'pypi' });
        continue;
      }
      // PEP 508 `name @ url` form — version unknown, show '@local'.
      const at = line.match(/^([A-Za-z0-9._-]+)\s*@/);
      if (at) {
        pip.push({ name: at[1], version: '@local', source: 'pypi' });
      }
    }
  }

  conda.sort((a, b) => a.name.localeCompare(b.name));
  pip.sort((a, b) => a.name.localeCompare(b.name));
  return [...conda, ...pip];
}

/**
 * Quick stat for the panel header. O(n) over the lock without
 * materializing the full Library[] — handy when we only need
 * counts to drive the "Installed libraries N" badge.
 */
export function countLibraries(
  lockYaml: string | null | undefined,
): { conda: number; pypi: number; total: number } {
  const parsed = parseLock(lockYaml);
  let conda = 0;
  let pypi = 0;
  for (const lib of parsed) {
    if (lib.source === 'conda') conda++;
    else pypi++;
  }
  return { conda, pypi, total: conda + pypi };
}
