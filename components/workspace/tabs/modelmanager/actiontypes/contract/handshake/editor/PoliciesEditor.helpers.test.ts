// ═══════════════════════════════════════════════════════════════════
// editor/PoliciesEditor.helpers.test.ts — Fase 5.8
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  ALL_CONFLICT_RESOLUTION_OPTIONS,
  CONFLICT_RESOLUTION_LABELS,
  DEFAULT_CONFLICT_RESOLUTION,
  DEFAULT_ON_MISSING_REQUIRED,
  DEFAULT_ON_TYPE_MISMATCH,
  DEFAULT_POLICIES,
  ON_MISSING_REQUIRED_LABELS,
  ON_TYPE_MISMATCH_LABELS,
  UI_CONFLICT_RESOLUTION_OPTIONS,
  UI_ON_MISSING_REQUIRED_OPTIONS,
  UI_ON_TYPE_MISMATCH_OPTIONS,
  effectivePolicies,
  initializeWithDefaults,
  isUISupportedConflictResolution,
  isUISupportedOnMissingRequired,
  isUISupportedOnTypeMismatch,
  setConflictResolution,
  setOnMissingRequired,
  setOnTypeMismatch,
  validatePolicies,
} from './PoliciesEditor.helpers';

// ────────────────────────────────────────────────────────────────────
// UI options — filtrados a v1
// ────────────────────────────────────────────────────────────────────

describe('UI option lists (v1 filters)', () => {
  it('UI_CONFLICT_RESOLUTION_OPTIONS contains 2 options (no LWW, no manual)', () => {
    expect(UI_CONFLICT_RESOLUTION_OPTIONS).toEqual(['service-wins', 'ot-wins']);
  });

  it('ALL_CONFLICT_RESOLUTION_OPTIONS contains 4 options (full backend list)', () => {
    expect(ALL_CONFLICT_RESOLUTION_OPTIONS).toHaveLength(4);
    expect(ALL_CONFLICT_RESOLUTION_OPTIONS).toContain('last-write-wins');
    expect(ALL_CONFLICT_RESOLUTION_OPTIONS).toContain('manual');
  });

  it('UI list does NOT contain not-implemented options', () => {
    expect(UI_CONFLICT_RESOLUTION_OPTIONS).not.toContain('last-write-wins');
    expect(UI_CONFLICT_RESOLUTION_OPTIONS).not.toContain('manual');
  });

  it('UI_ON_MISSING_REQUIRED_OPTIONS contains 3 values', () => {
    expect(UI_ON_MISSING_REQUIRED_OPTIONS).toEqual(['fail', 'skip-row', 'use-default']);
  });

  it('UI_ON_TYPE_MISMATCH_OPTIONS contains 3 values', () => {
    expect(UI_ON_TYPE_MISMATCH_OPTIONS).toEqual(['coerce', 'fail', 'warn']);
  });

  it('every UI option has a label', () => {
    for (const k of UI_CONFLICT_RESOLUTION_OPTIONS) {
      expect(CONFLICT_RESOLUTION_LABELS[k]).toBeTruthy();
    }
    for (const k of UI_ON_MISSING_REQUIRED_OPTIONS) {
      expect(ON_MISSING_REQUIRED_LABELS[k]).toBeTruthy();
    }
    for (const k of UI_ON_TYPE_MISMATCH_OPTIONS) {
      expect(ON_TYPE_MISMATCH_LABELS[k]).toBeTruthy();
    }
  });
});

// ────────────────────────────────────────────────────────────────────
// Defaults
// ────────────────────────────────────────────────────────────────────

describe('Defaults', () => {
  it('DEFAULT_CONFLICT_RESOLUTION = service-wins', () => {
    expect(DEFAULT_CONFLICT_RESOLUTION).toBe('service-wins');
  });

  it('DEFAULT_ON_MISSING_REQUIRED = fail', () => {
    expect(DEFAULT_ON_MISSING_REQUIRED).toBe('fail');
  });

  it('DEFAULT_ON_TYPE_MISMATCH = coerce', () => {
    expect(DEFAULT_ON_TYPE_MISMATCH).toBe('coerce');
  });

  it('DEFAULT_POLICIES bundles the three defaults', () => {
    expect(DEFAULT_POLICIES).toEqual({
      conflictResolution: 'service-wins',
      onMissingRequired:  'fail',
      onTypeMismatch:     'coerce',
    });
  });

  it('all defaults are in UI option whitelist', () => {
    expect(UI_CONFLICT_RESOLUTION_OPTIONS).toContain(DEFAULT_CONFLICT_RESOLUTION);
    expect(UI_ON_MISSING_REQUIRED_OPTIONS).toContain(DEFAULT_ON_MISSING_REQUIRED);
    expect(UI_ON_TYPE_MISMATCH_OPTIONS).toContain(DEFAULT_ON_TYPE_MISMATCH);
  });
});

// ────────────────────────────────────────────────────────────────────
// effectivePolicies — fallback a defaults
// ────────────────────────────────────────────────────────────────────

describe('effectivePolicies', () => {
  it('returns full defaults for undefined', () => {
    expect(effectivePolicies(undefined)).toEqual(DEFAULT_POLICIES);
  });

  it('returns full defaults for null', () => {
    expect(effectivePolicies(null)).toEqual(DEFAULT_POLICIES);
  });

  it('returns full defaults for empty object', () => {
    expect(effectivePolicies({})).toEqual(DEFAULT_POLICIES);
  });

  it('preserves explicit value, fills gaps with defaults', () => {
    const out = effectivePolicies({ conflictResolution: 'ot-wins' });
    expect(out).toEqual({
      conflictResolution: 'ot-wins',
      onMissingRequired:  'fail',
      onTypeMismatch:     'coerce',
    });
  });

  it('preserves all explicit values', () => {
    const fully = {
      conflictResolution: 'ot-wins' as const,
      onMissingRequired:  'skip-row' as const,
      onTypeMismatch:     'warn' as const,
    };
    expect(effectivePolicies(fully)).toEqual(fully);
  });
});

