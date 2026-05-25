// components/workspace/tabs/jupyter/side-panel/hooks/useHubBridge.ts
//
// useHubBridge — uniform abstraction over all kernel-side operations.
//
// Provides a single HubBridge interface to side-panel consumers,
// hiding the complexity of:
//   • Adaptive polling for kernel status via React Query
//   • File read/write proxied through /api/notebooks/:id/lab/files
//   • Tab-open and snippet-paste via the existing lab-bridge primitives
//
// Status polling adapts its interval to reduce bandwidth:
//   • 2 s  while kernel is 'running' (active training)
//   • 10 s while 'idle' or 'paused'
//   • 30 s while 'dead' or 'starting' (no point hammering a cold start)

'use client';

import { useQuery } from '@tanstack/react-query';
import {
  useOpenNotebookTabs,
  sendSnippetToTab,
  openTerminalAndRun,
} from '@/lib/jupyter/lab-bridge';
import { keys } from '@/lib/query/keys';

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

export type HubStatus = 'unknown' | 'starting' | 'running' | 'idle' | 'paused' | 'dead';

export interface HubBridge {
  // ── Status ──────────────────────────────────────────────────────
  /** Current kernel lifecycle status. */
  status: HubStatus;
  /** True when the kernel can accept operations (running or idle). */
  ready: boolean;

  // ── Filesystem ──────────────────────────────────────────────────
  /** Write (create-or-overwrite) a text file in the kernel workspace. */
  writeFile(path: string, content: string): Promise<void>;
  /** Read a text file from the kernel workspace. Null if not found. */
  readFile(path: string): Promise<string | null>;
  /** Check whether a file exists in the kernel workspace. */
  fileExists(path: string): Promise<boolean>;

  // ── Lab tabs ────────────────────────────────────────────────────
  /**
   * Paste a code snippet into the active JupyterLab cell.
   * Uses the existing postMessage bridge from lib/jupyter/lab-bridge.
   */
  sendSnippetToActiveCell(snippet: string): Promise<void>;

  /**
   * Open a fresh JupyterLab terminal tab and run a shell command in
   * it. Use this for install / env management commands that don't
   * belong in a notebook cell (e.g. `pip install`, `conda env update`).
   * Fire-and-forget — the postMessage gets dropped if no lab iframe
   * is registered, but the user sees a terminal tab regardless.
   */
  openTerminalWithCommand(command: string): void;
}

// ─────────────────────────────────────────────────────────────────
// Hook
// ─────────────────────────────────────────────────────────────────

export function useHubBridge(notebookId: string): HubBridge {
  const { data: statusData } = useQuery({
    queryKey: keys.notebooks.kernelStatus(notebookId),
    queryFn: async (): Promise<{ status: HubStatus }> => {
      const res = await fetch(`/api/notebooks/${notebookId}/kernel-status`);
      if (!res.ok) return { status: 'dead' };
      return res.json();
    },
    refetchInterval: (query) => {
      const s = (query.state.data as { status: HubStatus } | undefined)?.status;
      if (s === 'running') return 2_000;
      if (s === 'idle')    return 10_000;
      if (s === 'starting') return 5_000;
      return 30_000;
    },
    refetchIntervalInBackground: false,
    retry: 0,
    staleTime: 2_000,
  });

  const status: HubStatus = statusData?.status ?? 'unknown';
  const ready = status === 'running' || status === 'idle';

  const { tabs } = useOpenNotebookTabs(notebookId);

  const writeFile = async (path: string, content: string): Promise<void> => {
    const res = await fetch(`/api/notebooks/${notebookId}/lab/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.error ?? `writeFile failed (${res.status})`);
    }
  };

  const readFile = async (path: string): Promise<string | null> => {
    const res = await fetch(
      `/api/notebooks/${notebookId}/lab/files?path=${encodeURIComponent(path)}`,
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`readFile failed (${res.status})`);
    const body = await res.json();
    return body.content ?? null;
  };

  const fileExists = async (path: string): Promise<boolean> => {
    const content = await readFile(path);
    return content !== null;
  };

  const sendSnippetToActiveCell = async (snippet: string): Promise<void> => {
    const activeTab = tabs[0] ?? null;
    if (!activeTab) {
      throw new Error('No open notebook tab found. Open a notebook in JupyterLab first.');
    }
    sendSnippetToTab({ tabPath: activeTab.path, code: snippet });
  };

  const openTerminalWithCommand = (command: string): void => {
    openTerminalAndRun({ command });
  };

  return {
    status,
    ready,
    writeFile,
    readFile,
    fileExists,
    sendSnippetToActiveCell,
    openTerminalWithCommand,
  };
}
