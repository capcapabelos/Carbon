// lib/notebooks/validate.ts
//
// Input shaping for create/update — keeps API routes thin and enforces
// the same rules from any caller.

import { KernelInvalidError, NameInvalidError } from './errors';
import type { KernelSpec } from './types';

const VALID_KERNELS: ReadonlySet<string> = new Set<KernelSpec>(['python3']);

const NAME_MIN = 1;
const NAME_MAX = 120;

export function validateNotebookName(raw: unknown): string {
  if (typeof raw !== 'string') throw new NameInvalidError('not a string');
  const name = raw.trim();
  if (name.length < NAME_MIN) throw new NameInvalidError('empty');
  if (name.length > NAME_MAX) throw new NameInvalidError(`> ${NAME_MAX} chars`);
  return name;
}

export function validateKernelSpec(raw: unknown): KernelSpec {
  if (raw === undefined || raw === null || raw === '') return 'python3';
  if (typeof raw !== 'string' || !VALID_KERNELS.has(raw)) {
    throw new KernelInvalidError(String(raw));
  }
  return raw as KernelSpec;
}

// Path is generated server-side, never user-supplied. Callers pass the
// notebook id and we produce the canonical FS location. Keeping it here
// ensures the same convention is used everywhere.
export function pathForNotebookId(id: string): string {
  return `notebooks/${id}.ipynb`;
}
