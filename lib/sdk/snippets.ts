// lib/sdk/snippets.ts
//
// Phase 5 of the SDK hardening plan.
//
// Canonical, typed builders for the Python snippets the side-panel
// pickers inject into a notebook cell. Before this module the
// snippets were string templates duplicated inline across React
// components — every SDK API change forced a hunt-and-replace, and
// quoting was on the honour system (a dataset whose name contained
// a quote could break the snippet at runtime).
//
// Design tenets:
//
//   1. One module owns every Python string that mentions
//      ``node.transforms``. UI components import builders, not raw
//      template literals. When the SDK adds ``mode='append'`` or
//      renames a method, this is the only file that changes.
//
//   2. Every user-supplied string is escaped for Python syntax.
//      Dataset names (``Dataset.get("...")``) flow through
//      ``pythonStringLiteral`` so quotes / backslashes / unicode
//      stay literal. Variable names flow through
//      ``sanitizePythonIdentifier`` so a malformed name falls back
//      to a default rather than corrupting the cell.
//
//   3. Builders are pure functions. No I/O, no React, no client-only
//      APIs — usable from the server (e.g. /api/notebooks/lab/
//      insert-cell when it wants to validate / regenerate a snippet).
//
//   4. Output is plain text. Syntax-highlighted previews in the UI
//      stay decoration only; the canonical version goes to the kernel.

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

/** Materialisation format the kernel will use for ``read_table``.
 *  Adding a new value = MINOR bump (UI gains a new dropdown choice).
 *  Removing one = MAJOR (existing notebooks emit invalid Python). */
export type SnippetDatasetFormat = 'pandas' | 'polars';

/** Discriminator for ``buildDatasetWriteSnippet``. Tabular datasets
 *  write a DataFrame via ``write_table``; non-tabular (file-typed)
 *  datasets write a directory via ``upload_directory``. */
export type SnippetWriteKind = 'tabular' | 'non-tabular';

export interface DatasetReadSnippetOptions {
  /** The dataset's name (or UUID); becomes the argument to
   *  ``Dataset.get(...)`` after Python-string-literal escaping. */
  datasetName: string;
  /** Python variable name the result is bound to. Sanitised; falls
   *  back to ``'ds'`` if invalid. */
  varName?: string;
  /** ``'pandas'`` (default) or ``'polars'``. */
  format?: SnippetDatasetFormat;
  /** When ``true``, emits ``read_table(format=..., stream=True)`` —
   *  the Phase 3.2 streaming path. Default ``false``: legacy paginated
   *  read. The UI surfaces this as an opt-in for huge datasets. */
  stream?: boolean;
}

export interface DatasetWriteSnippetOptions {
  /** The dataset's name (or UUID); flows through Python-literal
   *  escaping into ``Dataset.get(...)``. */
  datasetName: string;
  /** Python variable name the ``Dataset`` handle is bound to.
   *  Defaults to ``'ds'``; sanitised. */
  varName?: string;
  kind: SnippetWriteKind;
  /** For ``kind='tabular'``: a Python expression — typically a
   *  variable name like ``df`` — passed straight to ``write_table``.
   *  Sanitised through ``sanitizePythonIdentifier``; falls back to
   *  ``'python_variable'`` if invalid.
   *
   *  For ``kind='non-tabular'``: a local filesystem path (string).
   *  Quoted as a Python string literal; falls back to
   *  ``'local_dir_or_file_path'`` if empty. */
  source?: string;
  /** Phase 1.2 optimistic-lock opt-in. When ``true``, the snippet
   *  emits ``write_table(..., if_unchanged=True)`` (or the equivalent
   *  for tabular writes), which captures the dataset's current
   *  ``current_transaction_id`` at open and refuses to commit if
   *  another writer moved it. */
  ifUnchanged?: boolean;
  /** Phase 3.1 strict-full opt-in. When ``true``, emits
   *  ``write_table(..., validation='strict-full')`` so every staged
   *  row is verified server-side against the inferred shape. */
  strictFull?: boolean;
}

export interface DatasetFilesDownloadSnippetOptions {
  datasetName: string;
  varName?: string;
}

export interface DatasetFilesUploadSnippetOptions {
  datasetName: string;
  varName?: string;
  /** Local path to upload; quoted as Python string literal. */
  path?: string;
  /** Phase 2.2 atomic batch (default ``true`` server-side). Emit
   *  ``atomic=False`` when the caller needs the legacy per-file
   *  upload (rare; surfaced as an "advanced" toggle in the UI). */
  atomic?: boolean;
}

// ─────────────────────────────────────────────────────────────────
// Escaping helpers
// ─────────────────────────────────────────────────────────────────

