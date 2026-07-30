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

  // ── I·2b · el TERCER modo: adoptar un satélite que ya existe ──
  //
  // Lo destapó /api/datasets/parse: ahí el project_files nació antes (es el
  // fichero que el usuario subió) y el dataset llega después, al parsearlo. No es
  // «con satélite» ni «sin satélite».
  it('ADOPTAR: con `fileId` no se crea satélite y la fila apunta al existente', async () => {
    const { client, emitted } = fakeClient();
    const res = await createDatasetArtifact(client, { ...base, fileId: 'file-preexistente' } as any);

    expect(emitted.some((e) => e.sql.includes('INSERT INTO project_files'))).toBe(false);
    expect(res.fileId).toBe('file-preexistente');
    const dataset = emitted.find((e) => e.sql.includes('INSERT INTO datasets'))!;
    expect(dataset.params[4]).toBe('file-preexistente');
  });

  it('ADOPTAR: el carrier va al CANÓNICO — la metadata del satélite es ajena', async () => {
    const { client, emitted } = fakeClient();
    await createDatasetArtifact(client, { ...base, fileId: 'file-preexistente' } as any);
    const dataset = emitted.find((e) => e.sql.includes('INSERT INTO datasets'))!;
    // Sobrescribir project_files.metadata pisaría el nombre/tamaño/parseo del
    // fichero, que los escribió otro.
    expect(carrierOf(dataset)).toBe(JSON.stringify(base.metadata));
  });

  it('`fileId` gana sobre `satellite: true` — la precedencia es explícita', async () => {
    const { client, emitted } = fakeClient();
    await createDatasetArtifact(client, { ...base, satellite: true, fileId: 'file-x' } as any);
    expect(emitted.some((e) => e.sql.includes('INSERT INTO project_files'))).toBe(false);
  });

  it('`satelliteType` llega al satélite (por defecto, `dataset`)', async () => {
    // No es cosmético: de él depende cómo pinta el árbol de Files el artefacto.
    // En producción hay 90 `dataset`, 4 `media_set` y 3 `unstructured_dataset`;
    // la puerta hardcodeaba el primero, así que los file-backed no podían pasar.
    const { client, emitted } = fakeClient();
    await createDatasetArtifact(client, { ...base, satelliteType: 'media_set' } as any);
    expect(emitted.find((e) => e.sql.includes('INSERT INTO project_files'))!.params)
      .toContain('media_set');

    const { client: c2, emitted: e2 } = fakeClient();
    await createDatasetArtifact(c2, base as any);
    expect(e2.find((e) => e.sql.includes('INSERT INTO project_files'))!.params)
      .toContain('dataset');
  });

  it('`satelliteSourceId` llega al satélite (por defecto, cadena vacía)', async () => {
    const { client, emitted } = fakeClient();
    await createDatasetArtifact(client, { ...base, satelliteSourceId: 'cred-1' } as any);
    const satelite = emitted.find((e) => e.sql.includes('INSERT INTO project_files'))!;
    expect(satelite.params).toContain('cred-1');

    const { client: c2, emitted: e2 } = fakeClient();
    await createDatasetArtifact(c2, base as any);
    expect(e2.find((e) => e.sql.includes('INSERT INTO project_files'))!.params).toContain('');
  });

  // ── I·2b · lo que la puerta OMITE, que no es lo mismo que estampar NULL ──
  it('un opcional AUSENTE no se menciona en la sentencia (manda el DEFAULT)', async () => {
    const { client, emitted } = fakeClient();
    await createDatasetArtifact(client, base as any);
    const dataset = emitted.find((e) => e.sql.includes('INSERT INTO datasets'))!;
    // Los 28 datasets nacidos por esta puerta tienen content_type='table' y
    // storage_backend='postgres' SIN que nadie los escriba: son DEFAULTs. Un NULL
    // explícito los anularía.
    expect(dataset.sql).not.toContain('content_type');
    expect(dataset.sql).not.toContain('storage_backend');
    expect(dataset.sql).not.toContain('credential_id');
  });

  it('un `null` EXPLÍCITO sí se transmite — es una intención, no una ausencia', async () => {
    const { client, emitted } = fakeClient();
    await createDatasetArtifact(client, { ...base, credentialId: null } as any);
    const dataset = emitted.find((e) => e.sql.includes('INSERT INTO datasets'))!;
    expect(dataset.sql).toContain('credential_id');
    expect(dataset.params[dataset.params.length - 1]).toBeNull();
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
