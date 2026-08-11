// app/(app)/[slug]/notebooks/treeOps.ts
// Small, pure helpers for the recursive project tree — no React, so the
// two operations the client state actually needs (flatten for lookup,
// update one file anywhere by id) stay easy to reason about in isolation.

import type { OpenableFile, TreeEntry } from './types';

/** Depth-first flatten — folders don't appear in the result, only files. */
export function collectFiles(entries: TreeEntry[]): OpenableFile[] {
  const out: OpenableFile[] = [];
  for (const entry of entries) {
    if (entry.kind === 'folder') out.push(...collectFiles(entry.children));
    else out.push(entry);
  }
  return out;
}

/** Immutable update of the one file matching `targetId`, wherever it sits
 *  in the tree. No-op (structurally, but still a fresh array) if not found. */
export function updateEntry(
  entries: TreeEntry[],
  targetId: string,
  updater: (entry: OpenableFile) => OpenableFile,
): TreeEntry[] {
  return entries.map((entry) => {
    if (entry.kind === 'folder') {
      return { ...entry, children: updateEntry(entry.children, targetId, updater) };
    }
    return entry.id === targetId ? updater(entry) : entry;
  });
}

/**
 * Names from the root down to `targetId`, inclusive (e.g.
 * `['Untitled', '.streamlit', 'config.toml']`) — shown as the path strip
 * above the active file's content (see NotebooksClient.tsx). `null` if not
 * found.
 */
export function findPath(entries: TreeEntry[], targetId: string): string[] | null {
  for (const entry of entries) {
    const name = entry.kind === 'folder' ? entry.name : entry.fileName;
    if (entry.id === targetId) return [name];
    if (entry.kind === 'folder') {
      const nested = findPath(entry.children, targetId);
      if (nested) return [name, ...nested];
    }
  }
  return null;
}
