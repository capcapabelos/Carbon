// lib/compute/engines/spark.ts
//
// ⭐⭐ EL ADAPTADOR DE SPARK — el SQL Editor por el puente.
//
// Approach: docs/architecture/b-spark-bridge-approach.md · fase B6
//
// ── QUÉ ES, Y QUÉ NO ES ───────────────────────────────────────────────────────
//
// Es el enchufe de `runQuery` al **puente HTTP → Spark Connect**
// (`services/spark-bridge/`), que es quien sostiene la sesión y habla gRPC. Aquí
// no hay nada de Spark: hay HTTP contra un servicio que ya está gobernado.
//
// **No existe cliente Node de Spark Connect** (oficiales: PySpark y Scala), y se
// descartó a propósito generar uno de los `.proto`: el binding del protocolo sería
// **nuestro para siempre**, y Spark Connect no lo versiona para terceros. Con el
// puente, ese binding lo mantiene `pyspark`. Ver §2 del approach.
//
// ── ⭐ POR QUÉ NACE `available: false` ───────────────────────────────────────
//
// El puente es `ClusterIP`: **Vercel no lo alcanza todavía**. Mientras no exista
// `SPARK_BRIDGE_URL`, este adaptador declara indisponibilidad, igual que hicieron
// Karma y Trino.
//
// Y Trino dejó la lección del fallo contrario: llegó a anunciar `available: true`
// sobre un coordinador inalcanzable. **`available` es un eje SEPARADO de `sql` y
// `read`, y un motor no desplegado no puede mentir sobre sí mismo.**
//
// ── 🏁 B5 · LAS `features` ESTÁN MEDIDAS (2026-08-09) ────────────────────────
//
// `scripts/bridge/b5-dialecto.ts` corrió las 25 sondas contra ESTE Spark:
// **16 soportadas · 7 ruidosas · 2 SILENCIOSAS**.
//
// Las 7 ruidosas fallan con error de sintaxis o función —`QUALIFY`, `DISTINCT ON`,
// `json_extract_string`, literales `[...]`/`{...}`, `VARCHAR` sin tamaño…—: son
// baratas, se ven al instante.
//
// ⛔⛔ **Las 2 SILENCIOSAS son las que justifican el arnés entero**, porque corren
// sin error y devuelven **otra cosa**:
//
//   1. `DATE '2026-01-02' - DATE '2026-01-01'`
//        DuckDB -> 1        (entero de días)
//        Spark  -> "P1D"    (intervalo ISO-8601)
//      La traducción existe: `datediff(a, b)` devuelve 1.
//
//   2. ⭐ **El ORDEN DE LOS NULL** — y la sonda que lo cazó se llama
//      `grouping-sets`, que **no es el problema**:
//        `ORDER BY x`  DuckDB -> [1, 2, null]   (NULLS LAST)
//                      Spark  -> [null, 1, 2]   (NULLS FIRST)
//      Verificado aparte: `GROUPING SETS` funciona perfectamente sin `ORDER BY`.
//      ⇒ **Afecta a CUALQUIER query ordenada con columna nullable**, no a los
//      grouping sets. Fiarse de la etiqueta habría «arreglado» lo que no estaba
//      roto y dejado intacto un fallo transversal.
//
// ⇒ Ninguna de las dos está en la lista de abajo, y **B5 quedó en ROJO**: no se
// enciende Spark en el editor hasta decidir qué hacer con cada una (traducir,
// reescribir o rechazar).
//
// ⚠️ Sigue pendiente medir el efecto de que **Spark 4 traiga ANSI activado por
// defecto**: casts inválidos, desbordamiento y división por cero **lanzan** donde
// DuckDB devuelve `null`. El corpus no lo cubre — es un hueco conocido.

import { createHmac } from 'node:crypto';
import type { ItemSchemaColumn, QueryRequest, QueryResult, Row } from '../contract';
import { blockingForSpark, explainDivergence } from '../dialect-divergence';
import {
  EngineCapabilityError,
  EngineUnavailableError,
  type EngineCapabilities,
  type SqlEngineAdapter,
} from '../engine-adapter';

/** La URL del puente. Ausente = no desplegado donde esto corre. */
export function bridgeUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.SPARK_BRIDGE_URL ?? '').replace(/\/$/, '');
}

function bridgeSecret(env: NodeJS.ProcessEnv = process.env): string {
  return env.SPARK_BRIDGE_JWT_SECRET ?? '';
}

const AUDIENCIA = 'carbon-bridge';
/** Vida del token. Segundos, no horas: el secreto es SIMÉTRICO y quien lo tenga
 *  puede acuñar para cualquier inquilino. Cuanto menos viva, menos vale robarlo. */
const TTL_S = 120;

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

