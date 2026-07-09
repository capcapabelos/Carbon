import { describe, expect, it } from 'vitest';

import { preQualifyForDuck, replaceTableToken } from './pre-qualify';

describe('replaceTableToken', () => {
  it('reescribe un nombre pelado con límite de palabra', () => {
    expect(replaceTableToken('SELECT * FROM ventas', 'ventas', 'lake.datasets.ds_1'))
      .toBe('SELECT * FROM lake.datasets.ds_1');
  });

  it('NO pisa un identificador más largo', () => {
    expect(replaceTableToken('SELECT * FROM ventas_2024', 'ventas', 'lake.datasets.ds_1'))
      .toBe('SELECT * FROM ventas_2024');
  });

  it('reescribe un identificador citado FQN', () => {
    expect(replaceTableToken('SELECT * FROM "main.default.ventas"', 'main.default.ventas', 'lake.datasets.ds_1'))
      .toBe('SELECT * FROM lake.datasets.ds_1');
  });

  it('reescribe todas las ocurrencias (self-join)', () => {
    expect(replaceTableToken('SELECT a.x FROM ventas a JOIN ventas b ON a.id=b.id', 'ventas', 'lake.datasets.ds_1'))
      .toBe('SELECT a.x FROM lake.datasets.ds_1 a JOIN lake.datasets.ds_1 b ON a.id=b.id');
  });

  it('no toca la subcadena dentro de otra palabra', () => {
    expect(replaceTableToken('SELECT ventasx FROM t', 'ventas', 'X')).toBe('SELECT ventasx FROM t');
  });
});

describe('preQualifyForDuck', () => {
  it('reescribe múltiples tablas y acumula el overlay (tokens largos primero)', () => {
    const { sql, overlaySchema } = preQualifyForDuck(
      'SELECT * FROM ventas v JOIN ventas_2024 w ON v.id = w.id',
      [
        { token: 'ventas', fqn: 'lake.datasets.ds_a', schema: [{ name: 'geo', type: 'GeoPoint' }] },
        { token: 'ventas_2024', fqn: 'lake.datasets.ds_b', schema: [{ name: 'meta', type: 'Object' }] },
      ],
    );
    expect(sql).toBe('SELECT * FROM lake.datasets.ds_a v JOIN lake.datasets.ds_b w ON v.id = w.id');
    expect(overlaySchema).toEqual([
      { name: 'meta', type: 'Object' },
      { name: 'geo', type: 'GeoPoint' },
    ]);
  });

  it('dedupe columnas del overlay por nombre', () => {
    const { overlaySchema } = preQualifyForDuck('SELECT 1', [
      { token: 't1', fqn: 'lake.datasets.ds_a', schema: [{ name: 'id', type: 'Long' }] },
      { token: 't2', fqn: 'lake.datasets.ds_b', schema: [{ name: 'id', type: 'Long' }] },
    ]);
    expect(overlaySchema).toEqual([{ name: 'id', type: 'Long' }]);
  });
});
