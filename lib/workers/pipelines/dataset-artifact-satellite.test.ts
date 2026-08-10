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
import { createDatasetArtifact, splitCarrier, GovernanceViolationError } from './dataset-output-materialiser';

interface Emitted { sql: string; params: unknown[] }

/**
 * Cliente falso: registra lo que se le pide y devuelve un id por INSERT.
 *
 * Los `SELECT` son los de la validación de tenencia (§4·1). `owner` es el
 * workspace que dicen tener el proyecto / el satélite / el schema — por defecto el
 * del caso feliz. Ponerlo a otro es lo que ejerce el rechazo.
 */
function fakeClient(owner: string | null = 'ws-1'): { client: any; emitted: Emitted[] } {
  const emitted: Emitted[] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      emitted.push({ sql, params });
      if (/^\s*SELECT/i.test(sql)) {
        return { rows: owner === null ? [] : [{ workspace_id: owner }], rowCount: owner ? 1 : 0 };
      }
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
  // ⚠️ Este caso fijaba, hasta I·3b, que el satélite recibía el carrier ENTERO.
  // Ya no: la gobernanza se separa de la config. Que el test fallara al hacer el
  // cambio es exactamente para lo que estaba — el contrato nuevo se escribe aquí,
  // no se descubre en producción.
  it('CON satélite: la config al satélite, la GOBERNANZA al canónico (I·3b)', async () => {
    const { client, emitted } = fakeClient();
    const res = await createDatasetArtifact(client, base as any);

    const satelite = emitted.find((e) => e.sql.includes('INSERT INTO project_files'))!;
    const dataset = emitted.find((e) => e.sql.includes('INSERT INTO datasets'))!;

    expect(satelite.params).toContain(JSON.stringify({ service: 'transform_path' }));
    expect(carrierOf(dataset)).toBe(JSON.stringify({ provenance: base.metadata.provenance }));
    // Y ni una clave repetida: la unión es el carrier original, sin solape.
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

// ── I·2 · §4·1 — LA PUERTA NIEGA ─────────────────────────────────────────────
//
// Es lo que la convierte de chokepoint en frontera. `warehouse-index.md` §5.2
// enumera siete piezas de gobernanza que se leen en la UI y no impiden nada, y
// cierra con «Index hoy sabe quién debería poder ver qué, y no lo impide». Una
// puerta de escritura que sólo registrase sería la octava.
describe('createDatasetArtifact · la puerta valida TENENCIA', () => {
  it('rechaza un proyecto de OTRO workspace', async () => {
    const { client } = fakeClient('ws-ajeno');
    await expect(createDatasetArtifact(client, base as any))
      .rejects.toThrow(GovernanceViolationError);
  });

  it('rechaza un proyecto que NO EXISTE (ausencia ≠ permitido)', async () => {
    const { client } = fakeClient(null);
    await expect(createDatasetArtifact(client, base as any))
      .rejects.toThrow(/no existe/);
  });

  it('NIEGA ANTES de escribir nada — ni satélite ni fila', async () => {
    const { client, emitted } = fakeClient('ws-ajeno');
    await expect(createDatasetArtifact(client, base as any)).rejects.toThrow();
    expect(emitted.some((e) => e.sql.includes('INSERT'))).toBe(false);
  });

  it('valida también el satélite ADOPTADO y la coordenada del Warehouse', async () => {
    for (const extra of [{ fileId: 'file-ajeno' }, { schemaId: 'sch-ajeno' }]) {
      const { client } = fakeClient('ws-ajeno');
      await expect(createDatasetArtifact(client, { ...base, ...extra } as any))
        .rejects.toThrow(GovernanceViolationError);
    }
  });

  it('el caso feliz sigue pasando (la guarda no bloquea lo legítimo)', async () => {
    const { client } = fakeClient('ws-1');
    await expect(createDatasetArtifact(client, base as any)).resolves.toBeTruthy();
  });
});

// ── I·3b · el carrier se PARTE: gobernanza al canónico, config al satélite ────
describe('splitCarrier · dónde vive cada mitad (I·3b)', () => {
  const meta = {
    service: 'pipeline_output', pipeline_output_id: 'po-1',
    provenance: { origin: 'derived', sourceDatasetIds: ['ds-padre'] },
    tags: ['pii'], classification: 'restricted',
  };

  it('CON satélite: la procedencia va al canónico y NO al satélite', () => {
    const { governance, app } = splitCarrier(meta, true);
    expect(governance).toEqual({
      provenance: meta.provenance, tags: ['pii'], classification: 'restricted',
    });
    expect(app).toEqual({ service: 'pipeline_output', pipeline_output_id: 'po-1' });
    expect('provenance' in app).toBe(false);
  });

  it('la UNIÓN de las dos mitades es el carrier original — no se pierde nada', () => {
    const { governance, app } = splitCarrier(meta, true);
    expect({ ...app, ...(governance ?? {}) }).toEqual(meta);
  });

  it('SIN satélite: todo al canónico, no hay nada que partir', () => {
    const { governance, app } = splitCarrier(meta, false);
    expect(governance).toEqual(meta);
    expect(app).toEqual({});
  });

  it('sin gobernanza, el canónico se queda en NULL (no un objeto vacío)', () => {
    const { governance, app } = splitCarrier({ service: 'sync' }, true);
    expect(governance).toBeNull();
    expect(app).toEqual({ service: 'sync' });
  });

  it('un carrier con SOLO config no ensucia `datasets.metadata`', () => {
    expect(splitCarrier({ media_set: true, item_count: 3 }, true).governance).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════
// ⭐ W4·1 — NACER SIN PROYECTO
// Spec: docs/architecture/w4-create-table.md §3·bis (H2)
// Migración: supabase/migrations/20261275_datasets_project_opcional.sql
//
// Un `CREATE TABLE` desde el SQL Editor no tiene proyecto ni carpeta: su casa es la
// coordenada del Warehouse. La alternativa —inventarle un `projectId` de relleno—
// fabricaría exactamente la deriva que W5·c censó (20 fantasmas).
//
// El satélite de Files ya era opcional desde I·2a.2; lo que faltaba era que el
// PROYECTO lo fuera, porque un dataset sin árbol de Files no tiene ninguno.
// ═══════════════════════════════════════════════════════════════════
describe('W4·1 · un dataset puede nacer SIN proyecto', () => {
  it('⭐ sin proyecto y sin satélite: nace, y `project_id` va NULL', async () => {
    const { client, emitted } = fakeClient();
    const res = await createDatasetArtifact(client, { ...base, projectId: null, satellite: false } as any);

    const dataset = emitted.find((e) => e.sql.includes('INSERT INTO datasets'))!;
    // El 4º parámetro es `project_id` (id, workspace, created_by, project, file).
    expect(dataset.params[3]).toBeNull();
    expect(res.fileId).toBeNull();
    expect(emitted.some((e) => e.sql.includes('INSERT INTO project_files'))).toBe(false);
  });

  it('sin proyecto NO se consulta `user_projects` — no hay nada que validar', async () => {
    // Si se consultara con `null`, el SELECT no devolvería fila y el rechazo diría
    // «el proyecto null no pertenece al workspace»: un diagnóstico que manda a mirar
    // la tenencia cuando lo que pasa es que no hay proyecto.
    const { client, emitted } = fakeClient();
    await createDatasetArtifact(client, { ...base, projectId: null, satellite: false } as any);
    expect(emitted.some((e) => e.sql.includes('user_projects'))).toBe(false);
  });

  it('⛔ sin proyecto PERO con satélite: se rechaza, y el mensaje dice qué falta', async () => {
    // Un satélite es una fila de `project_files`, que exige proyecto. Dejar pasar
    // esto reventaría tres pasos más abajo con un NOT NULL violation sobre OTRA
    // tabla — el error apuntaría al sitio equivocado.
    const { client } = fakeClient();
    await expect(
      createDatasetArtifact(client, { ...base, projectId: null } as any),
    ).rejects.toThrow(GovernanceViolationError);
    await expect(
      createDatasetArtifact(client, { ...base, projectId: null } as any),
    ).rejects.toThrow(/sin satélite/);
  });

  it('⛔ el NEGATIVO · CON proyecto se sigue validando la tenencia', async () => {
    // Sin este par, «acepta null» habría podido colarse como «ya no comprueba nada».
    const { client } = fakeClient('ws-AJENO');
    await expect(createDatasetArtifact(client, base as any)).rejects.toThrow(/no pertenece al workspace/);
  });

  it('sin proyecto pero ADOPTANDO un satélite existente: vale (el fileId ya trae su casa)', async () => {
    const { client, emitted } = fakeClient();
    const res = await createDatasetArtifact(client, { ...base, projectId: null, fileId: 'file-existente' } as any);
    expect(res.fileId).toBe('file-existente');
    expect(emitted.some((e) => e.sql.includes('INSERT INTO project_files'))).toBe(false);
  });
});