/**
 * El token que el puente espera (B2).
 *
 * ⭐ **El prefijo del inquilino NO viaja aquí: el puente lo DERIVA** del
 * `workspaceId`. Mandarlo sería un segundo sitio donde equivocarse — o mentir.
 *
 * ⭐⭐ **Y el `ns` SÍ viaja, que parece contradecir lo anterior y no lo hace.** La
 * diferencia es si hay una segunda fuente con la que divergir:
 *
 *   · el **prefijo** se DERIVA del `workspaceId` (`w_<uuid>`) — las dos partes pueden
 *     calcularlo, así que transportarlo crea un segundo sitio donde equivocarse;
 *   · el **namespace** vive en Index, y **el puente no tiene base de datos** (a
 *     propósito). No hay segunda fuente: o viaja, o el puente tendría que aprender a
 *     hablar con Index — que es exactamente la dependencia que su diseño evita.
 *
 * ⚠️ Y no añade superficie de ataque: quien tenga el secreto ya puede acuñar tokens
 * para cualquier inquilino, y **la cara sigue comprobando que la tabla no contradiga
 * el prefijo declarado**. El `ns` sólo decide qué significa un nombre pelado; no
 * autoriza nada.
 */
export function firmarToken(
  workspaceId: string,
  subject: string,
  secreto: string,
  ahoraS?: number,
  ns?: string,
): string {
  const ahora = ahoraS ?? Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({ sub: subject, workspaceId, aud: AUDIENCIA, iat: ahora, exp: ahora + TTL_S, ...(ns ? { ns } : {}) });
  const firma = createHmac('sha256', secreto).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${firma}`;
}

const CAPABILITIES = (): EngineCapabilities => {
  // ⚠️ Los DOS: sin secreto el puente responde 401 a todo, así que anunciar
  // disponibilidad con la URL puesta y el secreto ausente sería mentir de la forma
  // más cara — se elegiría este motor y fallaría en la primera query.
  const cableado = Boolean(bridgeUrl()) && Boolean(bridgeSecret());
  return {
    substrate: 'iceberg',
    sql: cableado,
    read: cableado,
    // ⭐⭐ W2 (2026-08-10) · `write: true`. Antes era `false` porque el brazo de
    // escritura no existía; ahora existe y está medido:
    //
    //   · el puente ejecuta DML — `INSERT` verificado en vivo por `/v1/statements`;
    //   · el principal es `lakekeeper-spark-editor`, con `TABLE_WRITE_DATA` y **sin**
    //     `TABLE_DROP` (W0): el editor escribe datos, no destruye tablas;
    //   · las tablas lo admiten — los 10 sort orders huérfanos que lo impedían
    //     quedaron reparados en W1 (`ValidationException: Cannot find source column`);
    //   · **y el commit va FIRMADO**: la CARA inyecta `carbon.operation-id` en el
    //     summary (W2·D6), porque desde SQL no hay forma de hacerlo — medido.
    //
    // ⚠️ Lo que sigue sin existir es el WAP completo y la idempotencia por `WAP.id`
    // (W3): un reintento de la misma operación puede duplicar. El cerrojo hoy es que
    // el destino se DECLARA (`opts.writeTarget`), no se parsea del SQL.
    write: cableado,
    dialect: cableado ? 'spark' : 'none',
    available: cableado,
    unavailableReason: cableado
      ? undefined
      : !bridgeUrl()
        ? 'SPARK_BRIDGE_URL no configurada — el puente es ClusterIP y Vercel no lo alcanza'
        : 'SPARK_BRIDGE_JWT_SECRET no configurada — el puente rechazaría con 401',
    // ⭐ MEDIDAS, no declaradas — 16 de 25, derivadas ejecutando el corpus de
    // `SQL_FEATURE_PROBES` contra ESTE Spark el 2026-08-09 (B5):
    //
    //   npx tsx scripts/bridge/b5-dialecto.ts
    //
    // Si se re-mide y cambian, se PEGAN aquí; no se editan a ojo.
    //
    // ⚠️ Y van SIEMPRE con `cableado`: una lista de features sobre un motor que no
    // responde es peor que una vacía, porque invita a enrutarle una query que
    // nadie va a ejecutar.
    features: cableado
      ? [
          'cte',
          'cte-recursive',
          'union-all',
          'except-intersect',
          'window-function',
          'window-frame',
          'aggregate-filter',
          'lateral-join',
          'full-outer-join',
          'case-expression',
          'subquery-scalar',
          'exists-predicate',
          'string-functions',
          'decimal-precision',
          'order-by-expression',
          'limit-offset',
        ]
      : [],
  };
};

interface RespuestaPuente {
  statement_id: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELED';
  elapsed_ms?: number | null;
  result?: { columns: string[]; rows: unknown[][]; truncated: boolean };
  error?: string;
}

export class SparkBridgeError extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = 'SparkBridgeError';
  }
}

export const sparkEngine: SqlEngineAdapter = {
  engine: 'spark',

  capabilities: CAPABILITIES,

  async runQuery(req: QueryRequest, opts): Promise<QueryResult> {
    const caps = CAPABILITIES();
    if (!caps.available) {
      throw new EngineUnavailableError('spark', caps.unavailableReason ?? 'sin configurar');
    }
    if (req.catalog.substrate !== 'iceberg') {
      throw new EngineCapabilityError('spark', `el substrato "${req.catalog.substrate}"`);
    }
    // ⭐ W2 · el `throw` de write desapareció. Estaba aquí porque el brazo de
    // escritura no existía; el DML entra por el MISMO `/v1/statements` que la
    // lectura, así que no hace falta un camino aparte — sólo dejar de bloquearlo.

    // ── ⭐⭐ B5 · LA DIVERGENCIA SILENCIOSA SE VUELVE RUIDOSA ────────────────
    //
    // Éste es el arreglo real de las dos que corren sin error y devuelven otra
    // cosa. No se traducen —ver `dialect-divergence.ts` para el porqué de cada
    // una— **se RECHAZAN antes de ejecutar**, con el equivalente en el mensaje.
    //
    // La asimetría manda: un falso positivo es una molestia (el usuario escribe
    // `datediff` o `NULLS LAST` y sigue); un falso negativo es un número
    // equivocado en un dashboard que nadie va a revisar. Por eso el detector
    // sobre-detecta y por eso corta **aquí**, antes del round-trip.
    const bloqueantes = blockingForSpark(req.sql);
    if (bloqueantes.length) {
      throw new EngineCapabilityError(
        'spark',
        `SQL con divergencia de dialecto — ${bloqueantes.map(explainDivergence).join(' · ')}`,
      );
    }

    const workspaceId = req.session.principal.workspaceId;
    if (!workspaceId) {
      // El puente deriva el prefijo del inquilino del token; sin workspace no hay
      // tenencia que declarar, y el puente respondería 401.
      throw new EngineCapabilityError('spark', 'una query sin workspace (tenencia indeterminable)');
    }

    const token = firmarToken(
      workspaceId,
      req.session.principal.userId ?? 'carbon',
      bridgeSecret(),
      undefined,
      // ⭐ El namespace de resolución lo trae la gobernanza, resuelto por la puerta.
      // El adaptador NO lo consulta ni lo deduce: sigue ciego.
      req.session.defaultNamespace,
    );

    const res = await fetch(`${bridgeUrl()}/v1/statements`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      // El puente espera hasta 50 s y devuelve el resultado si acaba. Si no, el
      // sondeo es cosa de B3 — hoy una query que exceda esto se corta aquí y se
      // dice, en vez de devolver filas vacías que parecen un resultado.
      body: JSON.stringify({ statement: req.sql, wait_timeout_s: 45 }),
      ...(opts?.signal ? { signal: opts.signal } : {}),
    });

    if (!res.ok) {
      const cuerpo = await res.text();
      throw new SparkBridgeError(`el puente respondió ${res.status}: ${cuerpo.slice(0, 300)}`);
    }

    const cuerpo = (await res.json()) as RespuestaPuente;

    if (cuerpo.status === 'FAILED') {
      throw new SparkBridgeError(cuerpo.error ?? 'el motor falló sin decir por qué');
    }
    if (cuerpo.status !== 'SUCCEEDED') {
      // ⚠️ Un estado NO terminal aquí no es «vacío»: es que la query sigue viva y
      // este adaptador todavía no sabe sondear. Devolver `rows: []` la haría pasar
      // por un resultado correcto — el fallo más caro de todos.
      throw new SparkBridgeError(
        `la query no terminó dentro del tiempo de espera (estado ${cuerpo.status}, id ${cuerpo.statement_id}). ` +
          'El sondeo de resultados largos es la fase B3.',
      );
    }

    const r = cuerpo.result ?? { columns: [], rows: [], truncated: false };
    // ⚠️ El puente no devuelve tipos todavía, sólo nombres. Se declara `type`
    // ausente en vez de inventarse uno: un tipo adivinado viaja hasta la UI y allí
    // ya nadie sabe que era una suposición.
    const columns: ItemSchemaColumn[] = r.columns.map((name) => ({ name }));

    // ⚠️ El puente manda las filas como ARRAYS posicionales y el contrato las
    // quiere como `Record<string, unknown>`. Lo cazó `tsc`; sin el tipado esto
    // habría llegado a la UI como filas «vacías» —los arrays no tienen las claves
    // que la tabla busca— y el fallo se habría leído como «la query no devuelve
    // datos», que es justo el diagnóstico equivocado.
    //
    // ⚠️ Y una consecuencia del formato de objeto que conviene tener presente: si
    // dos columnas comparten nombre (`SELECT a.id, b.id …`), la segunda pisa a la
    // primera. Es una propiedad del contrato, no de este adaptador — pero aquí es
    // donde se materializa.
    const rows: Row[] = r.rows.map((fila) => {
      const o: Row = {};
      r.columns.forEach((nombre, i) => {
        o[nombre] = fila[i];
      });
      return o;
    });

    return {
      columns,
      rows,
      totalRows: rows.length,
      engine: 'spark',
    };
  },
};
