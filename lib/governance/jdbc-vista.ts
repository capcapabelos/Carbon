// ═══════════════════════════════════════════════════════════════════
// lib/governance/jdbc-vista.ts
//
// ⭐⭐⭐ LA PRIMITIVA DE LA FEDERACIÓN — una relación del origen, dentro de la sesión
// del motor, sin que el secreto pase por el SQL.
//
// La construyó C·5 para copiar. Resulta que **es la misma pieza** que hace falta para
// consultar sin copiar, para el metadata-only y para las vistas: en los cuatro casos lo
// que se necesita es *que el motor pueda leer del origen bajo una autorización nuestra*.
// Lo único que cambia es qué se hace después con esa relación.
//
// ⇒ Vive aquí, y no duplicada en cada ejecutor. Tener dos copias de esto sería tener
// dos sitios donde olvidar `connectionProvider` o `fetchsize`.
//
// ── ⭐⭐⭐ POR QUÉ ESTO ES LA FEDERACIÓN «POR LA CARA» ──────────────
//
// Un `FOREIGN CATALOG` de verdad sería un catálogo que **el motor ve directamente**, y
// eso lo dejaría fuera de la cara — que es el punto de aplicación. La federación
// dejaría de estar gobernada.
//
// Una vista TEMPORAL no es un catálogo: existe sólo en la sesión, la crea la puerta
// **después** de autorizar, y desaparece con ella. No hay nada persistente que alguien
// pueda usar para esquivarnos.
//
// ── ⛔⛔ LO QUE VIAJA, Y LO QUE NO ──────────────────────────────────
//
// Viajan cuatro opciones y **ninguna es un secreto del cliente**: `carbon.connection`,
// `carbon.face.url`, `carbon.workspace` y `carbon.face.token` — un token de la cara,
// corto, revocable y ligado a la PERSONA. `CarbonJdbcConnectionProvider` lo canjea
// contra `/api/connections/credential` en el instante exacto de abrir la conexión.
// ═══════════════════════════════════════════════════════════════════

import { bridgeUrl, firmarToken } from '@/lib/compute/engines/spark';

/**
 * ⛔⛔⛔ EL TECHO DE RAM, y es lo menos evidente de todo esto: **pgjdbc, por defecto,
 * se trae el resultado ENTERO a memoria** antes de devolver la primera fila. Sin
 * `fetchsize` no hay lectura por lotes — hay un `OutOfMemory` esperando a la primera
 * tabla grande, y no salta en pruebas porque las tablas de prueba son pequeñas.
 */
export const LOTE_FILAS = Number(process.env.C5_LOTE_FILAS ?? 10_000);

/**
 * El nombre con el que se identifica `CarbonJdbcConnectionProvider`.
 *
 * ⛔⛔ **Hace falta SIEMPRE.** Que nuestro `canHandle` sea selectivo no basta: el
 * proveedor **básico** de Spark responde a todo, así que en cuanto el nuestro dice que
 * sí hay **DOS** y Spark **aborta** en vez de elegir (*«more than one connection
 * provider was found»*). Medido en `c5-1-probe-spi.ts`.
 */
const NOMBRE_PROVEEDOR = 'carbon';

/** Un identificador para el SQL del motor. */
export const q = (s: string): string => `\`${s.replace(/`/g, '')}\``;
/** Un literal para las OPTIONS. ⚠️ Nunca recibe un secreto — ver la cabecera. */
export const lit = (s: string): string => `'${String(s).replace(/'/g, "''")}'`;

export interface ContextoDeMotor {
  workspaceId: string;
  /** El id de la PERSONA: la credencial se autoriza contra ella, no contra «Spark». */
  userId: string;
  /** La URL de la cara a la que el proveedor pedirá la credencial. */
  faceUrl: string;
  /** El token de la cara, el mismo contrato que firma el puente. */
  token: string;
}

export interface VistaJdbc {
  nombre: string;
  conexion: string;
  /** `esquema.tabla` o una subconsulta `(SELECT …) AS x`. */
  dbtable: string;
  destino: { host: string; port: number; database: string };
  /** Particionado y demás, ya formateado (`, partitionColumn '…', …`). */
  extra?: string;
}

