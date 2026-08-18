// ═══════════════════════════════════════════════════════════════════
// lib/governance/sql-lexico.ts
//
// ⭐⭐⭐ EL LÉXICO DE LA PUERTA — todo lo que Carbon SQL entiende y el motor no.
//
// ── POR QUÉ EXISTE ESTE FICHERO ─────────────────────────────────────
// El 08-15 se contaron SEIS sitios que conocían los verbos; el 08-16 apareció el
// SÉPTIMO —el resaltado del editor— y se cerró haciendo que **derivara** de la gramática
// en vez de tener lista propia.
//
// Pero aquella derivación apuntaba a UNA gramática (`grant-sql`). Al llegar la segunda
// (`connection-sql`), la salida fácil era que el editor importara de dos sitios… y de
// tres con la siguiente. Eso es reintroducir el problema con más pasos.
//
// ⇒ Este módulo es **el único sitio que el editor conoce**. Añadir una gramática es
// añadir una línea AQUÍ, y el resaltado y el autocompletado la heredan sin tocarse.
//
// ⚠️ No es un cajón: sólo entran gramáticas que **la puerta intercepta antes del motor**.
// Lo que sí llega al motor (SELECT, INSERT, MERGE…) lo colorea el dialecto de serie, y
// mezclarlos aquí haría creer que la puerta contesta cosas que no contesta.
// ═══════════════════════════════════════════════════════════════════

import {
  FORMAS_DE_GOBERNANZA,
  LEXICO_DE_GOBERNANZA,
  SENTENCIAS_DE_GOBERNANZA,
  esGobernanza,
} from './grant-sql';
import {
  FORMAS_DE_CONEXION,
  LEXICO_DE_CONEXION,
  SENTENCIAS_DE_CONEXION,
  esGramaticaDeConexion,
} from './connection-sql';
import {
  FORMAS_DE_BASE_FORANEA,
  LEXICO_DE_BASE_FORANEA,
  SENTENCIAS_DE_BASE_FORANEA,
  esGramaticaDeBaseForanea,
} from './foreign-database-sql';

/**
 * Las gramáticas que la puerta contesta sin pasar por el motor.
 *
 * ⭐ Cada entrada trae su reconocedor junto a su léxico **a propósito**: si un día una
 * gramática aporta palabras al resaltado pero nadie la intercepta, el editor coloreará
 * verbos que la puerta no entiende — que es exactamente la clase de mentira que este
 * fichero existe para impedir.
 */
export const GRAMATICAS_DE_LA_PUERTA = [
  {
    nombre: 'gobernanza',
    sentencias: SENTENCIAS_DE_GOBERNANZA as readonly string[],
    formas: FORMAS_DE_GOBERNANZA,
    lexico: LEXICO_DE_GOBERNANZA,
    reconoce: esGobernanza,
  },
  {
    nombre: 'conexiones',
    sentencias: SENTENCIAS_DE_CONEXION as readonly string[],
    formas: FORMAS_DE_CONEXION,
    lexico: LEXICO_DE_CONEXION,
    reconoce: esGramaticaDeConexion,
  },
  {
    nombre: 'bases-foraneas',
    sentencias: SENTENCIAS_DE_BASE_FORANEA as readonly string[],
    formas: FORMAS_DE_BASE_FORANEA,
    lexico: LEXICO_DE_BASE_FORANEA,
    reconoce: esGramaticaDeBaseForanea,
  },
] as const;

/** Las formas completas para el AUTOCOMPLETADO, de todas las gramáticas. */
export const FORMAS_DE_LA_PUERTA: string[] = [
  ...new Set(GRAMATICAS_DE_LA_PUERTA.flatMap((g) => g.formas)),
];

/** Las palabras sueltas para el RESALTADO, de todas las gramáticas. */
export const LEXICO_DE_LA_PUERTA: string[] = [
  ...new Set(GRAMATICAS_DE_LA_PUERTA.flatMap((g) => g.lexico)),
].sort();

/**
 * ¿La contesta la PUERTA en vez del motor?
 *
 * ⚠️ Esto NO sustituye a los reconocedores concretos en la ruta: allí hay que saber
 * **cuál** de las gramáticas es para llamar a su parser. Sirve para decidir de un vistazo
 * —y para que un test pueda comprobar que toda sentencia del léxico tiene quien la
 * conteste—.
 */
export function laContestaLaPuerta(sql: string): boolean {
  return GRAMATICAS_DE_LA_PUERTA.some((g) => g.reconoce(sql));
}
