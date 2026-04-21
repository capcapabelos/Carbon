// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/contract.test.ts — Fase 8.1
//
// Tests puros del helper de contratos. Cubre:
//   · deriveContractFromOperation — mirror TS del backfill SQL
//   · contractBehavior — matriz de comportamiento por contrato
//   · resolveContract — fallback cadena (raw → operation → default)
//   · type guards (isContract, isSteppedContract, isOntologicalContract)
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  deriveContractFromOperation,
  contractBehavior,
  contractUiCopy,
  resolveContract,
  isContract,
  isSteppedContract,
  isOntologicalContract,
  serviceSupportsContract,
  DEFAULT_SUPPORTED_CONTRACTS,
} from './contract';
import { CONTRACTS, type Contract } from './types';

describe('deriveContractFromOperation', () => {
  it('maps read-ish ops to inbound', () => {
    for (const op of ['get', 'getAll', 'getMany', 'search', 'list', 'find', 'read']) {
      expect(deriveContractFromOperation(op)).toBe('inbound');
    }
  });

  it('maps write-ish ops to outbound', () => {
    for (const op of ['create', 'update', 'delete', 'modify', 'remove', 'write']) {
      expect(deriveContractFromOperation(op)).toBe('outbound');
    }
  });

  it('maps upsert/modify_or_create to reciprocal', () => {
    expect(deriveContractFromOperation('upsert')).toBe('reciprocal');
    expect(deriveContractFromOperation('modify_or_create')).toBe('reciprocal');
  });

  it('is case-insensitive + trims whitespace', () => {
    expect(deriveContractFromOperation('  GetAll  ')).toBe('inbound');
    expect(deriveContractFromOperation('CREATE')).toBe('outbound');
    expect(deriveContractFromOperation('UpSerT')).toBe('reciprocal');
  });

  it('falls back to reciprocal for unknown ops', () => {
    expect(deriveContractFromOperation('frobnicate')).toBe('reciprocal');
    expect(deriveContractFromOperation('')).toBe('reciprocal');
  });

  it('handles non-string input defensively', () => {
    expect(deriveContractFromOperation(null as any)).toBe('reciprocal');
    expect(deriveContractFromOperation(undefined as any)).toBe('reciprocal');
  });
});

describe('contractBehavior — matrix invariants', () => {
  it('reciprocal: everything on, ontological source', () => {
    const b = contractBehavior('reciprocal');
    expect(b.requiresOt).toBe(true);
    expect(b.requiresInputMapping).toBe(true);
    expect(b.requiresOutputMapping).toBe(true);
    expect(b.requiresPkMapping).toBe(true);
    expect(b.syncsToOt).toBe(true);
    expect(b.mappingSource).toBe('ontological');
    expect(b.quadrantLabel).toBe('Q1 Reciprocal');
  });

  it('inbound: no input mapping, still syncs to OT', () => {
    const b = contractBehavior('inbound');
    expect(b.requiresOt).toBe(true);
    expect(b.requiresInputMapping).toBe(false);
    expect(b.requiresOutputMapping).toBe(true);
    expect(b.requiresPkMapping).toBe(true);
    expect(b.syncsToOt).toBe(true);
    expect(b.quadrantLabel).toBe('Q3 Inbound');
  });

  it('outbound: only input mapping, no sync-back', () => {
    const b = contractBehavior('outbound');
    expect(b.requiresOt).toBe(true);
    expect(b.requiresInputMapping).toBe(true);
    expect(b.requiresOutputMapping).toBe(false);
    expect(b.requiresPkMapping).toBe(false);
    expect(b.syncsToOt).toBe(false);
    expect(b.quadrantLabel).toBe('Q2 Outbound');
  });

  it('stepped: no OT required, no sync, mapping source rotates', () => {
    const b = contractBehavior('stepped');
    expect(b.requiresOt).toBe(false);
    expect(b.requiresInputMapping).toBe(true);
    expect(b.requiresOutputMapping).toBe(false);
    expect(b.requiresPkMapping).toBe(false);
    expect(b.syncsToOt).toBe(false);
    expect(b.mappingSource).toBe('stepped');
    expect(b.quadrantLabel).toBe('Q4 Stepped');
  });

  it('returned snapshot is a copy (caller mutation is safe)', () => {
    const b = contractBehavior('reciprocal');
    b.requiresOt = false;
    const b2 = contractBehavior('reciprocal');
    expect(b2.requiresOt).toBe(true);
  });

  it('has an entry for every contract in CONTRACTS', () => {
    for (const c of CONTRACTS) {
      const b = contractBehavior(c);
      expect(b).toBeDefined();
      expect(b.description.length).toBeGreaterThan(0);
    }
  });
});

