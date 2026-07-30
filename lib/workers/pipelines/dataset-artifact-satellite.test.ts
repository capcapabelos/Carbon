// lib/workers/pipelines/dataset-artifact-satellite.test.ts
// ═══════════════════════════════════════════════════════════════════
// I·2a.2 — el nacimiento SIN satélite, y con él el primer uso real del
// carrier CANÓNICO.
//
// La propiedad que se fija no es «createDatasetArtifact funciona»: es
// **dónde acaba el carrier de gobernanza**, que es lo que I·3b va a mover.
//
//   · con satélite (por defecto) → `project_files.metadata`. Sin cambios
//     para los 101 datasets satelitados de producción.
//   · sin satélite               → `datasets.metadata`, y NI UN INSERT a
//     `project_files`.
//   · NUNCA a los dos. Duplicarlo reintroduciría el problema que el pilar 3
//     ya tiene con `row_count`: dos copias del mismo hecho y nadie sabe cuál
//     manda.
//
// Se comprueba sobre el SQL emitido con un cliente falso, porque el fallo que
// importa es estructural (¿se emitió el INSERT del satélite?), no de valor.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { createDatasetArtifact } from './dataset-output-materialiser';

interface Emitted { sql: string; params: unknown[] }

/** Cliente falso: registra lo que se le pide y devuelve un id por INSERT. */
function fakeClient(): { client: any; emitted: Emitted[] } {
  const emitted: Emitted[] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      emitted.push({ sql, params });
      return { rows: [{ id: sql.includes('project_files') ? 'file-1' : 'ds-1' }], rowCount: 1 };
    },
  };
  return { client, emitted };
}

const base = {
  workspaceId: 'ws-1',
  projectId: 'proj-1',
  createdBy: 'tester',
  parentId: null,
  name: 'salida',
  service: 'transform_path',
  metadata: { service: 'transform_path', provenance: { sourceDatasetIds: ['ds-padre'] } },
  schema: [{ name: 'a', type: 'String', nullable: true }],
};

/** El índice del parámetro `metadata` en el INSERT de `datasets` (el último). */
const carrierOf = (e: Emitted) => e.params[e.params.length - 1];

describe('createDatasetArtifact · dónde vive el carrier', () => {
  it('CON satélite (por defecto): el carrier va a project_files y NO a datasets', async () => {
    const { client, emitted } = fakeClient();
    const res = await createDatasetArtifact(client, base as any);

    const satelite = emitted.find((e) => e.sql.includes('INSERT INTO project_files'));
    const dataset = emitted.find((e) => e.sql.includes('INSERT INTO datasets'))!;

    expect(satelite).toBeDefined();
    expect(satelite!.params).toContain(JSON.stringify(base.metadata));
    // `datasets.metadata` se queda NULL: el carrier no se duplica.
    expect(carrierOf(dataset)).toBeNull();
    expect(res.fileId).toBe('file-1');
  });

  it('SIN satélite: no se emite ni un INSERT a project_files', async () => {
    const { client, emitted } = fakeClient();
    const res = await createDatasetArtifact(client, { ...base, satellite: false } as any);

    expect(emitted.some((e) => e.sql.includes('INSERT INTO project_files'))).toBe(false);
    expect(res.fileId).toBeNull();
  });

  it('SIN satélite: el carrier va a datasets.metadata — el canónico', async () => {
    const { client, emitted } = fakeClient();
    await createDatasetArtifact(client, { ...base, satellite: false } as any);

    const dataset = emitted.find((e) => e.sql.includes('INSERT INTO datasets'))!;
    expect(dataset.sql).toContain('metadata');
    expect(carrierOf(dataset)).toBe(JSON.stringify(base.metadata));
  });

  it('SIN satélite: la fila nace con file_id NULL', async () => {
    const { client, emitted } = fakeClient();
    await createDatasetArtifact(client, { ...base, satellite: false } as any);

    const dataset = emitted.find((e) => e.sql.includes('INSERT INTO datasets'))!;
    // El 5º parámetro del INSERT es `file_id` (id, workspace, created_by, project, file).
    expect(dataset.params[4]).toBeNull();
  });

  it('`satellite: true` explícito se comporta como el defecto', async () => {
    const { client, emitted } = fakeClient();
    await createDatasetArtifact(client, { ...base, satellite: true } as any);
    expect(emitted.some((e) => e.sql.includes('INSERT INTO project_files'))).toBe(true);
  });

  it('el tier y la coordenada viajan en las dos modalidades', async () => {
    for (const satellite of [true, false]) {
      const { client, emitted } = fakeClient();
      await createDatasetArtifact(client, {
        ...base, satellite, tier: 'bronze', schemaId: 'sch-1',
      } as any);
      const dataset = emitted.find((e) => e.sql.includes('INSERT INTO datasets'))!;
      expect(dataset.params).toContain('bronze');
      expect(dataset.params).toContain('sch-1');
    }
  });
});
