// lib/ml/registry/models.test.ts
//
// Unit tests for the registered-models service. Uses _fake-supabase.ts
// — no real DB. Covers happy paths, UNIQUE collision, not-found, and
// generic DB-error wrapping.

import { describe, expect, it } from 'vitest';
import { makeFakeDb } from './_fake-supabase';
import {
  ModelNameTakenError,
  ModelNotFoundError,
  RegistryError,
} from './errors';
import {
  createModel,
  getModelById,
  getModelByName,
  listModels,
} from './models';


describe('createModel', () => {
  it('inserts a row and returns the camelCased model', async () => {
    const fake = makeFakeDb();
    fake.nextDefaults('ml_registered_models', {
      id: 'model-1',
      created_at: '2026-05-02T00:00:00.000Z',
      updated_at: '2026-05-02T00:00:00.000Z',
    });

    const model = await createModel(fake.client, {
      workspaceId: 'ws-1',
      name: 'churn',
      description: 'churn predictor',
      createdBy: 'user_abc',
    });

    expect(model).toEqual({
      id: 'model-1',
      workspaceId: 'ws-1',
      name: 'churn',
      description: 'churn predictor',
      createdBy: 'user_abc',
      createdAt: '2026-05-02T00:00:00.000Z',
      updatedAt: '2026-05-02T00:00:00.000Z',
      createdFrom: 'studio',
    });
    expect(fake.inserts).toHaveLength(1);
    expect(fake.inserts[0].table).toBe('ml_registered_models');
    expect(fake.inserts[0].payload).toMatchObject({
      workspace_id: 'ws-1',
      name: 'churn',
      description: 'churn predictor',
      created_by: 'user_abc',
      created_from: 'studio',
    });
  });

  it('stamps created_from=notebook when the panel route asks for it', async () => {
    const fake = makeFakeDb();
    const model = await createModel(fake.client, {
      workspaceId: 'ws-1',
      name: 'from-notebook',
      createdFrom: 'notebook',
    });
    expect(model.createdFrom).toBe('notebook');
    expect(fake.inserts[0].payload).toMatchObject({ created_from: 'notebook' });
  });

  it('null-coerces missing description and createdBy', async () => {
    const fake = makeFakeDb();
    const model = await createModel(fake.client, {
      workspaceId: 'ws-1',
      name: 'minimal',
    });
    expect(model.description).toBeNull();
    expect(model.createdBy).toBeNull();
    expect(fake.inserts[0].payload).toMatchObject({
      description: null,
      created_by: null,
    });
  });

  it('throws ModelNameTakenError on UNIQUE collision (PostgREST 23505)', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_registered_models', 'insert', {
      code: '23505',
      message: 'duplicate key value violates unique constraint',
    });

    await expect(
      createModel(fake.client, { workspaceId: 'ws-1', name: 'churn' }),
    ).rejects.toBeInstanceOf(ModelNameTakenError);
  });

  it('wraps other DB errors as RegistryError MODEL_INSERT_FAILED', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_registered_models', 'insert', { message: 'connection refused' });

    await expect(
      createModel(fake.client, { workspaceId: 'ws-1', name: 'x' }),
    ).rejects.toMatchObject({
      name: 'RegistryError',
      code: 'MODEL_INSERT_FAILED',
    });
  });
});


describe('getModelById', () => {
  it('returns the camelCased model when found', async () => {
    const fake = makeFakeDb({
      ml_registered_models: [{
        id: 'm-1',
        workspace_id: 'ws-1',
        name: 'churn',
        description: null,
        created_by: 'u-1',
        created_at: 't0',
        updated_at: 't1',
      }],
    });

    const model = await getModelById(fake.client, 'm-1');
    expect(model.id).toBe('m-1');
    expect(model.workspaceId).toBe('ws-1');
    expect(model.name).toBe('churn');
  });

  it('throws ModelNotFoundError when missing', async () => {
    const fake = makeFakeDb();
    await expect(getModelById(fake.client, 'nope')).rejects.toBeInstanceOf(
      ModelNotFoundError,
    );
  });

  it('wraps DB errors as MODEL_LOOKUP_FAILED', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_registered_models', 'select', { message: 'rls denied' });
    await expect(getModelById(fake.client, 'm-1')).rejects.toMatchObject({
      code: 'MODEL_LOOKUP_FAILED',
    });
  });
});


