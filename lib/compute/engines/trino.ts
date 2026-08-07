// lib/compute/engines/trino.ts
//
// Adaptador del motor Trino — el motor DISTRIBUIDO del Warehouse, y hoy el ÚNICO
// que entra por nuestra propia cara.
//
// ── POR QUÉ ENTRA, Y NO ES POR ESCALA ──────────────────────────────────────────
//
// El gate que nos pusimos para abrir esta puerta era «una consulta MEDIDA que
// DuckDB no aguante» (trino-openmetadata-warehouse.md §2). Ese gate **no se
// cumple, y probablemente no se cumpla en meses**: el warehouse entero mide
// 75,5 MB en 1.680 objetos, con la tabla mayor en 13,9 MB (medido 2026-08-05).
// A esa escala DuckDB gana a cualquier motor distribuido, y fingir lo contrario
// sería justo el «capability-check por fe» que el contrato prohíbe.
//
// Lo que sí apareció, midiendo P2, son DOS límites estructurales que no se
// arreglan esperando a tener más datos:
//
//   ① **Tenencia.** `ATTACH` es de la INSTANCIA de DuckDB, no de la conexión
//      (medido en la sonda del pool de cursores). El alias `lake` no puede
//      significar dos warehouses a la vez, así que un solo duck-server NO puede
//      servir a N inquilinos con warehouse propio — que es exactamente a donde
//      va el sustrato (un catálogo = un warehouse). Trino monta N catálogos en
//      un proceso; es su modelo, no un apaño.
//
//   ② **Gobernanza.** duck-server se ata a Lakekeeper y **se salta la cara**
//      (`app/api/iceberg/v1`). Trino ya apunta a `/api/iceberg`, así que hereda
//      grants, `access_events` y políticas sin configurar nada — y se nota:
//      con los grants actuales ve 91 tablas y no 112, porque `main.test` se dejó
//      sin conceder como control negativo. **Trino es hoy el motor MÁS gobernado
//      que tenemos, no el más rápido.**
//
// Ése es el argumento de sustrato. El de rendimiento vendrá o no vendrá.
//
// ── POR QUÉ NACE INERTE ────────────────────────────────────────────────────────
//
// Trino **no publica ningún puerto**: hoy sólo le habla la ingesta de
// OpenMetadata por la red interna de Docker, y abrirlo son cuatro piezas que van
// las cuatro o ninguna (docs/runbooks/trino-acceso-externo.md). Mientras no
// exista `TRINO_URL`, este adaptador declara `available: false` — mismo criterio
// que Karma: `available` es un eje SEPARADO de `sql`/`read`, y un motor no
// desplegado no puede mentir sobre sí mismo.
//
// `runQuery` queda deliberadamente sin implementar: `isSqlEngine()` lo excluye
// mientras `sql` sea false, así que Junction nunca lo selecciona. Cuando el
// runbook se ejecute, este fichero gana el cliente HTTP y el flag — y ningún
// call-site cambia.
//
// ── 🏁 F7 · EL TERCER BRAZO YA EXISTE (2026-08-07) ────────────────────────────
//
// El gate que faltaba —*«25 sondas y DOS brazos; con tres motores divergen en
// silencio»*— está cerrado: `scripts/duckdb/f3-equivalence-harness.ts` corre el
// corpus contra Trino y emite su whitelist y la DIVERGENCIA contra DuckDB.
//
// **Y encontró divergencia a la primera: DuckDB 25/25, Trino 17/25.**
//
//   sólo DuckDB: qualify · distinct-on · regex · json-access · array-functions
//                struct-access · timestamp-arithmetic · limit-offset
//   sólo Trino:  (ninguna)
//
// ⚠️ **Siete de esas ocho fallan con error de sintaxis o función — ruidosas y
// baratas. La octava no, y es la que justifica el gate entero:**
//
//   timestamp-arithmetic →  Trino: "1 00:00:00.000"   ·   esperado: 1
//
// **Sintaxis correcta, resultado DISTINTO.** Trino devuelve un `interval day to
// second` donde DuckDB devuelve un entero de días. No lanza, no avisa, y una
// query que hoy da `1` pasaría a dar `"1 00:00:00.000"` con sólo cambiar el motor
// que Junction elija — que es una decisión que el usuario ni ve. Ése es
// exactamente el fallo que el tercer brazo existe para cazar, y por eso `features`
// se puebla MIDIENDO: declarada a mano, esta lista habría dicho «Trino soporta
// aritmética de timestamps», porque es verdad y da igual.
//
// ⚠️ **`limit-offset` merece una nota** porque parece un fallo de Trino y no lo es:
// Trino sí tiene `OFFSET`, pero exige `OFFSET n LIMIT m` (o `FETCH FIRST`), no el
// `LIMIT … OFFSET …` de DuckDB/PG que usa la sonda. Es divergencia de DIALECTO,
// no de capacidad — y cuenta igual, porque el SQL que escribe la superficie es el
// que es.
//
// ── ⚠️ QUÉ SIGNIFICA `TRINO_URL` HOY, Y QUÉ NO ────────────────────────────────
//
// Que este adaptador deje de ser inerte **NO significa que Trino esté servido en
// producción**: el `TrinoCluster` es `listenerClass: cluster-internal` y no publica
// ningún puerto, así que **Vercel no lo alcanza**. Ponerle `TRINO_URL` en
// producción hoy dejaría el adaptador anunciando `available: true` sobre un motor
// inalcanzable — o sea, mintiendo, que es justo lo que el eje `available` existe
// para impedir.
//
// Hoy `TRINO_URL` se enciende donde la URL resuelve de verdad: un túnel local
// (`kubectl port-forward -n trino svc/carbon-coordinator 18443:8443`) o CI dentro
// de la red del cluster. **El endpoint público es F6/F3·b** — necesita el
// balanceador, la IP ya reservada (`34.78.181.113`), `trino.paladio.io` y un
// certificado de verdad.

