// lib/ml/registry/aliases.test.ts
//
// Tests for the alias service. PR5.4 layers tighter format rules and an
// RBAC matrix on top of the PR5.1 CRUD. Coverage areas:
//   - Strict regex: positive + negative (consecutive/leading/trailing _)
//   - setAlias / deleteAlias RBAC: `@production` requires admin tier;
//     other aliases require write tier
//   - Read paths (resolveAlias / listAliases) stay role-free
//   - Validation runs before RBAC; RBAC runs before any DB call

import { describe, expect, it } from 'vitest';
import type { Role } from '@/lib/graphs/auth';
import { makeFakeDb } from './_fake-supabase';
import {
  AliasInvalidError,
  AliasNotFoundError,
  InsufficientRoleError,
} from './errors';
import {
  assertValidAlias,
  deleteAlias,
  isValidAlias,
  listAliases,
  resolveAlias,
  setAlias,
} from './aliases';


function seedAlias(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'a-1',
    model_id: 'm-1',
    alias: '@production',
    version_id: 'v-1',
    created_by: null,
    created_at: 't',
    updated_at: 't',
    ...over,
  };
}


// ──────────────────────────────────────────────────────────────────
// Format
// ──────────────────────────────────────────────────────────────────


describe('alias format — valid', () => {
  const cases = [
    '@a',
    '@production',
    '@staging',
    '@champion',
    '@v1',
    '@my_alias',
    '@a_b_c',
    '@v1_2_3',
    `@x${'1'.repeat(30)}`, // exactly 32 chars total
  ];
  for (const alias of cases) {
    it(`accepts ${alias}`, () => {
      expect(isValidAlias(alias)).toBe(true);
      expect(() => assertValidAlias(alias)).not.toThrow();
    });
  }
});

describe('alias format — invalid', () => {
  const cases: Array<[string, string]> = [
    ['production', 'no leading @'],
    ['@', 'empty body'],
    ['@1abc', 'starts with digit'],
    ['@HelloWorld', 'uppercase'],
    ['@MY_ALIAS', 'uppercase body'],
    ['@my-alias', 'hyphen'],
    ['@my alias', 'whitespace'],
    ['@_a', 'leading underscore'],
    ['@a_', 'trailing underscore'],
    ['@a__b', 'consecutive underscores'],
    ['@a___b', 'triple underscore'],
    [`@${'a'.repeat(32)}`, '33 chars total'],
    ['@', 'just @'],
    ['', 'empty string'],
    ['@.alias', 'punctuation'],
    ['@my.alias', 'dot'],
    ['@my/alias', 'slash'],
  ];
  for (const [alias, reason] of cases) {
    it(`rejects ${JSON.stringify(alias)} (${reason})`, () => {
      expect(isValidAlias(alias)).toBe(false);
      expect(() => assertValidAlias(alias)).toThrowError(AliasInvalidError);
    });
  }
});


// ──────────────────────────────────────────────────────────────────
// setAlias
// ──────────────────────────────────────────────────────────────────


describe('setAlias — happy paths', () => {
  it('admin can set @production (writes upsert with onConflict)', async () => {
    const fake = makeFakeDb();
    fake.nextDefaults('ml_model_aliases', { id: 'a-new' });

    const alias = await setAlias(fake.client, {
      modelId: 'm-1',
      alias: '@production',
      versionId: 'v-1',
      role: 'admin',
      createdBy: 'user_admin',
    });

    expect(alias).toMatchObject({
      id: 'a-new',
      modelId: 'm-1',
      alias: '@production',
      versionId: 'v-1',
      createdBy: 'user_admin',
    });
    expect(fake.upserts).toHaveLength(1);
    expect(fake.upserts[0].onConflict).toBe('model_id,alias');
  });

  it('owner can set @production', async () => {
    const fake = makeFakeDb();
    await expect(
      setAlias(fake.client, {
        modelId: 'm-1', alias: '@production', versionId: 'v-1', role: 'owner',
      }),
    ).resolves.toBeDefined();
  });

  it('editor can set non-@production aliases', async () => {
    const fake = makeFakeDb();
    await expect(
      setAlias(fake.client, {
        modelId: 'm-1', alias: '@staging', versionId: 'v-1', role: 'editor',
      }),
    ).resolves.toBeDefined();
    expect(fake.upserts).toHaveLength(1);
  });

  it('repoints an existing alias to a new version (upsert merge)', async () => {
    const fake = makeFakeDb({
      ml_model_aliases: [seedAlias({ alias: '@production', version_id: 'v-1' })],
    });

    const updated = await setAlias(fake.client, {
      modelId: 'm-1',
      alias: '@production',
      versionId: 'v-2',
      role: 'admin',
    });
    expect(updated.versionId).toBe('v-2');
    expect(fake.rows.ml_model_aliases).toHaveLength(1);
    expect((fake.rows.ml_model_aliases[0] as { version_id: string }).version_id).toBe('v-2');
  });

  it('null-coerces missing createdBy', async () => {
    const fake = makeFakeDb();
    await setAlias(fake.client, {
      modelId: 'm-1', alias: '@champion', versionId: 'v-1', role: 'admin',
    });
    expect(fake.upserts[0].payload).toMatchObject({ created_by: null });
  });
});