const PY_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PY_RESERVED = new Set([
  // Keywords + soft-reserveds we don't want to land in user code.
  // Source: Python 3.12 keyword module.
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await',
  'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except',
  'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is',
  'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try',
  'while', 'with', 'yield',
  'match', 'case',  // soft-reserveds
]);

/**
 * Render a Python string literal — handles quotes, backslashes, and
 * non-printable chars. We use ``JSON.stringify`` because Python's
 * string literal grammar is a superset of JSON's: every JSON string
 * is valid Python. The returned value INCLUDES the surrounding
 * double quotes.
 *
 *     pythonStringLiteral('hello "world"')  → '"hello \\"world\\""'
 */
export function pythonStringLiteral(value: string): string {
  return JSON.stringify(value ?? '');
}

/**
 * Validate / sanitise a Python identifier. Returns the value if it
 * looks like a legal name, otherwise returns ``fallback``. Reserved
 * keywords also reject (an earnest user variable can't be ``class``).
 */
export function sanitizePythonIdentifier(value: string | undefined, fallback: string): string {
  const trimmed = (value ?? '').trim();
  if (trimmed && PY_IDENT_RE.test(trimmed) && !PY_RESERVED.has(trimmed)) {
    return trimmed;
  }
  // The fallback is trusted — supplied by us, not user input — so we
  // don't recurse-sanitise. Keep it constant per call site.
  return fallback;
}

/**
 * Lossy snake-case derivation: convert any user-supplied display name
 * into a valid Python identifier. Used by the canvas-side "Analyze in
 * Jupyter" affordance + the side-panel pickers (DatasetsPanel) so the
 * generated snippet matches Foundry's pattern:
 *
 *     new_dataset_wed_may_20_2026_40738_pm = Dataset.get("…").read_table(…)
 *
 *   "New dataset (Wed May 20 2026)" → "new_dataset_wed_may_20_2026"
 *
 * Differs from ``sanitizePythonIdentifier`` (validate-or-fallback) by
 * actively transforming the input — never returns the fallback unless
 * the input has zero alphanumerics after stripping.
 */
export function derivePythonVarName(displayName: string | undefined, fallback = 'dataset'): string {
  let out = (displayName ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!out) return fallback;
  // Python identifiers can't start with a digit; prefix with the
  // fallback's "ds_" style marker so the result stays self-explanatory.
  if (/^[0-9]/.test(out)) out = `ds_${out}`;
  if (PY_RESERVED.has(out)) out = `${out}_`;
  return out;
}

const VALID_FORMATS: ReadonlySet<SnippetDatasetFormat> = new Set(['pandas', 'polars']);
function sanitizeFormat(raw: SnippetDatasetFormat | undefined): SnippetDatasetFormat {
  return raw && VALID_FORMATS.has(raw) ? raw : 'pandas';
}

// ─────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────

/** Every emitted snippet starts with this import line. Centralised
 *  so a future renamed module path lands in one place. */
export const SDK_IMPORT_LINE = 'from node.transforms import Dataset';

const DEFAULT_VAR_NAME = 'ds';
const DEFAULT_PYTHON_VAR = 'python_variable';
const DEFAULT_LOCAL_PATH = 'local_dir_or_file_path';

// ─────────────────────────────────────────────────────────────────
// Builders — read
// ─────────────────────────────────────────────────────────────────

/**
 * Build a ``Dataset.read_table`` snippet.
 *
 *     ds = Dataset.get("orders").read_table(format="pandas")
 */
export function buildDatasetReadSnippet(opts: DatasetReadSnippetOptions): string {
  const varName = sanitizePythonIdentifier(opts.varName, DEFAULT_VAR_NAME);
  const format = sanitizeFormat(opts.format);
  const datasetLit = pythonStringLiteral(opts.datasetName);
  const kwargs: string[] = [`format=${pythonStringLiteral(format)}`];
  if (opts.stream === true) kwargs.push('stream=True');

  return [
    SDK_IMPORT_LINE,
    '',
    `${varName} = Dataset.get(${datasetLit}).read_table(${kwargs.join(', ')})`,
  ].join('\n');
}

// ─────────────────────────────────────────────────────────────────
// Builders — write (tabular + non-tabular)
// ─────────────────────────────────────────────────────────────────

/**
 * Build a write snippet — either ``write_table(df)`` for tabular
 * datasets or ``upload_directory("path")`` for non-tabular ones.
 *
 *     ds = Dataset.get("daily_summary")
 *     ds.write_table(df, validation='strict-full', if_unchanged=True)
 *
 *     ds = Dataset.get("reports")
 *     ds.upload_directory("/work/outputs")
 */