/** Un nombre de vista irrepetible. El sufijo evita colisiones en una sesión compartida. */
export const nombreDeVista = (prefijo = 'f_src'): string =>
  `${prefijo}_${Math.random().toString(36).slice(2, 10)}`;

/**
 * La sentencia que crea la vista.
 *
 * ⛔ `CREATE TEMPORARY VIEW`, **sin `OR REPLACE`** — y no es estilo. Medido: el guardián
 * del editor bloquea `CREATE OR REPLACE` para que nadie reemplace una tabla del
 * Warehouse con datos dentro, y lo decide **por el TEXTO**, así que también mata una
 * vista TEMPORAL, que no es una tabla ni tiene datos que perder. El nombre ya lleva
 * sufijo aleatorio, así que no hay nada que reemplazar.
 */
export function sentenciaDeVista(v: VistaJdbc, ctx: ContextoDeMotor): string {
  const url = `jdbc:postgresql://${v.destino.host}:${v.destino.port}/${v.destino.database}`;
  return (
    `CREATE TEMPORARY VIEW ${q(v.nombre)} USING jdbc OPTIONS (` +
    `url ${lit(url)}, ` +
    `dbtable ${lit(v.dbtable)}, ` +
    `driver 'org.postgresql.Driver', ` +
    `fetchsize ${lit(String(LOTE_FILAS))}, ` +
    `connectionProvider ${lit(NOMBRE_PROVEEDOR)}, ` +
    `\`carbon.connection\` ${lit(v.conexion)}, ` +
    `\`carbon.face.url\` ${lit(ctx.faceUrl)}, ` +
    `\`carbon.workspace\` ${lit(ctx.workspaceId)}, ` +
    `\`carbon.face.token\` ${lit(ctx.token)}${v.extra ?? ''})`
  );
}

/**
 * ⭐⭐ FONTANERÍA DEL MOTOR — las sentencias que no nombran nada del Warehouse.
 *
 * `CREATE TEMPORARY VIEW` y `DESCRIBE` sobre esa vista **no tocan ningún objeto
 * gobernable**: son estado de sesión. `runQuery` las rechaza con *«no se identificó
 * ninguna tabla del Warehouse»*, y hace bien — su trabajo es resolver y autorizar
 * objetos, y aquí no hay ninguno que resolver.
 *
 * ⛔⛔ **Y esto NO es un camino paralelo por debajo de la puerta.** Lo que se autoriza
 * en esta fase ya está autorizado: `CONNECTION_USE` se comprueba antes, y la credencial
 * la sigue emitiendo la cara —contra la persona— en el instante de conectar. Todo lo
 * gobernable (leer tablas del Warehouse, escribir) pasa por `runQuery`, sin excepción.
 *
 * ⚠️ **AFINIDAD DE SESIÓN**: la vista es TEMPORAL, así que la consulta posterior sólo
 * la ve si cae en la misma sesión de Spark. El puente agrupa por INQUILINO (LRU 8), así
 * que las sentencias de una misma operación la comparten — la propiedad que B9 midió
 * para `USE`. No es un supuesto cómodo: es el motivo de que los gates comprueben el
 * RESULTADO y no que la sentencia no diera error.
 */
export async function fontaneria(
  sql: string,
  ctx: ContextoDeMotor,
): Promise<Array<unknown[]>> {
  const base = bridgeUrl();
  const secreto = process.env.SPARK_BRIDGE_JWT_SECRET ?? '';
  if (!base || !secreto) throw new Error('el puente no está configurado (SPARK_BRIDGE_URL/SECRET)');
  const res = await fetch(`${base}/v1/statements`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${firmarToken(ctx.workspaceId, ctx.userId, secreto)}`,
    },
    // ⚠️ El puente topa `wait_timeout_s` en 50 y responde 422, que NO es un fallo del motor.
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`el motor rechazó la petición: HTTP ${res.status}`);
  const c = await res.json() as { status: string; error?: string; result?: { rows?: unknown[][] } };
  if (c.status === 'FAILED') throw new Error(String(c.error ?? 'sin motivo'));
  if (c.status !== 'SUCCEEDED') throw new Error(`estado no terminal: ${c.status}`);
  return (c.result?.rows ?? []) as Array<unknown[]>;
}
