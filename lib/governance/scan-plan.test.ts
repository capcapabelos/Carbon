// ═══════════════════════════════════════════════════════════════════
// S·2·b · Completar el plan en la cara.
//
// Lo que se vigila aquí es **el todo-o-nada**: un plan a medias no da error, da MENOS
// FILAS. Es un fallo de corrección silencioso, así que cada caso dudoso tiene su test
// comprobando que la respuesta se devuelve INTACTA en vez de a medio convertir.
// ═══════════════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import { completarPlan } from './scan-plan';

/** La forma real que devuelve Gravitino 1.2.0 (medida el 2026-08-14). */
const tarea = (fichero: string) => JSON.stringify({
  'task-type': 'file-scan-task',
  schema: { type: 'struct', 'schema-id': 2, fields: [] },
  spec: { 'spec-id': 0, fields: [] },
  'data-file': { 'file-path': `s3://lakehouse/${fichero}`, 'file-format': 'PARQUET', 'record-count': 3 },
  start: 0,
  length: 1234,
  'delete-files': [],
  'residual-filter': { type: 'boolean', value: true },
});

describe('⭐ el caso que desbloquea S·2', () => {
  it('materializa los `plan-tasks` en `file-scan-tasks`', () => {
    const r = completarPlan({ status: 'completed', 'plan-tasks': [tarea('a.parquet'), tarea('b.parquet')] });
    expect(r.convertido).toBe(true);
    expect(r.tareas).toBe(2);
    expect(r.cuerpo['file-scan-tasks']).toHaveLength(2);
    // ⭐ y el token desaparece: si se quedara, el cliente podría ir a `/tasks` igualmente.
    expect(r.cuerpo['plan-tasks']).toBeUndefined();
  });

  it('conserva el contenido de la tarea tal cual — no se reescribe nada', () => {
    const r = completarPlan({ status: 'completed', 'plan-tasks': [tarea('a.parquet')] });
    const t = (r.cuerpo['file-scan-tasks'] as any[])[0];
    expect(t['task-type']).toBe('file-scan-task');
    expect(t['data-file']['file-path']).toBe('s3://lakehouse/a.parquet');
    expect(t['residual-filter']).toEqual({ type: 'boolean', value: true });
  });

  it('un plan completado y VACÍO se convierte igual — no hay nada que canjear', () => {
    const r = completarPlan({ status: 'completed', 'plan-tasks': [] });
    expect(r.convertido).toBe(true);
    expect(r.cuerpo['file-scan-tasks']).toEqual([]);
    expect(r.cuerpo['plan-tasks']).toBeUndefined();
  });

  it('el resto de la respuesta viaja intacto', () => {
    const r = completarPlan({ status: 'completed', 'plan-tasks': [tarea('a.parquet')], 'plan-id': 'x1' });
    expect(r.cuerpo.status).toBe('completed');
    expect(r.cuerpo['plan-id']).toBe('x1');
  });
});

describe('⛔⛔ TODO O NADA — un plan a medias daría menos filas SIN error', () => {
  it('un token opaco (no JSON) deja la respuesta INTACTA', () => {
    const r = completarPlan({ status: 'completed', 'plan-tasks': ['tok_opaco_abc'] });
    expect(r.convertido).toBe(false);
    expect(r.cuerpo['plan-tasks']).toEqual(['tok_opaco_abc']);
    expect(r.cuerpo['file-scan-tasks']).toBeUndefined();
    expect(r.motivo).toMatch(/opaco/);
  });

  it('⭐ si UNO de varios falla, no se convierte NINGUNO', () => {
    const r = completarPlan({ status: 'completed', 'plan-tasks': [tarea('a.parquet'), 'tok_opaco'] });
    expect(r.convertido).toBe(false);
    expect(r.tareas).toBe(0);
    expect(r.cuerpo['file-scan-tasks']).toBeUndefined();
  });

  it('un JSON que no es un `file-scan-task` tampoco pasa', () => {
    const r = completarPlan({ status: 'completed', 'plan-tasks': [JSON.stringify({ 'task-type': 'otra-cosa' })] });
    expect(r.convertido).toBe(false);
    expect(r.motivo).toMatch(/file-scan-task/);
  });

  it('⚠️ y un `file-scan-task` SIN `data-file` no se acepta — no hay nada que leer', () => {
    const r = completarPlan({ status: 'completed', 'plan-tasks': [JSON.stringify({ 'task-type': 'file-scan-task' })] });
    expect(r.convertido).toBe(false);
  });
});

