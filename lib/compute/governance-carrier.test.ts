// lib/compute/governance-carrier.test.ts
//
// Las DOS fugas del carrier de gobernanza — el pilar 3 (Index) perdía procedencia
// en silencio, y ninguna prueba lo veía.
//
// FUGA 1 · FORMA. Los tres chokepoints de derivación escriben el bloque ANIDADO
//   (`metadata.provenance`) y `hydrateGovernance` aplanaba el nivel superior, así que
//   `governance.provenance.sourceDatasetIds` era undefined desde el PRIMER salto de
//   derivación. El linaje se escribía y no se leía.
// FUGA 2 · NOMBRE. El único productor real del path EDC escribe `edc_transfer_id`
//   (snake) y el contrato declara `edcTransferId` (camel). `counterparty` llegaba
//   sólo porque el nombre coincide en las dos convenciones; el transfer y el acuerdo
//   NO llegaban nunca.
//
// Por qué esto no lo cazó nada: el smoke que valida la gobernanza escribía metadata
// PLANO y en camelCase — es decir, la única forma que producción NO usa. Verde en
// falso. Aquí se fijan las formas REALES, tomadas de los productores del repo.

import { describe, it, expect } from 'vitest';
import { hydrateGovernance, resolveCarrier } from './junction';

describe('hydrateGovernance · forma del carrier', () => {
  // La forma que escribe `dataset-output-materialiser.ts:784-789` (y las dos ramas
  // equivalentes de `transformPaths.ts`): claves de servicio en la raíz + el bloque
  // de procedencia ANIDADO bajo `provenance`.
  const derivado = {
    service: 'pipeline_output',
    pipeline_output_id: 'po-1',
    source_dataset_id: 'ds-padre',
    provenance: {
      origin: 'derived',
      sourceDatasetIds: ['ds-padre'],
      counterparty: 'demo-partner',
      edcTransferId: 'tx-1',
      agreementId: 'ag-1',
    },
  };

  it('desanida el bloque de derivación (FUGA 1)', () => {
    const g = hydrateGovernance('pipeline_output', derivado);
    expect(g.provenance?.sourceDatasetIds).toEqual(['ds-padre']);
    expect(g.provenance?.origin).toBe('derived');
  });

  it('propaga la frontera del dataspace a través de la derivación', () => {
    const g = hydrateGovernance('pipeline_output', derivado);
    expect(g.provenance?.counterparty).toBe('demo-partner');
    expect(g.provenance?.edcTransferId).toBe('tx-1');
    expect(g.provenance?.agreementId).toBe('ag-1');
  });

  it('no deja el bloque anidado dentro de sí mismo', () => {
    const g = hydrateGovernance('pipeline_output', derivado);
    expect(g.provenance).not.toHaveProperty('provenance');
  });

  it('sigue leyendo la forma PLANA (el aterrizaje EDC)', () => {
    const g = hydrateGovernance('edc_consumer', {
      origin: 'edc_consumer',
      counterparty: 'demo-partner',
      edcTransferId: 'tx-2',
      agreementId: 'ag-2',
    });
    expect(g.provenance?.counterparty).toBe('demo-partner');
    expect(g.provenance?.edcTransferId).toBe('tx-2');
    expect(g.provenance?.agreementId).toBe('ag-2');
  });
});

describe('hydrateGovernance · convención de nombres', () => {
  // La forma EXACTA que `lakehouse-landing.ts` escribió en producción hasta hoy.
  // Las filas ya aterrizadas la llevan, así que el lector tiene que recuperarlas.
  const edcHistorico = {
    source: 'edc_consumer',
    edc_transfer_id: 'tx-legacy',
    edc_agreement_id: 'ag-legacy',
    counterparty: 'demo-partner',
  };

  it('traduce snake_case → camelCase en los slots del contrato (FUGA 2)', () => {
    const g = hydrateGovernance('edc_consumer', edcHistorico);
    expect(g.provenance?.edcTransferId).toBe('tx-legacy');
    expect(g.provenance?.agreementId).toBe('ag-legacy');
    expect(g.provenance?.counterparty).toBe('demo-partner');
  });

  it('acepta también `agreement_id` sin el prefijo edc_', () => {
    const g = hydrateGovernance(null, { agreement_id: 'ag-3' });
    expect(g.provenance?.agreementId).toBe('ag-3');
  });

  it('lo camelCase EXPLÍCITO gana sobre el alias snake', () => {
    const g = hydrateGovernance(null, { edc_transfer_id: 'viejo', edcTransferId: 'nuevo' });
    expect(g.provenance?.edcTransferId).toBe('nuevo');
  });

  it('el anidado gana sobre la raíz — es lo que escribió el productor', () => {
    const g = hydrateGovernance(null, {
      counterparty: 'raiz',
      provenance: { counterparty: 'anidado' },
    });
    expect(g.provenance?.counterparty).toBe('anidado');
  });
});

