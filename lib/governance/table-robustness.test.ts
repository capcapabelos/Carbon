// ═══════════════════════════════════════════════════════════════════
// S·5·② · La robustez que la tabla declara al nacer.
//
// Lo que se vigila aquí es sobre todo que **NO PISE**: la cara pone un defecto sensato,
// no una imposición. Quien escribe `write.merge.isolation-level` en su DDL sabe lo que
// hace, y cambiárselo a su espalda le movería la semántica sin decírselo.
// ═══════════════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import { ROBUSTEZ_DE_TABLA, conRobustez, robustezPendiente } from './table-robustness';

describe('las propiedades que la tabla declara al nacer', () => {
  it('una tabla sin propiedades nace con las siete', () => {
    const p = conRobustez(undefined);
    expect(Object.keys(p).sort()).toEqual(Object.keys(ROBUSTEZ_DE_TABLA).sort());
    expect(p['commit.retry.num-retries']).toBe('20');
  });

  it('⭐ NO pisa lo que ya venía declarado en el DDL', () => {
    const p = conRobustez({ 'commit.retry.num-retries': '3', 'write.merge.isolation-level': 'snapshot' });
    expect(p['commit.retry.num-retries']).toBe('3');
    expect(p['write.merge.isolation-level']).toBe('snapshot');
    // …y las que no vinieron sí se rellenan.
    expect(p['commit.retry.total-timeout-ms']).toBe('120000');
  });

  it('conserva las propiedades ajenas — no es un filtro', () => {
    const p = conRobustez({ 'write.format.default': 'parquet', 'carbon.algo': 'x' });
    expect(p['write.format.default']).toBe('parquet');
    expect(p['carbon.algo']).toBe('x');
  });

  it('no muta el objeto que recibe', () => {
    const original = { 'write.format.default': 'parquet' };
    conRobustez(original);
    expect(Object.keys(original)).toEqual(['write.format.default']);
  });

  it('⚠️ el aislamiento se declara al valor que YA regía — no cambia el comportamiento', () => {
    // Si algún día se relaja a `snapshot`, que sea una decisión con su medición detrás y
    // no un descuido: este test lo obliga a pasar por aquí.
    expect(ROBUSTEZ_DE_TABLA['write.merge.isolation-level']).toBe('serializable');
    expect(ROBUSTEZ_DE_TABLA['write.update.isolation-level']).toBe('serializable');
    expect(ROBUSTEZ_DE_TABLA['write.delete.isolation-level']).toBe('serializable');
  });
});

describe('lo que le falta a una tabla existente', () => {
  it('una tabla sin nada las necesita todas', () => {
    expect(Object.keys(robustezPendiente({})).length).toBe(Object.keys(ROBUSTEZ_DE_TABLA).length);
  });

  it('una tabla al día no necesita nada', () => {
    expect(robustezPendiente({ ...ROBUSTEZ_DE_TABLA })).toEqual({});
  });

  it('⭐ una propiedad con OTRO valor cuenta como pendiente, no como puesta', () => {
    // Es la diferencia entre «está declarada» y «declara lo que queremos». Un barrido que
    // sólo mirase la existencia daría por buena una tabla con 3 reintentos.
    const pendiente = robustezPendiente({ ...ROBUSTEZ_DE_TABLA, 'commit.retry.num-retries': '3' });
    expect(pendiente).toEqual({ 'commit.retry.num-retries': '20' });
  });
});
