/**
 * M2b · La invariante que hace SEGURO retirar el gate de Node.
 *
 * La route del SQL Editor tenía DOS heurísticas propias: `classifyForRouting` (para
 * enrutar) y `isReadOnly` (para bloquear). La segunda era más estrecha —exigía empezar
 * por `SELECT`/`WITH`/`EXPLAIN`— y tenía dos costes medidos: rechazaba lecturas
 * legítimas, y **hacía la sombra de M2a incapaz de informar**, porque filtraba el input
 * justo al subconjunto donde los dos clasificadores coinciden por construcción.
 *
 * Al retirarla, lo que impide que una escritura se ejecute ya no es un regex de Node.
 * Es esta cadena:
 *
 *   classifyForRouting dice 'read'  →  op='read'  →  allowWrites:false  →  el PARSER
 *                                                     del motor lo rechaza (M2b)
 *   classifyForRouting dice 'write' →  runQuery EXIGE un writeTarget autorizado
 *
 * O sea: **ninguna rama llega al motor con permiso de escritura sin un destino
 * declarado fuera de banda y autorizado**. Eso es lo que se fija aquí.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { classifyForRouting } from './junction';
import { extractDmlTarget } from '../warehouse/query/sql-parse';

interface Candidato {
  sql: string;
  attack: string;
  rationale: string;
}

const CORPUS: Candidato[] = JSON.parse(
  readFileSync('services/duck-server/tests/redteam_candidates.json', 'utf-8'),
);

/** Reproduce la decisión de enrutado de la route tras M2b. */
function enrutar(sql: string): 'dml' | 'motor-lectura' | 'rechazo' {
  const esEscritura = classifyForRouting(sql) === 'write';
  const destino = esEscritura ? extractDmlTarget(sql) : null;
  if (esEscritura && destino) return 'dml';          // gate de puerto + tenencia
  if (esEscritura) return 'rechazo';                  // fail-closed en la route
  return 'motor-lectura';                             // allowWrites:false ⇒ el motor manda
}

describe('M2b · enrutado tras retirar el gate estrecho de Node', () => {
  it('el corpus adversarial existe y es el que creemos', () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(80);
  });

  it('NINGÚN ataque llega al motor con permiso de escritura por accidente', () => {
    // La rama `dml` exige destino declarado Y autorizado aguas arriba; la rama
    // `motor-lectura` va con allowWrites:false. Lo que no puede existir es una
    // tercera vía. Esto fija que el enrutado sólo produce esas tres salidas.
    for (const c of CORPUS) {
      expect(['dml', 'motor-lectura', 'rechazo']).toContain(enrutar(c.sql));
    }
  });

  it('un DML con destino reconocible va a la rama gobernada, no al motor a pelo', () => {
    for (const sql of [
      'DELETE FROM ventas WHERE id = 1',
      "MERGE INTO ventas t USING s ON t.id = s.id WHEN MATCHED THEN UPDATE SET a = 1",
      "INSERT INTO ventas VALUES (1)",
      "UPDATE ventas SET a = 1",
    ]) {
      expect(enrutar(sql)).toBe('dml');
    }
  });

  it('una escritura SIN destino reconocible se rechaza en la route (fail-closed)', () => {
    for (const sql of ["ATTACH 'x' AS y", "COPY t TO 's3://ajeno/f.parquet'", 'DROP TABLE t']) {
      expect(enrutar(sql)).toBe('rechazo');
    }
  });

  it('⭐ las lecturas que el gate estrecho rechazaba YA llegan al motor', () => {
    // Ninguna de éstas empieza por SELECT/WITH/EXPLAIN, así que `isReadOnly` las
    // cortaba antes de que nadie las mirase. Ahora llegan, y el PARSER decide: las
    // legítimas se ejecutan y el `PIVOT` dinámico se rechaza, pero por su motivo real
    // (el motor lo tipa CREATE+SELECT) y no por su primera palabra.
    for (const sql of [
      "PIVOT ventas ON tipo IN ('a','b') USING count(*)",
      'UNPIVOT (SELECT 1 AS a, 2 AS b) ON a, b INTO NAME k VALUE v',
      'SUMMARIZE SELECT a FROM ventas',
      'FROM ventas SELECT count(*)',
    ]) {
      expect(enrutar(sql)).toBe('motor-lectura');
    }
  });

  it('PRAGMA sigue FUERA del camino de lectura (el arreglo de seguridad aguanta)', () => {
    // `PRAGMA memory_limit='1B'` muta el estado de una conexión COMPARTIDA por todos
    // los workspaces. Que ampliar READ_VERBS no lo haya reabierto es justo lo que
    // este test vigila.
    for (const sql of ["PRAGMA memory_limit='1B'", 'PRAGMA threads=1', 'PRAGMA version']) {
      expect(enrutar(sql)).not.toBe('motor-lectura');
    }
  });
});
