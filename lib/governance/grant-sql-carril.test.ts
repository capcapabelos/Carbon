// lib/governance/grant-sql-carril.test.ts
//
// G·6·4 · EL CARRIL — que la sentencia de gobernanza llegue a Index y no al motor.
//
// La ruta del editor tiene tres reconocedores en cadena: gobernanza → gramática de
// catálogo → motor. El orden importa y **no es evidente**: comparten prefijo. `SHOW` es
// de las dos familias, y si la gramática de catálogo mirase primero, `SHOW ROLES` caería
// en su reconocedor de objetos y contestaría «no hay tablas» — el mensaje que manda a
// buscar una tabla que nunca existió.
//
// Esto fija la frontera entre los dos reconocedores. Es lo único de G·6·4 que se puede
// probar en frío: la respuesta HTTP necesita una sesión.

import { describe, it, expect } from 'vitest';
import { esGobernanza } from './grant-sql';
import { reconocerCatalogo } from '@/lib/warehouse/catalog-sql/grammar';

const GOBERNANZA = [
  'GRANT SELECT ON TABLE t TO ROLE r',
  'REVOKE SELECT ON TABLE t FROM ROLE r',
  'GRANT USE CATALOG ON CATALOG main TO ROLE r',
  'GRANT USE SCHEMA ON SCHEMA main.default TO ROLE r',
  'CREATE ROLE analistas',
  'DROP ROLE analistas',
  "GRANT ROLE analistas TO 'a@b.com'",
  'SHOW ROLES',
  'SHOW GRANTS ON ROLE analistas',
  'SHOW CURRENT ROLES',
];

/** Lo que la gramática de catálogo SÍ debe seguir reclamando. */
const CATALOGO = [
  'SHOW TABLES',
  'SHOW SCHEMAS',
  'ALTER TABLE a RENAME TO b',
];

describe('la frontera entre los dos reconocedores', () => {
  it('gobernanza reclama las diez sentencias del plano de permisos', () => {
    for (const s of GOBERNANZA) expect(esGobernanza(s), s).toBe(true);
  });

  it('⭐ y NO reclama lo que es del catálogo o del motor', () => {
    for (const s of [...CATALOGO, 'SELECT 1', 'CREATE TABLE t (a INT)', 'INSERT INTO t VALUES (1)']) {
      expect(esGobernanza(s), s).toBe(false);
    }
  });

  it('⭐⭐⭐ el ORDEN en la ruta es un REQUISITO: el catálogo se queda con `SHOW ROLES`', () => {
    // Medido, no supuesto: la gramática de catálogo clasifica `SHOW ROLES` como
    // `'rechazado'` — le huele a catálogo y contesta con SU motivo.
    //
    // ⇒ Si el carril de gobernanza estuviera DESPUÉS en la ruta, `SHOW ROLES` nunca
    // llegaría a Index: devolvería un error de catálogo sobre un objeto que no existe,
    // que es la misma familia de mensaje que hoy da el motor («no hay tablas») y que
    // manda a buscar una tabla que nadie escribió.
    //
    // Este test existe para que reordenar esos dos `if` rompa aquí y no en producción.
    expect(reconocerCatalogo('SHOW ROLES').tipo).toBe('rechazado');
    expect(esGobernanza('SHOW ROLES')).toBe(true);

    // ⚠️ Y no es una forma: son las TRES de `SHOW`. Las de `GRANT`/`CREATE ROLE` pasan de
    // largo, así que el riesgo está acotado exactamente al prefijo compartido — que es
    // justo lo que hacía falta saber para colocar el carril.
    const colisionan = GOBERNANZA.filter((s) => reconocerCatalogo(s).tipo !== 'ninguno');
    expect(colisionan).toEqual([
      'SHOW ROLES',
      'SHOW GRANTS ON ROLE analistas',
      'SHOW CURRENT ROLES',
    ]);
  });

  it('y sigue reclamando lo suyo — si no, este test no probaría nada', () => {
    for (const s of CATALOGO) {
      expect(reconocerCatalogo(s).tipo, s).not.toBe('ninguno');
    }
  });
});