export function buildDatasetWriteSnippet(opts: DatasetWriteSnippetOptions): string {
  const varName = sanitizePythonIdentifier(opts.varName, DEFAULT_VAR_NAME);
  const datasetLit = pythonStringLiteral(opts.datasetName);

  const lines: string[] = [
    SDK_IMPORT_LINE,
    '',
    `${varName} = Dataset.get(${datasetLit})`,
  ];

  if (opts.kind === 'tabular') {
    const sourceVar = sanitizePythonIdentifier(opts.source, DEFAULT_PYTHON_VAR);
    const args: string[] = [sourceVar];
    if (opts.strictFull === true) {
      args.push(`validation=${pythonStringLiteral('strict-full')}`);
    }
    if (opts.ifUnchanged === true) {
      args.push('if_unchanged=True');
    }
    lines.push(`${varName}.write_table(${args.join(', ')})`);
  } else {
    // non-tabular → upload_directory(path).
    const rawPath = (opts.source ?? '').trim();
    const pathLit = pythonStringLiteral(rawPath || DEFAULT_LOCAL_PATH);
    lines.push(`${varName}.upload_directory(${pathLit})`);
  }
  return lines.join('\n');
}

// ─────────────────────────────────────────────────────────────────
// Builders — files (download + upload variants)
// ─────────────────────────────────────────────────────────────────

/**
 * Build a snippet that downloads every file in a non-tabular dataset
 * to a temp directory.
 *
 *     ds = Dataset.get("my_upload")
 *     ds_files = ds.files().download()
 */
export function buildFilesDownloadSnippet(opts: DatasetFilesDownloadSnippetOptions): string {
  const varName = sanitizePythonIdentifier(opts.varName, DEFAULT_VAR_NAME);
  const datasetLit = pythonStringLiteral(opts.datasetName);
  return [
    SDK_IMPORT_LINE,
    '',
    `${varName} = Dataset.get(${datasetLit})`,
    `${varName}_files = ${varName}.files().download()`,
  ].join('\n');
}

/**
 * Build a snippet that uploads a local file or directory to a
 * non-tabular dataset.
 *
 *     ds = Dataset.get("reports")
 *     ds.upload_directory("/work/outputs")
 *
 * With ``atomic=false``, emits the legacy per-file path:
 *
 *     ds.upload_directory("/work/outputs", atomic=False)
 */
// ─────────────────────────────────────────────────────────────────
// Builders — ontology (ObjectType / Link)
// ─────────────────────────────────────────────────────────────────

export interface ObjectTypeReadSnippetOptions {
  objectTypeName: string;
  varName?: string;
}

export interface ObjectTypeUpsertSnippetOptions {
  objectTypeName: string;
  varName?: string;
}

export interface LinkCreateSnippetOptions {
  objectTypeName: string;
  varName?: string;
}

/**
 * Build an ``ObjectType.read()`` snippet.
 *
 *     node.ontology.get("Customer").read()
 */
export function buildObjectTypeRead(opts: ObjectTypeReadSnippetOptions): string {
  const otLit = pythonStringLiteral(opts.objectTypeName);
  return `node.ontology.get(${otLit}).read()`;
}

/**
 * Build an ``ObjectType.upsert()`` snippet.
 *
 *     node.ontology.get("Customer").upsert("id", "name", {})
 */
export function buildObjectTypeUpsert(opts: ObjectTypeUpsertSnippetOptions): string {
  const otLit = pythonStringLiteral(opts.objectTypeName);
  return `node.ontology.get(${otLit}).upsert("id", "name", {})`;
}

/**
 * Build a ``Link.create()`` snippet.
 *
 *     node.ontology.get("source_id").link_to("target_id", "link_type")
 */
export function buildLinkCreate(opts: LinkCreateSnippetOptions): string {
  const typeLit = pythonStringLiteral(opts.objectTypeName);
  return `node.ontology.get("source_id").link_to("target_id", ${typeLit})`;
}

export function buildFilesUploadSnippet(opts: DatasetFilesUploadSnippetOptions): string {
  const varName = sanitizePythonIdentifier(opts.varName, DEFAULT_VAR_NAME);
  const datasetLit = pythonStringLiteral(opts.datasetName);
  const rawPath = (opts.path ?? '').trim();
  const pathLit = pythonStringLiteral(rawPath || DEFAULT_LOCAL_PATH);

  const callArgs: string[] = [pathLit];
  // Only emit atomic= when it diverges from the SDK default (True).
  // Keeps the generated snippet minimal in the common case.
  if (opts.atomic === false) callArgs.push('atomic=False');

  return [
    SDK_IMPORT_LINE,
    '',
    `${varName} = Dataset.get(${datasetLit})`,
    `${varName}.upload_directory(${callArgs.join(', ')})`,
  ].join('\n');
}
