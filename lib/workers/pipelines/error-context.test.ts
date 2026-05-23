// lib/workers/pipelines/error-context.test.ts
// ═══════════════════════════════════════════════════════════════════
// Tests for the structured error context normaliser. We exercise the
// full matrix the deploy worker actually throws: Error subclasses
// (WriteModeConfigError, WorkspaceMismatchError), Postgres driver
// errors, Node system errors, plain Error, and non-Error throws.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { errorContext } from './error-context';

describe('errorContext', () => {
  it('extracts name + message + stack from a plain Error', () => {
    const err = new Error('boom');
    const ctx = errorContext(err);
    expect(ctx.errorName).toBe('Error');
    expect(ctx.errorMessage).toBe('boom');
    expect(ctx.errorStack).toBeTruthy();
    expect(ctx.errorStack).toContain('Error: boom');
    expect(ctx.errorCode).toBeUndefined();
  });

  it('extracts the subclass name from a custom Error subclass', () => {
    class CustomBoom extends Error {
      constructor(message: string) {
        super(message);
        this.name = 'CustomBoom';
      }
    }
    const ctx = errorContext(new CustomBoom('explicit name'));
    expect(ctx.errorName).toBe('CustomBoom');
    expect(ctx.errorMessage).toBe('explicit name');
  });

  it('captures the .code field from Error subclasses (e.g. WriteModeConfigError)', () => {
    class WriteModeConfigError extends Error {
      readonly code: string;
      constructor(code: string) {
        super('config error');
        this.name = 'WriteModeConfigError';
        this.code = code;
      }
    }
    const ctx = errorContext(new WriteModeConfigError('missing_primary_keys'));
    expect(ctx.errorName).toBe('WriteModeConfigError');
    expect(ctx.errorCode).toBe('missing_primary_keys');
    expect(ctx.errorMessage).toBe('config error');
  });

  it('captures Postgres SQLSTATE codes from driver errors', () => {
    // pg driver attaches .code as a 5-char SQLSTATE string on the
    // thrown Error.
    const pgErr = Object.assign(new Error('deadlock detected'), { code: '40P01' });
    const ctx = errorContext(pgErr);
    expect(ctx.errorCode).toBe('40P01');
    expect(ctx.errorMessage).toBe('deadlock detected');
  });

  it('captures Node system error codes (ECONNRESET, ETIMEDOUT, etc.)', () => {
    const sysErr = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    const ctx = errorContext(sysErr);
    expect(ctx.errorCode).toBe('ECONNRESET');
  });

  it('stringifies a numeric .code (BullMQ / IORedis sometimes use these)', () => {
    const err = Object.assign(new Error('redis down'), { code: 4 });
    const ctx = errorContext(err);
    expect(ctx.errorCode).toBe('4');
  });

  it('truncates absurdly long stacks to 4KB + suffix marker', () => {
    const err = new Error('big stack');
    err.stack = 'X'.repeat(10_000);
    const ctx = errorContext(err);
    expect(ctx.errorStack).toBeTruthy();
    expect(ctx.errorStack!.length).toBeLessThanOrEqual(4096 + '…[truncated]'.length);
    expect(ctx.errorStack).toMatch(/…\[truncated\]$/);
  });

  it('handles plain object throws (some libraries throw POJOs not Errors)', () => {
    const ctx = errorContext({ message: 'plain object', code: 'oops', name: 'PlainOops' });
    expect(ctx.errorMessage).toBe('plain object');
    expect(ctx.errorCode).toBe('oops');
    expect(ctx.errorName).toBe('PlainOops');
    expect(ctx.errorStack).toBeUndefined();
  });

  it('falls back to JSON.stringify for object throws without a message', () => {
    const ctx = errorContext({ foo: 'bar', n: 42 });
    expect(ctx.errorMessage).toBe('{"foo":"bar","n":42}');
  });

  it('handles string throws', () => {
    const ctx = errorContext('boom');
    expect(ctx.errorMessage).toBe('boom');
    expect(ctx.errorName).toBeUndefined();
    expect(ctx.errorCode).toBeUndefined();
  });

  it('handles number throws', () => {
    const ctx = errorContext(42);
    expect(ctx.errorMessage).toBe('42');
  });

  it('handles null / undefined', () => {
    expect(errorContext(null)).toEqual({ errorMessage: 'null' });
    expect(errorContext(undefined)).toEqual({ errorMessage: 'undefined' });
  });

  it('handles boolean throws', () => {
    expect(errorContext(true).errorMessage).toBe('true');
    expect(errorContext(false).errorMessage).toBe('false');
  });

  it('handles circular references in object throws without crashing', () => {
    // JSON.stringify throws on circular refs — the safeString helper
    // must catch and fall through to a benign label.
    const obj: any = { name: 'CircularBoom' };
    obj.self = obj;
    const ctx = errorContext(obj);
    // name was readable, so we still set errorName
    expect(ctx.errorName).toBe('CircularBoom');
    // message falls back since obj.message is undefined and JSON.stringify
    // would throw — safeString returns the Object toString.
    expect(typeof ctx.errorMessage).toBe('string');
  });

  it('preserves the message field over JSON serialisation for hybrid throws', () => {
    // Some libs throw `{ message, ...metadata }` POJOs — we should
    // surface the message, not the whole JSON blob.
    const ctx = errorContext({ message: 'expected message', meta: { x: 1 } });
    expect(ctx.errorMessage).toBe('expected message');
  });

  it('returns an object suitable for spread into a logger payload', () => {
    const err = Object.assign(new Error('boom'), { code: '40P01' });
    const ctx = errorContext(err);
    // The contract this module promises: every consumer spreads it
    // directly into a logger arg — `{deploymentId, ...errorContext(e)}`.
    // No `error` key collisions, no nested `.cause` requiring unpacking.
    expect(Object.keys(ctx).sort()).toEqual(
      ['errorCode', 'errorMessage', 'errorName', 'errorStack'].sort(),
    );
  });
});