import type { EngineAdapter, EngineCapabilities } from '../engine-adapter';

/** La URL del coordinador. Ausente = el runbook de acceso externo no se ha
 *  ejecutado, que es el estado de hoy. */
export function trinoUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.TRINO_URL ?? '').replace(/\/$/, '');
}

export const trinoEngine: EngineAdapter = {
  engine: 'trino',

  capabilities(): EngineCapabilities {
    const cableado = Boolean(trinoUrl());
    return {
      substrate: 'iceberg',
      // Trino SÍ es un motor SQL de lectura sobre Iceberg —y de escritura, aunque
      // aquí entra en sólo lectura: el escritor del Warehouse es uno y sólo uno
      // (`warehouse-writer`), y su ACL `access-control.name=read-only` es una de
      // las tres capas que protegen esa invariante.
      sql: cableado,
      read: cableado,
      write: false,
      dialect: cableado ? 'trino' : 'none',
      available: cableado,
      unavailableReason: cableado
        ? undefined
        : 'TRINO_URL no configurada — Trino no publica puerto todavía ' +
          '(docs/runbooks/trino-acceso-externo.md)',
      // ⭐ MEDIDAS, no declaradas — 17 de 25, derivadas ejecutando el corpus de
      // `SQL_FEATURE_PROBES` contra este Trino el 2026-08-07:
      //
      //   NODE_TLS_REJECT_UNAUTHORIZED=0 TRINO_URL=https://localhost:18443 \
      //     dotenv -e .env.local -- tsx scripts/duckdb/f3-equivalence-harness.ts
      //
      // Las 8 que faltan respecto a DuckDB están en la cabecera de este fichero.
      // Si se re-mide y cambian, se pegan aquí — no se editan a ojo.
      //
      // ⚠️ Y van SIEMPRE con `cableado`: una lista de features sobre un motor que
      // no responde es peor que una lista vacía, porque invita a enrutarle una
      // query que nadie va a ejecutar.
      features: cableado
        ? [
            'cte',
            'cte-recursive',
            'union-all',
            'except-intersect',
            'window-function',
            'window-frame',
            'grouping-sets',
            'aggregate-filter',
            'lateral-join',
            'full-outer-join',
            'case-expression',
            'subquery-scalar',
            'exists-predicate',
            'string-functions',
            'timezone-cast',
            'decimal-precision',
            'order-by-expression',
          ]
        : [],
    };
  },
};