describe('setAlias — RBAC rejections', () => {
  const writeRoles: Role[] = ['editor'];
  const readRoles: Role[] = ['viewer', 'guest'];
  const adminRoles: Role[] = ['owner', 'admin'];

  it('editor cannot set @production', async () => {
    const fake = makeFakeDb();
    await expect(
      setAlias(fake.client, {
        modelId: 'm-1', alias: '@production', versionId: 'v-1', role: 'editor',
      }),
    ).rejects.toBeInstanceOf(InsufficientRoleError);
    expect(fake.upserts).toHaveLength(0);
  });

  it('viewer/guest cannot set any alias', async () => {
    for (const role of readRoles) {
      const fake = makeFakeDb();
      await expect(
        setAlias(fake.client, {
          modelId: 'm-1', alias: '@staging', versionId: 'v-1', role,
        }),
      ).rejects.toMatchObject({ code: 'INSUFFICIENT_ROLE', role });
      expect(fake.upserts).toHaveLength(0);

      await expect(
        setAlias(fake.client, {
          modelId: 'm-1', alias: '@production', versionId: 'v-1', role,
        }),
      ).rejects.toBeInstanceOf(InsufficientRoleError);
    }
  });

  it('admin tier can set any valid alias', async () => {
    for (const role of adminRoles) {
      for (const alias of ['@production', '@staging', '@champion', '@my_alias']) {
        const fake = makeFakeDb();
        await expect(
          setAlias(fake.client, { modelId: 'm-1', alias, versionId: 'v-1', role }),
        ).resolves.toBeDefined();
      }
    }
  });

  it('write tier can set non-@production aliases', async () => {
    for (const role of writeRoles) {
      for (const alias of ['@staging', '@champion', '@my_alias']) {
        const fake = makeFakeDb();
        await expect(
          setAlias(fake.client, { modelId: 'm-1', alias, versionId: 'v-1', role }),
        ).resolves.toBeDefined();
      }
    }
  });

  it('format validation runs before RBAC (clearer error UX)', async () => {
    const fake = makeFakeDb();
    await expect(
      setAlias(fake.client, {
        modelId: 'm-1', alias: 'no-at', versionId: 'v-1', role: 'viewer',
      }),
    ).rejects.toBeInstanceOf(AliasInvalidError);
  });
});


describe('setAlias — failures', () => {
  it('wraps DB errors as ALIAS_UPSERT_FAILED', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_model_aliases', 'upsert', { message: 'rls denied' });
    await expect(
      setAlias(fake.client, {
        modelId: 'm-1', alias: '@production', versionId: 'v-1', role: 'admin',
      }),
    ).rejects.toMatchObject({ code: 'ALIAS_UPSERT_FAILED' });
  });
});


// ──────────────────────────────────────────────────────────────────
// deleteAlias
// ──────────────────────────────────────────────────────────────────


describe('deleteAlias — happy paths', () => {
  it('admin can delete @production', async () => {
    const fake = makeFakeDb({
      ml_model_aliases: [
        seedAlias({ id: 'a-keep', alias: '@staging' }),
        seedAlias({ id: 'a-drop', alias: '@production' }),
      ],
    });

    await deleteAlias(fake.client, {
      modelId: 'm-1', alias: '@production', role: 'admin',
    });
    expect(fake.rows.ml_model_aliases.map((r) => (r as { id: string }).id)).toEqual(['a-keep']);
    expect(fake.deletes).toHaveLength(1);
    expect(fake.deletes[0].filters).toEqual({ model_id: 'm-1', alias: '@production' });
  });

  it('editor can delete non-@production aliases', async () => {
    const fake = makeFakeDb({
      ml_model_aliases: [seedAlias({ alias: '@champion' })],
    });
    await expect(
      deleteAlias(fake.client, {
        modelId: 'm-1', alias: '@champion', role: 'editor',
      }),
    ).resolves.toBeUndefined();
  });
});


