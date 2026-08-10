// lib/governance/lossless-json.ts
//
// ⭐⭐ JSON QUE NO DESTRUYE ENTEROS DE 64 BITS.
//
// ── EL FALLO QUE ESTO EXISTE PARA IMPEDIR, MEDIDO 2026-08-09 ─────────────────
//
// La cara (`app/api/iceberg/v1/[...path]/route.ts`) hacía `JSON.parse(text)` y
// devolvía `NextResponse.json(...)` en el camino de `loadTable` **con credencial
// vendida**. Los `snapshot-id` de Iceberg son **enteros con signo de 64 bits**
// (~2,6·10¹⁸) y en JavaScript **todo número es un double**: el último entero
// exacto es 2^53−1 = 9.007.199.254.740.991.
//
//   Lakekeeper manda : current-snapshot-id = 2624199754595337768
//   Node JSON.parse  : current-snapshot-id = 2624199754595337700   <- destruido
//
// **No lanza. No avisa. Los últimos dígitos simplemente cambian.**
//
// Y el síntoma aparecía tres capas más abajo, sin nombrar la causa:
//
//   CommitFailedException: CatalogCommitConflicts
//     expected: 2624199754595337700, found: 2624199754595337768
//     Requirement failed: Branch or tag `main`'s snapshot has changed
//
// El motor leía la tabla por la puerta, recibía el id mutilado, y al commitear
// afirmaba «el snapshot actual debe ser …700» — cuando el catálogo tenía …768.
// **Conflicto de concurrencia optimista PERMANENTE**: no había concurrencia
// ninguna, había una resta de precisión.
//
// ⚠️ Y sólo se manifestaba **con delegación**: el camino por defecto de la cara
// devuelve `new NextResponse(text)` —texto crudo, intacto— así que las lecturas
// pasaban y sólo la escritura moría. Un fallo que aparece en una rama y no en la
// otra es el que más tarda en encontrarse.
//
// ── POR QUÉ ASÍ Y NO CON UNA DEPENDENCIA ────────────────────────────────────
//
// Node 22 trae acceso al **texto fuente** en el reviver de `JSON.parse` y
// `JSON.rawJSON`, así que el round-trip sin pérdida se hace con la biblioteca
// estándar: se detecta el literal entero que no sobrevive al double y se
// conserva **verbatim**, para que `JSON.stringify` lo vuelva a emitir tal cual.
//
// ⚠️ Un valor devuelto por `JSON.rawJSON` **no es un número**: es un objeto
// marcado que sólo `JSON.stringify` entiende. No se puede hacer aritmética con
// él. Aquí da igual —la cara sólo reenvía y añade un `config`— pero quien lea
// estos objetos para operar con ellos debe usar `BigInt(String(...))`.

/** ¿Es el literal de un entero que un double NO puede representar exacto? */
function esEnteroQueNoCabe(valorParseado: unknown, fuente: string | undefined): fuente is string {
  if (typeof valorParseado !== 'number' || typeof fuente !== 'string') return false;
  if (!/^-?\d+$/.test(fuente)) return false; // decimales y notación científica: fuera
  return !Number.isSafeInteger(valorParseado);
}

/**
 * `JSON.parse` que **conserva exactos** los enteros de más de 53 bits.
 *
 * Los devuelve como valores `rawJSON`: opacos para el código, pero
 * `JSON.stringify` los re-emite con sus dígitos originales. Es lo que permite
 * que la cara pueda **añadir** campos a la respuesta del catálogo sin mutilar
 * los que no toca.
 */
export function parseLossless(texto: string): any {
  return JSON.parse(texto, function (_clave, valor, contexto?: { source?: string }) {
    return esEnteroQueNoCabe(valor, contexto?.source) ? (JSON as any).rawJSON(contexto!.source) : valor;
  });
}

/**
 * ¿Este entorno sabe hacer el round-trip sin pérdida?
 *
 * No es paranoia: `JSON.rawJSON` llegó en V8 12.4 y **si falta, `parseLossless`
 * degradaría en silencio** al comportamiento exacto que este módulo existe para
 * impedir. Un fallo silencioso en el camino de escritura es justo lo que costó
 * encontrar esto, así que la cara lo comprueba y **lo dice**.
 */
export function soportaLossless(): boolean {
  if (typeof (JSON as any).rawJSON !== 'function') return false;
  // Comprobación de extremo a extremo, no de existencia de la función: lo que
  // importa es que el número SOBREVIVA, no que la API esté declarada.
  const canario = '{"n":2624199754595337768}';
  try {
    return JSON.stringify(parseLossless(canario)) === canario;
  } catch {
    return false;
  }
}