describe('lo que no hay que tocar', () => {
  it('un plan asíncrono (`submitted`) se deja pasar', () => {
    const r = completarPlan({ status: 'submitted', 'plan-id': 'p1' });
    expect(r.convertido).toBe(false);
    expect(r.motivo).toMatch(/submitted/);
    expect(r.cuerpo['plan-id']).toBe('p1');
  });

  it('`failed` y `cancelled` tampoco', () => {
    expect(completarPlan({ status: 'failed' }).convertido).toBe(false);
    expect(completarPlan({ status: 'cancelled' }).convertido).toBe(false);
  });

  it('si el catálogo YA devolvió `file-scan-tasks`, no se toca', () => {
    const r = completarPlan({ status: 'completed', 'file-scan-tasks': [{ 'task-type': 'file-scan-task', 'data-file': {} }] });
    expect(r.convertido).toBe(false);
    expect(r.tareas).toBe(1);
    expect(r.motivo).toMatch(/ya devolvió/);
  });

  it('una respuesta que no es un objeto no revienta', () => {
    expect(completarPlan(null).convertido).toBe(false);
    expect(completarPlan('texto').convertido).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ S·3 · EL RESIDUAL — lo que decide si la política vale o decora.
//
// Medido con Spark 4.1 / Iceberg 1.11: el motor aplica el residual de los filtros que ÉL
// pidió, y **ignora el que le llega en el plan sin haberlo pedido**. `cliente_id > 1000`
// (podable) dio 0 filas; `cliente_id = 1` (residual) dio las 3, incluidas las prohibidas.
// ⇒ con política, un plan con residuo NO se puede servir.
// ═══════════════════════════════════════════════════════════════════

import { tieneResidualPendiente } from './scan-plan';

describe('S·3 · ¿queda filtro por aplicar?', () => {
  const conResidual = (r: unknown) => [{ 'task-type': 'file-scan-task', 'data-file': {}, 'residual-filter': r }];

  it('un residual REAL es residuo pendiente — y ahí es donde se cuela lo prohibido', () => {
    expect(tieneResidualPendiente(conResidual({ type: 'eq', term: 'cliente_id', value: 1 }))).toBe(true);
  });

  it('`true` no es residuo: el filtro quedó resuelto', () => {
    expect(tieneResidualPendiente(conResidual(true))).toBe(false);
    expect(tieneResidualPendiente(conResidual({ type: 'true' }))).toBe(false);
  });

  // ⭐ P·2 · La constante cierta llega en DOS formas, y las dos son reales: `true` pelado
  // (medido en P·0 con `identity(cliente_id)`) y la forma tipada del `file-scan-task` que
  // usa el andamio de arriba, medida en `f0c`. Reconocer sólo una denegaba a una tabla que
  // SÍ está gobernada — con un 403 que le dice que particione a quien ya particionó.
  it('⭐ `{type:"boolean", value:true}` tampoco es residuo — es la misma constante', () => {
    expect(tieneResidualPendiente(conResidual({ type: 'boolean', value: true }))).toBe(false);
  });

  it('⚠️ pero la constante FALSA no pasa por esa puerta: si aparece, que se vea', () => {
    expect(tieneResidualPendiente(conResidual({ type: 'boolean', value: false }))).toBe(true);
  });

  it('ausente tampoco: no hay nada que aplicar', () => {
    expect(tieneResidualPendiente([{ 'task-type': 'file-scan-task', 'data-file': {} }])).toBe(false);
    expect(tieneResidualPendiente(conResidual(null))).toBe(false);
  });

  it('un plan VACÍO no tiene residuo — la poda se llevó todo', () => {
    expect(tieneResidualPendiente([])).toBe(false);
  });

  it('⭐ basta UNA tarea con residuo para que el plan no se pueda servir', () => {
    expect(tieneResidualPendiente([
      { 'task-type': 'file-scan-task', 'data-file': {}, 'residual-filter': true },
      { 'task-type': 'file-scan-task', 'data-file': {}, 'residual-filter': { type: 'eq', term: 'x', value: 1 } },
    ])).toBe(true);
  });
});