describe('deleteAlias — RBAC rejections', () => {
  it('editor cannot delete @production', async () => {
    const fake = makeFakeDb({
      ml_model_aliases: [seedAlias({ alias: '@production' })],
    });
    await expect(
      deleteAlias(fake.client, {
        modelId: 'm-1', alias: '@production', role: 'editor',
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_ROLE' });
    expect(fake.deletes).toHaveLength(0);
    expect(fake.rows.ml_model_aliases).toHaveLength(1);
  });

  it('viewer cannot delete any alias', async () => {
    const fake = makeFakeDb({
      ml_model_aliases: [seedAlias({ alias: '@staging' })],
    });
    await expect(
      deleteAlias(fake.client, {
        modelId: 'm-1', alias: '@staging', role: 'viewer',
      }),
    ).rejects.toBeInstanceOf(InsufficientRoleError);
  });
});


describe('deleteAlias — validation order', () => {
  it('rejects invalid alias format before RBAC and DB', async () => {
    const fake = makeFakeDb();
    await expect(
      deleteAlias(fake.client, {
        modelId: 'm-1', alias: 'no-at', role: 'admin',
      }),
    ).rejects.toBeInstanceOf(AliasInvalidError);
    expect(fake.deletes).toHaveLength(0);
  });
});


describe('deleteAlias — failures', () => {
  it('wraps DB errors as ALIAS_DELETE_FAILED', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_model_aliases', 'delete', { message: 'fk restrict' });
    await expect(
      deleteAlias(fake.client, {
        modelId: 'm-1', alias: '@production', role: 'admin',
      }),
    ).rejects.toMatchObject({ code: 'ALIAS_DELETE_FAILED' });
  });
});


// ──────────────────────────────────────────────────────────────────
// resolveAlias / listAliases — read-only, role-free
// ──────────────────────────────────────────────────────────────────


describe('resolveAlias', () => {
  it('returns the alias row when found', async () => {
    const fake = makeFakeDb({
      ml_model_aliases: [seedAlias({ alias: '@production', version_id: 'v-7' })],
    });
    const a = await resolveAlias(fake.client, { modelId: 'm-1', alias: '@production' });
    expect(a.versionId).toBe('v-7');
  });

  it('throws AliasNotFoundError when alias is unset', async () => {
    const fake = makeFakeDb();
    await expect(
      resolveAlias(fake.client, { modelId: 'm-1', alias: '@production' }),
    ).rejects.toBeInstanceOf(AliasNotFoundError);
  });

  it('rejects invalid alias format', async () => {
    const fake = makeFakeDb();
    await expect(
      resolveAlias(fake.client, { modelId: 'm-1', alias: 'NotAnAlias' }),
    ).rejects.toBeInstanceOf(AliasInvalidError);
  });

  it('wraps DB errors as ALIAS_RESOLVE_FAILED', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_model_aliases', 'select', { message: 'boom' });
    await expect(
      resolveAlias(fake.client, { modelId: 'm-1', alias: '@production' }),
    ).rejects.toMatchObject({ code: 'ALIAS_RESOLVE_FAILED' });
  });
});


describe('listAliases', () => {
  it('returns aliases for a model, ordered by alias asc', async () => {
    const fake = makeFakeDb({
      ml_model_aliases: [
        seedAlias({ id: 'a-prod', alias: '@production' }),
        seedAlias({ id: 'a-stg', alias: '@staging' }),
        seedAlias({ id: 'a-champ', alias: '@champion' }),
        seedAlias({ id: 'a-other', model_id: 'm-2', alias: '@production' }),
      ],
    });

    const list = await listAliases(fake.client, { modelId: 'm-1' });
    expect(list.map((a) => a.alias)).toEqual(['@champion', '@production', '@staging']);
  });

  it('wraps DB errors as ALIAS_LIST_FAILED', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_model_aliases', 'select', { message: 'boom' });
    await expect(
      listAliases(fake.client, { modelId: 'm-1' }),
    ).rejects.toMatchObject({ code: 'ALIAS_LIST_FAILED' });
  });
});
