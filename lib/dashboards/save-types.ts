// lib/dashboards/save-types.ts
/**
 * Shared types for the dashboard save protocol. Extracted here so both
 * DashboardTab (the save caller) and DashboardBuilder (the in-editor
 * consumer of the result) can import without creating a cycle.
 */

export type SaveFailureMode = 'network' | 'server' | 'validation' | 'conflict' | 'unknown';

export type SaveResult =
  | { ok: true; fileId: string; durationMs: number }
  | { ok: false; failureMode: SaveFailureMode; message: string; durationMs: number };