describe('getModelByName', () => {
  it('filters by workspace + name', async () => {
    const fake = makeFakeDb({
      ml_registered_models: [
        {
          id: 'm-1',
          workspace_id: 'ws-1',
          name: 'churn',
          description: null,
          created_by: null,
          created_at: 't',
          updated_at: 't',
        },
        {
          id: 'm-2',
          workspace_id: 'ws-2', // different workspace, same name
          name: 'churn',
          description: null,
          created_by: null,
          created_at: 't',
          updated_at: 't',
        },
      ],
    });

    const model = await getModelByName(fake.client, 'ws-1', 'churn');
    expect(model.id).toBe('m-1');
  });

  it('throws ModelNotFoundError when no match', async () => {
    const fake = makeFakeDb();
    await expect(
      getModelByName(fake.client, 'ws-1', 'ghost'),
    ).rejects.toBeInstanceOf(ModelNotFoundError);
  });
});


describe('listModels', () => {
  it('returns workspace models, ordered by updated_at desc, capped by limit', async () => {
    const fake = makeFakeDb({
      ml_registered_models: [
        { id: 'm-old', workspace_id: 'ws-1', name: 'a', description: null, created_by: null, created_at: 't0', updated_at: '2026-01-01' },
        { id: 'm-new', workspace_id: 'ws-1', name: 'b', description: null, created_by: null, created_at: 't0', updated_at: '2026-05-01' },
        { id: 'm-mid', workspace_id: 'ws-1', name: 'c', description: null, created_by: null, created_at: 't0', updated_at: '2026-03-01' },
        { id: 'm-other', workspace_id: 'ws-2', name: 'd', description: null, created_by: null, created_at: 't0', updated_at: '2026-12-01' },
      ],
    });

    const models = await listModels(fake.client, { workspaceId: 'ws-1' });
    expect(models.map((m) => m.id)).toEqual(['m-new', 'm-mid', 'm-old']);
  });

  it('clamps limit to [1, 500]', async () => {
    const fake = makeFakeDb({
      ml_registered_models: Array.from({ length: 10 }).map((_, i) => ({
        id: `m-${i}`,
        workspace_id: 'ws-1',
        name: `n${i}`,
        description: null,
        created_by: null,
        created_at: 't',
        updated_at: `t-${String(10 - i).padStart(2, '0')}`,
      })),
    });

    const limited = await listModels(fake.client, { workspaceId: 'ws-1', limit: 3 });
    expect(limited).toHaveLength(3);

    // limit=0 → clamped to 1
    const oneRow = await listModels(fake.client, { workspaceId: 'ws-1', limit: 0 });
    expect(oneRow).toHaveLength(1);
  });

  it('filters by created_from when provided (notebook panel scope)', async () => {
    const fake = makeFakeDb({
      ml_registered_models: [
        { id: 'm-nb', workspace_id: 'ws-1', name: 'a', description: null, created_by: null, created_at: 't', updated_at: '2026-02-01', created_from: 'notebook' },
        { id: 'm-st', workspace_id: 'ws-1', name: 'b', description: null, created_by: null, created_at: 't', updated_at: '2026-01-01', created_from: 'studio' },
      ],
    });

    const notebookOnly = await listModels(fake.client, { workspaceId: 'ws-1', createdFrom: 'notebook' });
    expect(notebookOnly.map((m) => m.id)).toEqual(['m-nb']);

    const all = await listModels(fake.client, { workspaceId: 'ws-1' });
    expect(all.map((m) => m.id)).toEqual(['m-nb', 'm-st']);
  });

  it('wraps DB errors as MODEL_LIST_FAILED', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_registered_models', 'select', { message: 'boom' });
    await expect(
      listModels(fake.client, { workspaceId: 'ws-1' }),
    ).rejects.toMatchObject({ code: 'MODEL_LIST_FAILED' });
  });
});


describe('RegistryError shape', () => {
  it('exposes code + message + cause', () => {
    const cause = new Error('original');
    const err = new RegistryError('MODEL_INSERT_FAILED', 'wrapper', cause);
    expect(err.name).toBe('RegistryError');
    expect(err.code).toBe('MODEL_INSERT_FAILED');
    expect(err.message).toBe('wrapper');
    expect(err.cause).toBe(cause);
  });
});