// ────────────────────────────────────────────────────────────────────
// validatePolicies — whitelist enforcement
// ────────────────────────────────────────────────────────────────────

describe('validatePolicies', () => {
  it('null for undefined fields', () => {
    expect(validatePolicies({})).toBeNull();
  });

  it('null for valid combinations', () => {
    expect(validatePolicies({
      conflictResolution: 'service-wins',
      onMissingRequired:  'fail',
      onTypeMismatch:     'coerce',
    })).toBeNull();
    expect(validatePolicies({
      conflictResolution: 'ot-wins',
      onMissingRequired:  'skip-row',
      onTypeMismatch:     'warn',
    })).toBeNull();
  });

  it('rejects last-write-wins (NotImplemented backend)', () => {
    expect(validatePolicies({ conflictResolution: 'last-write-wins' }))
      .toMatch(/last-write-wins.*not supported/);
  });

  it('rejects manual (NotImplemented backend)', () => {
    expect(validatePolicies({ conflictResolution: 'manual' }))
      .toMatch(/manual.*not supported/);
  });

  it('reports first error encountered (conflictResolution checked first)', () => {
    const out = validatePolicies({
      conflictResolution: 'last-write-wins',
      onMissingRequired:  'invalid' as any,
    });
    expect(out).toMatch(/Conflict resolution/);
  });
});

// ────────────────────────────────────────────────────────────────────
// isUISupported* type guards
// ────────────────────────────────────────────────────────────────────

describe('isUISupported* type guards', () => {
  it('isUISupportedConflictResolution: true for v1 options', () => {
    expect(isUISupportedConflictResolution('service-wins')).toBe(true);
    expect(isUISupportedConflictResolution('ot-wins')).toBe(true);
  });

  it('isUISupportedConflictResolution: false for not-implemented', () => {
    expect(isUISupportedConflictResolution('last-write-wins')).toBe(false);
    expect(isUISupportedConflictResolution('manual')).toBe(false);
  });

  it('isUISupportedOnMissingRequired: 3 valid', () => {
    expect(isUISupportedOnMissingRequired('fail')).toBe(true);
    expect(isUISupportedOnMissingRequired('skip-row')).toBe(true);
    expect(isUISupportedOnMissingRequired('use-default')).toBe(true);
  });

  it('isUISupportedOnTypeMismatch: 3 valid', () => {
    expect(isUISupportedOnTypeMismatch('coerce')).toBe(true);
    expect(isUISupportedOnTypeMismatch('fail')).toBe(true);
    expect(isUISupportedOnTypeMismatch('warn')).toBe(true);
  });
});

// ────────────────────────────────────────────────────────────────────
// Mutations
// ────────────────────────────────────────────────────────────────────

describe('Mutations (immutable)', () => {
  it('setConflictResolution on undefined initializes object', () => {
    expect(setConflictResolution(undefined, 'ot-wins')).toEqual({
      conflictResolution: 'ot-wins',
    });
  });

  it('setConflictResolution preserves other fields', () => {
    const cur = { onMissingRequired: 'skip-row' as const };
    const next = setConflictResolution(cur, 'ot-wins');
    expect(next).toEqual({
      onMissingRequired: 'skip-row',
      conflictResolution: 'ot-wins',
    });
    expect(next).not.toBe(cur);
  });

  it('setOnMissingRequired works similarly', () => {
    const cur = { conflictResolution: 'service-wins' as const };
    expect(setOnMissingRequired(cur, 'use-default')).toEqual({
      conflictResolution: 'service-wins',
      onMissingRequired: 'use-default',
    });
  });

  it('setOnTypeMismatch works similarly', () => {
    expect(setOnTypeMismatch(null, 'warn')).toEqual({
      onTypeMismatch: 'warn',
    });
  });

  it('overwrites existing value', () => {
    const cur = { conflictResolution: 'service-wins' as const };
    expect(setConflictResolution(cur, 'ot-wins'))
      .toEqual({ conflictResolution: 'ot-wins' });
  });
});

// ────────────────────────────────────────────────────────────────────
// initializeWithDefaults
// ────────────────────────────────────────────────────────────────────

describe('initializeWithDefaults', () => {
  it('returns full defaults for undefined input', () => {
    expect(initializeWithDefaults(undefined)).toEqual(DEFAULT_POLICIES);
  });

  it('preserves explicit values, fills gaps', () => {
    const out = initializeWithDefaults({ onMissingRequired: 'use-default' });
    expect(out).toEqual({
      conflictResolution: 'service-wins',
      onMissingRequired:  'use-default',
      onTypeMismatch:     'coerce',
    });
  });
});

// ────────────────────────────────────────────────────────────────────
// Composability
// ────────────────────────────────────────────────────────────────────

describe('Mutation composability', () => {
  it('chain: undefined → setCR → setOMR → setOTM → DEFAULT_POLICIES shape', () => {
    let p = setConflictResolution(undefined, 'service-wins');
    p = setOnMissingRequired(p, 'fail');
    p = setOnTypeMismatch(p, 'coerce');
    expect(p).toEqual(DEFAULT_POLICIES);
  });

  it('validation passes after each mutation step', () => {
    let p = setConflictResolution(undefined, 'ot-wins');
    expect(validatePolicies(p)).toBeNull();
    p = setOnMissingRequired(p, 'skip-row');
    expect(validatePolicies(p)).toBeNull();
    p = setOnTypeMismatch(p, 'warn');
    expect(validatePolicies(p)).toBeNull();
  });
});
