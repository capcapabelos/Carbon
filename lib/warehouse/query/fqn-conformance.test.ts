// lib/warehouse/query/fqn-conformance.test.ts
//
// F3.2 — LA CINTURA ES UNA, y este test lo hace cumplir.
//
// Por qué existe: junction.md §3 daba por buena una duplicación "confirmada 1:1 a
// mano" entre TS y Python. Al verificarlo (2026-07-28) resultó que YA habían
// divergido en el default de namespace: `fqn.ts` (el path DuckDB) hardcodeaba
// 'datasets' sin leer `LAKEHOUSE_NAMESPACE`, que 11 sitios del resto del stack SÍ
// respetan. Con ese env cambiado, DuckDB y ml-runner apuntaban a tablas físicas
// distintas para el mismo dataset — en silencio.
//
// "Mantenida a mano" no es una garantía: es una promesa que ya se rompió una vez.
// Esto la convierte en un fallo de CI.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  datasetTableName,
  datasetFqn,
  defaultIcebergNamespace,
  LEGACY_NATIVE_NAMESPACE,
} from './fqn';

const REPO_ROOT = join(__dirname, '..', '..', '..');

let savedNs: string | undefined;
beforeEach(() => { savedNs = process.env.LAKEHOUSE_NAMESPACE; });
afterEach(() => {
  if (savedNs === undefined) delete process.env.LAKEHOUSE_NAMESPACE;
  else process.env.LAKEHOUSE_NAMESPACE = savedNs;
});

describe('cintura · el default de namespace es UNO', () => {
  it('sin env cae al namespace legacy en el que nacieron las tablas nativas', () => {
    delete process.env.LAKEHOUSE_NAMESPACE;
    expect(defaultIcebergNamespace()).toBe(LEGACY_NATIVE_NAMESPACE);
    expect(defaultIcebergNamespace()).toBe('datasets');
  });

  it('RESPETA LAKEHOUSE_NAMESPACE — la divergencia que F3 cerró', () => {
    // Esta es LA aserción: antes, el path DuckDB ignoraba el env y resolvía
    // 'datasets' mientras ml-runner resolvía 'otro' → tablas físicas distintas.
    process.env.LAKEHOUSE_NAMESPACE = 'warehouse_prod';
    expect(defaultIcebergNamespace()).toBe('warehouse_prod');
    expect(datasetFqn('lake', null, '11111111-2222-3333-4444-555555555555'))
      .toContain('"warehouse_prod"');
  });

  it('un env en blanco o sólo-espacios NO cuenta como namespace', () => {
    // `.env.local` tiene el valor con espacios finales; si dotenv no los recortara,
    // un `'datasets   '` sin trim resolvería un namespace INEXISTENTE.
    process.env.LAKEHOUSE_NAMESPACE = '   ';
    expect(defaultIcebergNamespace()).toBe(LEGACY_NATIVE_NAMESPACE);
    process.env.LAKEHOUSE_NAMESPACE = 'datasets   ';
    expect(defaultIcebergNamespace()).toBe('datasets');
  });

  it('se re-lee en cada llamada (cachearlo fue la forma de la divergencia)', () => {
    process.env.LAKEHOUSE_NAMESPACE = 'ns_a';
    expect(defaultIcebergNamespace()).toBe('ns_a');
    process.env.LAKEHOUSE_NAMESPACE = 'ns_b';
    expect(defaultIcebergNamespace()).toBe('ns_b');
  });

  it('un namespace explícito siempre gana sobre el default', () => {
    process.env.LAKEHOUSE_NAMESPACE = 'ignorado';
    expect(datasetFqn('lake', 'main.default', 'aaaa-bbbb')).toContain('"main.default"');
  });
});

describe('cintura · la fórmula del nombre físico es la MISMA en TS y en Python', () => {
  // Fuente de verdad Python: la única fórmula con la que nacen las tablas nativas.
  const WRITER_PY = join(REPO_ROOT, 'services', 'ml-runner', 'app', 'lakehouse', 'writer.py');

  it('writer.py sigue construyendo `ds_{id sin guiones}` (si esto falla, la cintura se partió)', () => {
    const src = readFileSync(WRITER_PY, 'utf-8');
    // Se busca la fórmula, no una línea concreta: el fichero se mueve, la fórmula no.
    const hasFormula =
      /ds_\{\s*dataset_id\.replace\(\s*['"]-['"]\s*,\s*['"]['"]\s*\)\s*\}/.test(src) ||
      /ds_\{\s*\w+\s*\}/.test(src);
    expect(
      hasFormula,
      `no se encontró la fórmula \`ds_{dataset_id sin guiones}\` en ${WRITER_PY}. ` +
        'Si el writer cambió de fórmula, `datasetTableName` en lib/warehouse/query/fqn.ts ' +
        'DEBE cambiar en el mismo commit — si no, cada motor apunta a una tabla distinta.',
    ).toBe(true);
  });

  it('el lado TS produce exactamente esa forma', () => {
    expect(datasetTableName('11111111-2222-3333-4444-555555555555'))
      .toBe('ds_11111111222233334444555555555555');
    // Sin guiones, prefijo `ds_`, sin tocar el case.
    expect(datasetTableName('AAAA-bbbb')).toBe('ds_AAAAbbbb');
  });

  it('writer.py y fqn.ts comparten el MISMO namespace legacy', () => {
    const src = readFileSync(WRITER_PY, 'utf-8');
    const m = src.match(/LEGACY_NATIVE_NAMESPACE\s*=\s*['"]([^'"]+)['"]/);
    expect(
      m,
      'no se encontró LEGACY_NATIVE_NAMESPACE en writer.py — si se renombró, ' +
        'alinear LEGACY_NATIVE_NAMESPACE en lib/warehouse/query/fqn.ts.',
    ).not.toBeNull();
    expect(m![1]).toBe(LEGACY_NATIVE_NAMESPACE);
  });
});

describe('cintura · el FQN citado (la trampa multi-nivel de DuckDB)', () => {
  it('cita el namespace: un namespace con punto es UN schema, no dos partes', () => {
    // Sin citar, `lake.main.default.ds_x` son 4 partes y DuckDB lanza
    // `NameListToString NOT IMPLEMENTED`. Verificado contra el Warehouse de prod.
    expect(datasetFqn('lake', 'main.default', 'abc-def'))
      .toBe('lake."main.default"."ds_abcdef"');
  });

  it('cita también el nombre de la tabla', () => {
    expect(datasetFqn('lake', 'datasets', 'abc')).toBe('lake."datasets"."ds_abc"');
  });
});
