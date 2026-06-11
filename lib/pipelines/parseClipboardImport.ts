// Parser + validator for the pipeline builder's "Paste" flyout. Accepts
// either a `builder-copy-v2` envelope (from "Copy") or one-or-more
// dataset RIDs (`ri.node.main.dataset.<uuid>`), and resolves them to a
// list of dataset references the canvas can import.
//
// Every failure path returns a short, human-readable message — the
// flyout surfaces it inline, so the messages are written to be read in
// a ~260px box, not a log.

import { COPY_PAYLOAD_TYPE, datasetRid, type BuilderCopyV2 } from './copyPayload';
import type { ReadMode } from './readMode';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** Anchored single-RID matcher — capture group 1 is the dataset UUID. */
const DATASET_RID_RE = new RegExp(`^ri\\.node\\.main\\.dataset\\.(${UUID})$`, 'i');

export interface DatasetImportRef {
  datasetId: string;
  /** Quoted `"schema"."table"` when known (from a payload), else absent. */
  displayName?: string;
  /** Read mode carried from the copy envelope (datasetNodes[].defaultReadMode),
   *  so paste restores it. Only set to 'incremental' — snapshot is the
   *  default and rides as absent. Never set for bare-RID pastes. */
  readMode?: ReadMode;
}

export type ClipboardImport =
  | { kind: 'payload'; payload: BuilderCopyV2; datasets: DatasetImportRef[] }
  | { kind: 'datasets'; datasets: DatasetImportRef[] };

export type ParseResult =
  | { ok: true; value: ClipboardImport }
  | { ok: false; error: string };

function truncate(s: string, max = 32): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function dedupe(refs: DatasetImportRef[]): DatasetImportRef[] {
  const seen = new Set<string>();
  const out: DatasetImportRef[] = [];
  for (const r of refs) {
    if (seen.has(r.datasetId)) continue;
    seen.add(r.datasetId);
    out.push(r);
  }
  return out;
}

/**
 * Parse the flyout's raw text into an importable shape, or an error
 * message. JSON-looking input is validated as a `builder-copy-v2`
 * envelope; everything else is treated as whitespace/comma-separated
 * dataset RIDs.
 */
export function parseClipboardImport(raw: string): ParseResult {
  const text = raw.trim();
  if (!text) return { ok: false, error: 'Nothing to paste — the field is empty.' };

  // JSON-shaped → must be a copy envelope. Detect early so a corrupted
  // copy reports "corrupted" rather than "not a RID".
  if (text.startsWith('{') || text.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: "Couldn't read the pasted data — it looks like a corrupted copy." };
    }
    return validatePayload(parsed);
  }

  // Otherwise: one or more dataset RIDs.
  const tokens = text.split(/[\s,]+/).filter(Boolean);
  const datasets: DatasetImportRef[] = [];
  for (const tok of tokens) {
    const m = tok.match(DATASET_RID_RE);
    if (!m) {
      // A near-miss RID gets a targeted message; total garbage gets the
      // general "what to paste" hint.
      if (tok.toLowerCase().startsWith('ri.')) {
        return { ok: false, error: `Only dataset RIDs can be imported — "${truncate(tok)}" isn't one.` };
      }
      return {
        ok: false,
        error: 'Unrecognized format — paste a copied artifact or dataset RIDs (ri.node.main.dataset.…).',
      };
    }
    datasets.push({ datasetId: m[1] });
  }
  return { ok: true, value: { kind: 'datasets', datasets: dedupe(datasets) } };
}

function validatePayload(parsed: unknown): ParseResult {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Unrecognized format — paste a copied artifact or dataset RIDs.' };
  }
  const obj = parsed as Record<string, unknown>;

  if (obj.type !== COPY_PAYLOAD_TYPE) {
    if (typeof obj.type === 'string' && obj.type.startsWith('builder-copy')) {
      return { ok: false, error: `Unsupported copy version "${truncate(obj.type)}".` };
    }
    return { ok: false, error: "Unrecognized format — this JSON isn't a copied artifact." };
  }

  // Structural sanity — the sections the importer reads must be arrays.
  if (
    !Array.isArray(obj.datasetNodes) ||
    !Array.isArray(obj.clusters) ||
    !Array.isArray(obj.instantiatedTransforms)
  ) {
    return { ok: false, error: 'Corrupted copy — it’s missing required sections.' };
  }

  const datasets: DatasetImportRef[] = [];
  for (const dn of obj.datasetNodes as Array<Record<string, unknown>>) {
    const rid = typeof dn?.rid === 'string' ? dn.rid : '';
    const m = rid.match(DATASET_RID_RE);
    if (m) {
      datasets.push({
        datasetId: m[1],
        displayName: typeof dn.displayName === 'string' ? dn.displayName : undefined,
        readMode: dn.defaultReadMode === 'INCREMENTAL' ? 'incremental' : undefined,
      });
    }
  }

  return {
    ok: true,
    value: { kind: 'payload', payload: obj as unknown as BuilderCopyV2, datasets: dedupe(datasets) },
  };
}

/** Re-export so callers can build/verify RIDs without a second import. */
export { datasetRid, DATASET_RID_RE };
