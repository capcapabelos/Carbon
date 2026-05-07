// lib/notebooks/environments/defaults.ts
//
// The default manifest seeded on notebook creation. MUST stay in
// sync with the backfill block in
// supabase/migrations/20260630_notebook_environments.sql — the two
// generate identical bytes for existing notebooks (backfill) and
// new notebooks (this constant). A drift-detection unit test
// guards this in Phase 1's PR.
//
// Why this list (per Phase 0 D7):
//
//   · Light cold-start: heavy ML packages (sklearn, xgboost, torch)
//     are deliberately NOT here. Users opt in by editing the
//     manifest. This keeps the baseline build under a minute and
//     the on-disk env under ~600 MB.
//
//   · Covers the analytics-loop happy path: pandas + polars +
//     pyarrow for tabular work, numpy + scipy for numerics, requests
//     + fsspec for I/O, matplotlib + seaborn for the rare quick
//     plot, and ipykernel because without it the named server
//     can't register a kernel.
//
//   · `node-sdk` is pip-installed from a path inside the image
//     (/srv/node-sdk) so `from node.transforms import Dataset` works
//     without round-tripping a public PyPI publish.

export const DEFAULT_MANIFEST_YAML = `# Auto-generated default manifest. Edit packages here, then click Build.
channels:
  - conda-forge
dependencies:
  - python=3.13
  - ipykernel
  - jupyter-server
  - jupyterlab
  - jupyterhub
  - pandas
  - polars
  - pyarrow
  - numpy
  - scipy
  - requests
  - fsspec
  - matplotlib
  - seaborn
  - pip:
      - node-sdk @ file:///workspace/.node-sdk-source
`;

/**
 * Packages we silently append to a user's manifest if they're
 * missing. Without these the kernel can't register or the kernel
 * server (jupyterhub-singleuser) can't run, so leaving them out
 * is always a mistake.
 *
 * The values are minimum-viable strings; the user can override
 * them with a version pin (e.g. `ipykernel=6.30`) and that wins.
 *
 * Phase 4 added jupyter-server, jupyterlab, and jupyterhub: when
 * the spawner switch is enabled, the kernel runs FROM the per-
 * notebook env's `bin/jupyterhub-singleuser`, so the env must be
 * a complete singleuser-server runtime. Pre-Phase-4 envs without
 * these silently fall back to the baseline image at spawn time.
 */
export const REQUIRED_CONDA_PACKAGES: readonly string[] = [
  'ipykernel',
  'jupyter-server',
  'jupyterlab',
  'jupyterhub',
];

/** Same idea but for pip-installed required packages (path-installed
 *  node-sdk). Appended into the `pip:` sub-section.
 *
 *  The `file:///workspace/.node-sdk-source` path is the canonical
 *  publish location of the SDK on the shared Railway volume. The
 *  JupyterHub service's startup hook copies /srv/node-sdk (baked
 *  into the Hub image at build time) to that path, so the env-
 *  builder can pip-install the SDK from a path that's reachable
 *  from inside its own container too. */
export const REQUIRED_PIP_PACKAGES: readonly string[] = [
  'node-sdk @ file:///workspace/.node-sdk-source',
];

/** Default channel list when the user omits the `channels:` key. */
export const DEFAULT_CHANNELS: readonly string[] = ['conda-forge'];

/** Default Python version pinned in the manifest when the user
 *  doesn't specify one. The kernel image baseline aligns with this
 *  to keep the most common path cache-friendly. */
export const DEFAULT_PYTHON_VERSION = '3.13';
