import { describe, expect, it } from 'vitest';
import { resolveDatasetTarget, datasetIdFromTableName } from './catalog-authz';

// El caso REAL, medido el 2026-08-09: Spark pidió `.snapshots` para verificar la
// firma del commit y la puerta respondió `unknown-table`.
const HEX = 'bc8cb76a57af453ea0123ef236d39ce6';
const TABLA = `ds_${HEX}`;
const UUID = 'bc8cb76a-57af-453e-a012-3ef236d39ce6';
const SEP = String.fromCharCode(31);

describe('resolveDatasetTarget · tablas de metadata de Iceberg', () => {
  it('la tabla normal resuelve como siempre y NO se marca como metadata', () => {
    expect(resolveDatasetTarget(TABLA, `main${SEP}test`)).toEqual({ datasetId: UUID, metadata: false });
  });

  it('⭐ la de metadata resuelve al dataset BASE que viaja en el namespace', () => {
    // Ésta es la petición exacta que fallaba:
    //   GET /v1/{prefix}/namespaces/main␟test␟ds_bc8c…/tables/snapshots
    expect(resolveDatasetTarget('snapshots', `main${SEP}test${SEP}${TABLA}`)).toEqual({
      datasetId: UUID,
      metadata: true,
    });
  });

  it('acepta el namespace en punto además de con 0x1F', () => {
    expect(resolveDatasetTarget('history', `main.test.${TABLA}`)?.datasetId).toBe(UUID);
  });

  it('cubre las tablas de metadata que necesita el mantenimiento', () => {
    for (const t of ['files', 'manifests', 'partitions', 'refs', 'all_manifests', 'metadata_log_entries']) {
      expect(resolveDatasetTarget(t, `main${SEP}${TABLA}`)?.datasetId, t).toBe(UUID);
    }
  });

  it('⛔ NO relaja: un nombre inventado sigue sin resolver', () => {
    // Si esto pasara, cualquier tabla bajo un namespace con forma de dataset
    // quedaría autorizada por el nombre de su padre.
    expect(resolveDatasetTarget('cualquier_cosa', `main${SEP}test${SEP}${TABLA}`)).toBeNull();
  });

  it('⛔ NO relaja: metadata sobre un namespace que NO acaba en dataset', () => {
    expect(resolveDatasetTarget('snapshots', `main${SEP}test`)).toBeNull();
    expect(resolveDatasetTarget('snapshots', undefined)).toBeNull();
  });

  it('sin tabla no hay objetivo', () => {
    expect(resolveDatasetTarget(undefined, `main${SEP}${TABLA}`)).toBeNull();
  });

  it('`datasetIdFromTableName` se mantiene ESTRICTA — el cambio no la toca', () => {
    expect(datasetIdFromTableName('snapshots')).toBeNull();
    expect(datasetIdFromTableName(TABLA)).toBe(UUID);
  });
});