describe('resolveContract — cascade', () => {
  it('uses raw value when it is a valid contract', () => {
    for (const c of CONTRACTS) {
      expect(resolveContract(c, 'whatever')).toBe(c);
    }
  });

  it('falls back to derivation when raw is invalid/missing', () => {
    expect(resolveContract(null, 'get')).toBe('inbound');
    expect(resolveContract(undefined, 'create')).toBe('outbound');
    expect(resolveContract('garbage', 'upsert')).toBe('reciprocal');
    expect(resolveContract(42, 'weird')).toBe('reciprocal');
  });

  it('falls back to reciprocal when both raw and op are unusable', () => {
    expect(resolveContract(null, '')).toBe('reciprocal');
    expect(resolveContract(null, 'nonsense')).toBe('reciprocal');
  });
});

describe('contractUiCopy — Fase 8.5 UX layer', () => {
  it('returns distinct shortLabel per contract', () => {
    const labels = CONTRACTS.map(c => contractUiCopy(c).shortLabel);
    expect(new Set(labels).size).toBe(CONTRACTS.length);
  });

  it('returns non-empty description for every contract', () => {
    for (const c of CONTRACTS) {
      const copy = contractUiCopy(c);
      expect(copy.description.length).toBeGreaterThan(10);
    }
  });

  it('returns a short verb per contract', () => {
    expect(contractUiCopy('reciprocal').verb).toBe('sync');
    expect(contractUiCopy('inbound').verb).toBe('pull');
    expect(contractUiCopy('outbound').verb).toBe('send');
    expect(contractUiCopy('stepped').verb).toBe('run');
  });

  it('tone aligns with contract (same key)', () => {
    for (const c of CONTRACTS) {
      expect(contractUiCopy(c).tone).toBe(c);
    }
  });

  it('returns a copy (caller mutation is safe)', () => {
    const copy1 = contractUiCopy('reciprocal');
    copy1.shortLabel = 'MUTATED';
    const copy2 = contractUiCopy('reciprocal');
    expect(copy2.shortLabel).toBe('Two-way sync');
  });

  it('description is free of jargon (no Q1/Q2/Q3/Q4 tokens)', () => {
    for (const c of CONTRACTS) {
      const desc = contractUiCopy(c).description;
      expect(desc).not.toMatch(/\bQ[1-4]\b/);
      expect(desc.toLowerCase()).not.toContain('quadrant');
    }
  });

  it('shortLabel is concise (≤20 chars)', () => {
    for (const c of CONTRACTS) {
      expect(contractUiCopy(c).shortLabel.length).toBeLessThanOrEqual(20);
    }
  });
});

describe('serviceSupportsContract — Fase 8.5 registry capability', () => {
  it('defaults to 3 ontological contracts when undefined', () => {
    expect(DEFAULT_SUPPORTED_CONTRACTS).toEqual(['reciprocal', 'inbound', 'outbound']);
  });

  it('rejects stepped when supportedContracts is undefined (opt-in)', () => {
    expect(serviceSupportsContract(undefined, 'stepped')).toBe(false);
  });

  it('accepts ontological contracts when supportedContracts is undefined', () => {
    expect(serviceSupportsContract(undefined, 'reciprocal')).toBe(true);
    expect(serviceSupportsContract(undefined, 'inbound')).toBe(true);
    expect(serviceSupportsContract(undefined, 'outbound')).toBe(true);
  });

  it('honors explicit empty array (service supports nothing)', () => {
    for (const c of CONTRACTS) {
      expect(serviceSupportsContract([], c)).toBe(false);
    }
  });

  it('honors explicit list (stepped-only service)', () => {
    expect(serviceSupportsContract(['stepped'], 'stepped')).toBe(true);
    expect(serviceSupportsContract(['stepped'], 'reciprocal')).toBe(false);
    expect(serviceSupportsContract(['stepped'], 'inbound')).toBe(false);
  });

  it('honors explicit list (outbound + stepped hybrid like httpRequest)', () => {
    const sup: Contract[] = ['outbound', 'stepped'];
    expect(serviceSupportsContract(sup, 'outbound')).toBe(true);
    expect(serviceSupportsContract(sup, 'stepped')).toBe(true);
    expect(serviceSupportsContract(sup, 'reciprocal')).toBe(false);
    expect(serviceSupportsContract(sup, 'inbound')).toBe(false);
  });
});

describe('type guards', () => {
  it('isContract accepts only the 4 literals', () => {
    for (const c of CONTRACTS) {
      expect(isContract(c)).toBe(true);
    }
    expect(isContract('Q1')).toBe(false);
    expect(isContract('')).toBe(false);
    expect(isContract(null)).toBe(false);
    expect(isContract(undefined)).toBe(false);
    expect(isContract({})).toBe(false);
  });

  it('isSteppedContract only matches stepped', () => {
    expect(isSteppedContract('stepped')).toBe(true);
    for (const c of ['reciprocal', 'inbound', 'outbound'] as Contract[]) {
      expect(isSteppedContract(c)).toBe(false);
    }
  });

  it('isOntologicalContract is complement of isSteppedContract', () => {
    for (const c of CONTRACTS) {
      expect(isOntologicalContract(c)).toBe(!isSteppedContract(c));
    }
  });
});
