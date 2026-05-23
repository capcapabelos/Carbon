// lib/workers/pipelines/workspace-guards.test.ts
// ═══════════════════════════════════════════════════════════════════
// Pure-function tests for the workspace-isolation guards. The whole
// module is two exports (a class + an assertion) so test surface is
// small but high-stakes: every failure path here represents a
// cross-tenant safety net firing, and every test that survives a
// refactor proves the safety net is still wired.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  assertWorkspaceMatch,
  WorkspaceMismatchError,
} from './workspace-guards';

const WS_A = 'ws-aaaa-aaaa';
const WS_B = 'ws-bbbb-bbbb';

describe('assertWorkspaceMatch', () => {
  it('returns silently when actual === expected', () => {
    expect(() => assertWorkspaceMatch(WS_A, WS_A, 'source dataset')).not.toThrow();
  });

  it('throws WorkspaceMismatchError when ids differ', () => {
    let caught: unknown;
    try { assertWorkspaceMatch(WS_A, WS_B, 'source dataset'); }
    catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(WorkspaceMismatchError);
    expect(caught).toBeInstanceOf(Error);
  });

  it('stamps the error with context, actual, and expected workspace ids', () => {
    let caught: WorkspaceMismatchError | undefined;
    try { assertWorkspaceMatch(WS_A, WS_B, 'source dataset'); }
    catch (e) { caught = e as WorkspaceMismatchError; }
    expect(caught?.context).toBe('source dataset');
    expect(caught?.actualWorkspaceId).toBe(WS_A);
    expect(caught?.expectedWorkspaceId).toBe(WS_B);
  });

  it('attaches outputName when supplied + omits it otherwise', () => {
    let withName: WorkspaceMismatchError | undefined;
    try { assertWorkspaceMatch(WS_A, WS_B, 'source dataset', 'orders'); }
    catch (e) { withName = e as WorkspaceMismatchError; }
    expect(withName?.outputName).toBe('orders');

    let withoutName: WorkspaceMismatchError | undefined;
    try { assertWorkspaceMatch(WS_A, WS_B, 'source dataset'); }
    catch (e) { withoutName = e as WorkspaceMismatchError; }
    expect(withoutName?.outputName).toBeUndefined();
  });

  it('error message includes context, both ids, and the output prefix when present', () => {
    let caught: WorkspaceMismatchError | undefined;
    try { assertWorkspaceMatch(WS_A, WS_B, 'source dataset', 'orders'); }
    catch (e) { caught = e as WorkspaceMismatchError; }
    const msg = caught?.message ?? '';
    expect(msg).toContain('Output "orders":');
    expect(msg).toContain('source dataset');
    expect(msg).toContain(WS_A);
    expect(msg).toContain(WS_B);
  });

  it('error message omits the output prefix when no outputName supplied', () => {
    let caught: WorkspaceMismatchError | undefined;
    try { assertWorkspaceMatch(WS_A, WS_B, 'pipeline'); }
    catch (e) { caught = e as WorkspaceMismatchError; }
    const msg = caught?.message ?? '';
    expect(msg).not.toContain('Output "');
    expect(msg).toContain('pipeline');
  });

  it('handles empty-string ids gracefully (still throws on mismatch)', () => {
    // Defensive — the worker never SHOULD pass empty strings, but if
    // a future refactor accidentally lets one through, the guard
    // must still detect the obvious mismatch rather than passing
    // silently because `"" === ""` would be true.
    expect(() => assertWorkspaceMatch('', WS_A, 'source dataset')).toThrow(WorkspaceMismatchError);
    expect(() => assertWorkspaceMatch(WS_A, '', 'source dataset')).toThrow(WorkspaceMismatchError);
    expect(() => assertWorkspaceMatch('', '', 'source dataset')).not.toThrow();
  });

  it('is case-sensitive (uuids are case-sensitive in real specs)', () => {
    expect(() => assertWorkspaceMatch('ws-AAAA', 'ws-aaaa', 'source dataset'))
      .toThrow(WorkspaceMismatchError);
  });
});

describe('WorkspaceMismatchError', () => {
  it('preserves all fields from the constructor args', () => {
    const err = new WorkspaceMismatchError({
      context: 'pipeline',
      expectedWorkspaceId: WS_A,
      actualWorkspaceId: WS_B,
      outputName: 'my output',
    });
    expect(err.name).toBe('WorkspaceMismatchError');
    expect(err.context).toBe('pipeline');
    expect(err.expectedWorkspaceId).toBe(WS_A);
    expect(err.actualWorkspaceId).toBe(WS_B);
    expect(err.outputName).toBe('my output');
  });

  it('is catchable as a plain Error (prototype chain intact)', () => {
    const err = new WorkspaceMismatchError({
      context: 'pipeline',
      expectedWorkspaceId: WS_A,
      actualWorkspaceId: WS_B,
    });
    expect(err).toBeInstanceOf(Error);
  });

  it('has a non-empty stack trace', () => {
    const err = new WorkspaceMismatchError({
      context: 'pipeline',
      expectedWorkspaceId: WS_A,
      actualWorkspaceId: WS_B,
    });
    expect(err.stack).toBeTruthy();
    expect(err.stack).toContain('WorkspaceMismatchError');
  });
});
