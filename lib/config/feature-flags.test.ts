// ═══════════════════════════════════════════════════════════════════
// lib/config/feature-flags.test.ts — Fase 7.1
//
// Sin REDIS_URL (vitest setup), el módulo cae en resolución env+default.
// Estos tests cubren:
//   · default cuando no hay ni env ni override
//   · env parse (true/false/1/0/on/off + trim + case-insensitive)
//   · isEnabledSync == resolución determinista
//   · invalidateFlagCache limpia correctamente
//   · setFlag sin Redis → throw explícito
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  isEnabled,
  isEnabledSync,
  getFlagState,
  setFlag,
  invalidateFlagCache,
  FLAG_DEFINITIONS,
  type FlagKey,
} from './feature-flags';

const FLAG: FlagKey = 'chains_enabled';
const ENV_VAR = FLAG_DEFINITIONS.chains_enabled.envVar;

function clearEnv() {
  for (const def of Object.values(FLAG_DEFINITIONS)) {
    delete process.env[def.envVar];
  }
}

describe('feature-flags', () => {
  beforeEach(() => {
    clearEnv();
    invalidateFlagCache();
  });

  afterEach(() => {
    clearEnv();
    invalidateFlagCache();
  });

  it('uses default when env/override absent', async () => {
    const enabled = await isEnabled(FLAG);
    expect(enabled).toBe(FLAG_DEFINITIONS[FLAG].default);
  });

  it('isEnabledSync mirrors env/default (no Redis)', () => {
    expect(isEnabledSync(FLAG)).toBe(FLAG_DEFINITIONS[FLAG].default);

    process.env[ENV_VAR] = 'false';
    expect(isEnabledSync(FLAG)).toBe(false);
    process.env[ENV_VAR] = 'true';
    expect(isEnabledSync(FLAG)).toBe(true);
  });

  it('env overrides default', async () => {
    process.env[ENV_VAR] = 'false';
    invalidateFlagCache();
    expect(await isEnabled(FLAG)).toBe(false);
  });

  it('parses env canonicals (true/1/on, false/0/off, case-insensitive)', async () => {
    for (const v of ['true', 'TRUE', '1', 'on', 'ON']) {
      process.env[ENV_VAR] = v;
      invalidateFlagCache();
      expect(await isEnabled(FLAG)).toBe(true);
    }
    for (const v of ['false', 'FALSE', '0', 'off', 'OFF']) {
      process.env[ENV_VAR] = v;
      invalidateFlagCache();
      expect(await isEnabled(FLAG)).toBe(false);
    }
  });

  it('ignores unparseable env values (falls back to default)', async () => {
    process.env[ENV_VAR] = 'maybe';
    invalidateFlagCache();
    expect(await isEnabled(FLAG)).toBe(FLAG_DEFINITIONS[FLAG].default);
  });

  it('getFlagState reports correct source', async () => {
    let state = await getFlagState(FLAG);
    expect(state.source).toBe('default');

    process.env[ENV_VAR] = 'false';
    invalidateFlagCache();
    state = await getFlagState(FLAG);
    expect(state.source).toBe('env');
    expect(state.effective).toBe(false);
  });

  it('setFlag throws when Redis unavailable (no REDIS_URL)', async () => {
    await expect(setFlag(FLAG, true)).rejects.toThrow(/Redis unavailable/);
  });
});