describe('hydrateGovernance · lo que NO debe cambiar', () => {
  it('rellena `origin` con el service cuando el carrier no lo trae', () => {
    expect(hydrateGovernance('sync', {}).provenance?.origin).toBe('sync');
  });

  it('un `provenance` que no es objeto no rompe la hidratación', () => {
    for (const raro of ['texto', 42, ['a'], null]) {
      const g = hydrateGovernance('sync', { provenance: raro, counterparty: 'c' });
      expect(g.provenance?.counterparty).toBe('c');
    }
  });

  it('tags / classification / schemaVersionId salen de la RAÍZ del carrier', () => {
    const g = hydrateGovernance('sync', {
      tags: ['pii'],
      classification: 'restricted',
      schema_version_id: 'sv-1',
      provenance: { tags: ['no-cuenta'] },
    });
    expect(g.tags).toEqual(['pii']);
    expect(g.classification).toBe('restricted');
    expect(g.schemaVersionId).toBe('sv-1');
  });

  it('conserva las claves libres del carrier (index signature)', () => {
    const g = hydrateGovernance('sync', { provenance: { upstreamOrigins: ['edc_consumer'] } });
    expect(g.provenance?.upstreamOrigins).toEqual(['edc_consumer']);
  });
});

// ── I·3 · LA TERCERA FUGA: el carrier que no se miraba ────────────────────────
//
// Las fugas 1 y 2 eran de FORMA y de NOMBRE — el dato estaba escrito y el lector no
// sabía sacarlo. Ésta es de COLUMNA: un objeto sin satélite de Files (`file_id`
// NULL, permitido desde `20260631`) tenía su gobernanza en `datasets.metadata`, y
// `resolveIdentity` sólo leía `project_files.metadata`. No se perdía un campo: se
// perdía el carrier entero. Medido: 5 datasets en producción, uno una VIEW del
// SQL Editor.
describe('resolveCarrier · las dos columnas del carrier (I·3)', () => {
  it('un objeto SIN satélite entrega la gobernanza de datasets.metadata', () => {
    const carrier = resolveCarrier({ provenance: { origin: 'sql_editor_ddl' }, tags: ['pii'] }, {});
    const g = hydrateGovernance('view', carrier);
    expect(g.provenance?.origin).toBe('sql_editor_ddl');
    expect(g.tags).toEqual(['pii']);
  });

  it('un objeto satelitado sigue leyendo su project_files.metadata (sin cambio)', () => {
    const carrier = resolveCarrier(null, { provenance: { sourceDatasetIds: ['ds-padre'] } });
    expect(hydrateGovernance('pipeline_output', carrier).provenance?.sourceDatasetIds)
      .toEqual(['ds-padre']);
  });

  it('el CANÓNICO gana sobre el satélite — es la precedencia del contrato D1', () => {
    const carrier = resolveCarrier({ classification: 'restricted' }, { classification: 'public' });
    expect(hydrateGovernance('sync', carrier).classification).toBe('restricted');
  });

  it('las claves que sólo tiene el satélite sobreviven al merge', () => {
    const carrier = resolveCarrier({ tags: ['nuevo'] }, { schema_version_id: 'sv-1' });
    const g = hydrateGovernance('sync', carrier);
    expect(g.schemaVersionId).toBe('sv-1');
    expect(g.tags).toEqual(['nuevo']);
  });

  it('sin ninguna de las dos, no rompe (el caso de los 101 sin gobernanza)', () => {
    expect(resolveCarrier(null, null)).toEqual({});
    expect(hydrateGovernance('sync', resolveCarrier(undefined, undefined)).provenance?.origin).toBe('sync');
  });
});
