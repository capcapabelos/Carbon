// lib/ml/adapter-templates.ts
//
// Builds the import cell that Studio hands off to the notebook when
// the user picks "Import from a notebook" and confirms.
//
// The cell is intentionally state-free: it imports the user-generated
// `<alias>_adapter.py` (created by AliasSidebar) and calls its
// `load()` classmethod to construct the adapter from disk. No kernel
// variables are required — the user's training cell just has to have
// saved the model to the sibling pickle file via:
//
//     joblib.dump(trained_model, "<alias>_model.pkl")
//
// at the end of training. Studio's Import button then drives the
// snippet auto-run, the kernel loads the bytes, the adapter
// serialises and publishes. Same UX as Foundry's "Import" — click,
// done.
//
// Also exposes the regex the picker scan uses to detect a
// `BaseAdapter` subclass in a sibling `*_adapter.py` file. Lives
// here so the snippet generator + scanner stay in sync if the
// adapter contract ever evolves.


/** Regex matching a class declaration that subclasses BaseAdapter
 *  under any common alias / import path. Captures the class name.
 *  Used by the picker scan to verify a sibling `*_adapter.py` file
 *  actually declares an adapter (vs being an empty stub). */
export const ADAPTER_CLASS_RE =
  /class\s+([A-Z][A-Za-z0-9_]*)\s*\(\s*(?:[A-Za-z_][\w.]*\.)?BaseAdapter\s*\)/;


/** Twin of ADAPTER_CLASS_RE for ExternalAdapter (kind='external'). The
 *  BaseAdapter regex never matches `(ExternalAdapter)` (it requires the
 *  literal `BaseAdapter`), so the two kinds are cleanly distinguishable. */
export const EXTERNAL_ADAPTER_CLASS_RE =
  /class\s+([A-Z][A-Za-z0-9_]*)\s*\(\s*(?:[A-Za-z_][\w.]*\.)?ExternalAdapter\s*\)/;


export type DetectedAdapter =
  | { className: string; kind: 'upload' | 'external' }
  | { ambiguous: true };


/** Detect the adapter class + kind in a `*_adapter.py` source. Strips
 *  comment lines first so a commented-out `class Old(BaseAdapter)` can't
 *  false-match. Returns `{ ambiguous: true }` when BOTH kinds are present
 *  (the picker should ask the user to keep one) and null when neither
 *  matches. A CHEAP routing hint only — the import POST runs the
 *  authoritative validate_candidate contract check. */
export function detectAdapter(src: string): DetectedAdapter | null {
  const decommented = src
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');
  const ext = EXTERNAL_ADAPTER_CLASS_RE.exec(decommented);
  const upl = ADAPTER_CLASS_RE.exec(decommented);
  if (ext && upl) return { ambiguous: true };
  if (ext) return { className: ext[1]!, kind: 'external' };
  if (upl) return { className: upl[1]!, kind: 'upload' };
  return null;
}


/** "YespAdapter" → "yesp_adapter" — the module name AliasSidebar uses
 *  when materialising the .py. Studio's import snippet uses this to
 *  derive the `from <module> import <Class>` line. */
function adapterModuleName(adapterClass: string): string {
  return `${adapterClass.replace(/Adapter$/, '').toLowerCase()}_adapter`;
}


/** Emit the import cell. The cell:
 *    1. Imports the user's adapter class from the sibling .py
 *    2. Calls `.load()` to build the instance from disk
 *    3. Hands the instance to publish()
 *
 *  Zero variables expected in the kernel. The user only needs to have
 *  saved their fitted model to `<alias>_model.pkl` (per the template's
 *  load() implementation). */
export function buildPublishSnippet(input: {
  modelName: string;
  /** Class name detected by the picker scan (or set by AliasSidebar
   *  when the adapter was created). Drives both the import line and
   *  the constructor call. */
  adapterClass: string;
}): string {
  const moduleName = adapterModuleName(input.adapterClass);
  return [
    `# Import ${JSON.stringify(input.modelName)} into Node — runs automatically.`,
    `# Make sure your training cell ended with:`,
    `#     joblib.dump(trained_model, "${input.adapterClass.replace(/Adapter$/, '').toLowerCase()}_model.pkl")`,
    `from ${moduleName} import ${input.adapterClass}`,
    'from node._ml import publish',
    '',
    `version = publish(${input.adapterClass}.load(), ${JSON.stringify(input.modelName)})`,
    'print(f"Imported as v{version.version}")',
  ].join('\n');
}
