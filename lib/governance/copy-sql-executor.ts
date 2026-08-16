// ═══════════════════════════════════════════════════════════════════
// lib/governance/copy-sql-executor.ts
//
// ⭐⭐⭐ C·5 · LA COPIA — un paso para el usuario, dos para el catálogo.
//
//   CREATE TABLE ventas AS SELECT * FROM pg_ventas.public.ventas
//
// ── POR QUÉ LA PUERTA DESCOMPONE ────────────────────────────────────
//
// El CTAS **no existe** en el conector Iceberg de Gravitino (`apache/gravitino#10750`).
// Así que la puerta lo parte en `CREATE TABLE` (con el esquema leído del origen) + una
// carga. Que el usuario escriba una sentencia y por debajo sean dos es precisamente lo
// que hace una puerta.
//
// ── ⛔⛔ EL MODO DE FALLO, Y POR QUÉ SE DISEÑA ANTES QUE EL CAMINO FELIZ ──
//
// La propia issue lo documenta y aquí se midió el 08-16: si el `CREATE` va bien y la
// carga falla, la tabla queda registrada apuntando a metadata que nunca se escribió — y
// **después ni siquiera se puede borrar**.
//
// ⇒ La descomposición OBLIGA a compensación. Y la regla es la de la casa:
// **la duda no borra** — sólo se compensa cuando el catálogo *confirma* que no hay nada
// (`compensateIfPhantom`). Un `catch` que borre ante cualquier fallo convierte un corte
// de red en pérdida de datos.
//
// ── ⭐⭐⭐ LA CREDENCIAL NO VIAJA EN EL SQL ──────────────────────────
//
// La vía natural —`OPTIONS (… password '…')`— metería el secreto en el TEXTO que viaja
// al puente, al motor y a los logs, violando el invariante que C·3 acaba de cerrar con
// un gate. En su lugar la sentencia lleva **cuatro opciones y ninguna es un secreto**:
//
//     carbon.connection · carbon.face.url · carbon.workspace · carbon.face.token
//
// El token es **de la cara**: corto, revocable, auditable, y ligado a la PERSONA que
// lanzó la query. `CarbonJdbcConnectionProvider` lo canjea contra
// `/api/connections/credential` en el instante exacto de abrir la conexión.
//
// ⛔⛔ Y `connectionProvider 'carbon'` **es obligatorio**, no un adorno: el proveedor
// básico de Spark responde a todo, así que en cuanto el nuestro dice que sí hay DOS y
// Spark **aborta** en vez de elegir (*«more than one connection provider was found»*).
// Medido en `c5-1-probe-spi.ts`.
//
// ── ⭐ EL SITIO QUE SE LE DEJA AL INCREMENTAL (approach §7) ──────────
//
// El `WHERE` del origen viaja a la vista JDBC aunque hoy casi nunca venga, y la carga
// pasa por un verbo (`INSERT`) que mañana puede ser `MERGE`. No se implementa el CDC —
// se deja el sitio, que es la diferencia entre añadirlo y reescribir la copia.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { puedeSerCopia, motivoDeProyeccion, type CopiaDeConexion } from './copy-sql';
import { vendConnectionCredential } from './connection-credential';
import { compensateIfPhantom } from './table-materialise';
import type { PrincipalRef } from './privilege';
import type { ResultadoConexion } from './connection-sql-executor';
import { runQuery } from '@/lib/compute/junction';
import { bridgeUrl, firmarToken } from '@/lib/compute/engines/spark';

/** `null` = ni tiene la forma · `noEsConexion` = la tiene, pero no hay tal conexión. */
export type ResultadoCopia = { noEsConexion: true } | ResultadoConexion;

const falla = (error: string): ResultadoConexion => ({ ok: false, error });

// ⭐ Aquí vivía un mapa `tipo de PostgreSQL → tipo de Spark` hecho a mano, y **se
// suprimió**: desde que el esquema lo da `DESCRIBE` sobre la vista JDBC, los tipos
// llegan ya en Spark SQL. Un mapa así siempre está incompleto —`geometry`, `interval`,
// los dominios de usuario— y su modo de fallo natural es un `default: STRING` que copia
// una columna mal y no lo dice. La mejor lista de tipos es la que no hay que mantener.

/**
 * ⭐⭐ FONTANERÍA DEL MOTOR — las sentencias que no nombran nada del Warehouse.
 *
 * `CREATE TEMPORARY VIEW` y `DESCRIBE` sobre esa vista **no tocan ningún objeto
 * gobernable**: son estado de sesión. `runQuery` las rechaza con *«no se identificó
 * ninguna tabla del Warehouse»*, y hace bien — su trabajo es resolver y autorizar
 * objetos, y aquí no hay ninguno que resolver.
 *
 * ⛔⛔ **Y esto NO es un camino paralelo por debajo de la puerta.** Lo que se autoriza
 * en esta fase ya está autorizado: `CONNECTION_USE` se comprobó arriba, y la credencial
 * la sigue emitiendo la cara —contra la persona— en el instante de conectar. Lo
 * gobernable de la copia —crear la tabla destino y escribir en ella— pasa por
 * `runQuery`, sin excepción.
 *
 * ⚠️ **AFINIDAD DE SESIÓN**: la vista es TEMPORAL, así que el `INSERT` posterior sólo
 * la ve si cae en la misma sesión de Spark. El puente agrupa por INQUILINO (LRU 8), así
 * que las tres sentencias de una copia comparten sesión — es la misma propiedad que B9
 * midió para `USE`. No es un supuesto cómodo: es el motivo de que el gate cuente las
 * filas en el destino en vez de fiarse de que el `INSERT` no diera error.
 */
async function fontaneria(sql: string, workspaceId: string, userId: string): Promise<Array<unknown[]>> {
  const base = bridgeUrl();
  const secreto = process.env.SPARK_BRIDGE_JWT_SECRET ?? '';
  if (!base || !secreto) throw new Error('el puente no está configurado (SPARK_BRIDGE_URL/SECRET)');
  const res = await fetch(`${base}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${firmarToken(workspaceId, userId, secreto)}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`el motor rechazó la petición: HTTP ${res.status}`);
  const c = await res.json() as { status: string; error?: string; result?: { rows?: unknown[][] } };
  if (c.status === 'FAILED') throw new Error(String(c.error ?? 'sin motivo'));
  if (c.status !== 'SUCCEEDED') throw new Error(`estado no terminal: ${c.status}`);
  return (c.result?.rows ?? []) as Array<unknown[]>;
}

/**
 * ⭐⭐ LOTES Y PARALELISMO — la capacidad que el censo de C·0 daba por cubierta en C·5.
 *
 * `LOTE_FILAS` (`fetchsize`) es el **techo de RAM** y no es opcional: pgjdbc, por
 * defecto, materializa el resultado entero antes de devolver la primera fila.
 *
 * `PARTICIONES` es el fan-out: Spark abre N conexiones y cada una lee un rango. Es la
 * «fan-out por rangos de PK» del tubo viejo.
 *
 * ⚠️ `RANGO_MINIMO` existe para no abrir cuatro conexiones contra una tabla de 250 filas
 * —el tubo viejo tenía su `SYNC_FANOUT_MIN_ROWS` por lo mismo—. Y es **configurable a
 * propósito**: un umbral fijo alto haría que ningún gate ejercitara nunca el camino
 * particionado, y un camino que no se ejercita no está probado, está escrito.
 */
const LOTE_FILAS = Number(process.env.C5_LOTE_FILAS ?? 10_000);
const PARTICIONES = Number(process.env.C5_PARTICIONES ?? 4);
const RANGO_MINIMO = Number(process.env.C5_FANOUT_MIN_RANGO ?? 100_000);

/** Los tipos de Spark sobre los que Spark sabe particionar por rangos. */
const PARTICIONABLE = /^(tinyint|smallint|int|integer|bigint|date|timestamp)$/i;

/** Un identificador para el SQL del motor. */
const q = (s: string) => `\`${s.replace(/`/g, '')}\``;
/** Un literal para las OPTIONS. ⚠️ Nunca recibe un secreto — ver la cabecera. */
const lit = (s: string) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * ⭐⭐ La copia entera: autoriza, lee el esquema, crea, carga y compensa.
 *
 * Devuelve `null` si la sentencia ni siquiera tiene la forma, y `{noEsConexion:true}` si
 * la tiene pero no hay conexión con ese nombre — en cuyo caso **el flujo debe seguir**
 * hasta el warehouse, porque eso era un CTAS suyo.
 */
export async function ejecutarCopia(
  sql: string,
  ctx: { principal: PrincipalRef; workspaceId: string; token: string; faceUrl: string },
): Promise<ResultadoCopia | null> {
  const c: CopiaDeConexion | null = puedeSerCopia(sql);
  if (!c) return null;

  // ⭐ LA DESAMBIGUACIÓN, ANTES QUE CUALQUIER JUICIO. Si no hay conexión con ese nombre
  // esto es un CTAS del warehouse y no es nuestro. Validar la proyección aquí arriba le
  // habría quitado `CREATE TABLE t AS SELECT id FROM main.default.x` a su dueño.
  const { data: existe } = await supabaseAdmin
    .from('connections').select('id')
    .eq('workspace_id', ctx.workspaceId).eq('name', c.conexion).is('deleted_at', null).maybeSingle();
  if (!existe) return { noEsConexion: true };

  // A partir de aquí SÍ es nuestro, y ya se puede juzgar la forma.
  const malaProyeccion = motivoDeProyeccion(c.proyeccion);
  if (malaProyeccion) return falla(malaProyeccion);

  // ── ① AUTORIZAR, y saber A DÓNDE apunta la conexión ─────────────────────
  //
  // El vending de C·3 hace dos cosas aquí: comprueba `CONNECTION_USE` **antes** de
  // tocar el motor —así el «no puedes» llega rápido y con el motivo del plano de
  // permisos— y devuelve el destino (host/puerto/base) para componer la URL JDBC.
  //
  // ⚠️ Lo que NO hace es conectarse. Ver el bloque siguiente.
  const cred = await vendConnectionCredential(c.conexion, {
    principal: ctx.principal, workspaceId: ctx.workspaceId, surface: 'sql-editor.copia',
  });
  if (!cred.ok) return falla(cred.motivo);

  // ── ② EL ESQUEMA LO DA EL MOTOR, NO LA PUERTA ───────────────────────────
  //
  // ⛔⛔ **Medido el 08-16, y es una lección de arquitectura, no un bug**: la primera
  // versión leía `information_schema` conectándose al origen **desde la puerta**. Falló
  // con `timeout expired` contra un Cloud SQL de IP privada — que el CLÚSTER alcanza y
  // la puerta no. Y en producción la puerta corre en Vercel, así que el problema no era
  // del entorno de pruebas: **la puerta y el motor no tienen la misma red**.
  //
  // ⇒ El esquema se le pide a quien va a mover los datos. Se crea la vista JDBC, se le
  // hace `DESCRIBE`, y de ahí sale el `CREATE TABLE`. Tres ventajas, y ninguna es
  // cosmética:
  //
  //   · **un solo camino de red** hacia el origen, el mismo por el que irán las filas —
  //     si la vista se crea, la carga puede ocurrir; antes podían discrepar;
  //   · los tipos vienen **ya en Spark SQL**, así que desaparece un mapa de tipos hecho
  //     a mano, que es una lista que siempre está incompleta (`geometry`, `interval`,
  //     los dominios…);
  //   · el fallo llega **antes de crear nada**, que es justo lo que evita la huérfana.
  //
  // ⚠️ C·4 (`SHOW TABLES IN <conn>`) sigue conectándose desde la puerta, y ahí es
  // correcto: eso es NAVEGAR metadata sin motor. Son dos necesidades distintas.
  const vista = `c5_src_${Math.random().toString(36).slice(2, 10)}`;
  // ⚠️ `let`: si el fan-out procede, la lectura pasa a una vista PARTICIONADA distinta.
  let vistaLectura = vista;
  const dbtable = c.donde
    // ⭐ EL SITIO DEL INCREMENTAL: la condición viaja al ORIGEN (se filtra allí, no
    // aquí), que es lo que mañana permite `WHERE cursor > …` sin rehacer nada.
    ? `(SELECT * FROM ${c.esquemaOrigen}.${c.tablaOrigen} WHERE ${c.donde}) AS src`
    : `${c.esquemaOrigen}.${c.tablaOrigen}`;

  const urlJdbc = `jdbc:postgresql://${cred.destino.host}:${cred.destino.port}/${cred.destino.database}`;

  /**
   * Una vista JDBC sobre el origen. `extra` añade el particionado cuando procede.
   *
   * ⛔ `CREATE TEMPORARY VIEW`, **sin `OR REPLACE`** — y no es estilo. Medido: el
   * guardián del editor bloquea `CREATE OR REPLACE` para que nadie reemplace una tabla
   * del Warehouse con datos dentro, y lo decide **por el TEXTO**, así que también mata
   * una vista TEMPORAL, que no es una tabla ni tiene datos que perder. El nombre lleva
   * sufijo aleatorio, así que no hay nada que reemplazar.
   */
  const vistaJdbc = (nombre: string, tabla: string, extra = ''): string =>
    `CREATE TEMPORARY VIEW ${q(nombre)} USING jdbc OPTIONS (` +
    `url ${lit(urlJdbc)}, ` +
    `dbtable ${lit(tabla)}, ` +
    `driver 'org.postgresql.Driver', ` +
    // ⛔⛔⛔ EL TECHO DE RAM, y es lo menos evidente de todo este fichero: **pgjdbc, por
    // defecto, se trae el resultado ENTERO a memoria** antes de devolver la primera
    // fila. Sin `fetchsize` no hay «streaming por lotes» que valga — hay un `OutOfMemory`
    // esperando a la primera tabla grande, y no falla en las pruebas porque las tablas
    // de prueba son pequeñas. Es la capacidad que el censo de C·0 llamó «streaming por
    // lotes con techo de RAM» y daba por cubierta.
    `fetchsize ${lit(String(LOTE_FILAS))}, ` +
    // ⛔⛔ Obligatorio: sin esto Spark ve DOS proveedores y aborta. Ver la cabecera.
    `connectionProvider 'carbon', ` +
    `\`carbon.connection\` ${lit(c.conexion)}, ` +
    `\`carbon.face.url\` ${lit(ctx.faceUrl)}, ` +
    `\`carbon.workspace\` ${lit(ctx.workspaceId)}, ` +
    `\`carbon.face.token\` ${lit(ctx.token)}${extra})`;

  const crearVista = vistaJdbc(vista, dbtable);

  let columnas: Array<{ nombre: string; tipo: string }>;
  try {
    await fontaneria(crearVista, ctx.workspaceId, ctx.principal.id);
    const filasD = await fontaneria(`DESCRIBE ${q(vista)}`, ctx.workspaceId, ctx.principal.id);
    columnas = filasD
      .map((v) => ({ nombre: String(v[0] ?? ''), tipo: String(v[1] ?? '') }))
      // `DESCRIBE` añade secciones (`# Partition Information`, filas vacías) que no son
      // columnas. Colarlas produciría un `CREATE TABLE` con basura por nombre.
      .filter((x) => x.nombre && !x.nombre.startsWith('#') && x.tipo);
  } catch (e) {
    return falla(
      `no se pudo leer «${c.esquemaOrigen}.${c.tablaOrigen}» en «${c.conexion}»: ` +
      `${(e as Error).message.slice(0, 240)}`);
  }
  if (!columnas.length) {
    return falla(
      `«${c.esquemaOrigen}.${c.tablaOrigen}» no devolvió ninguna columna desde «${c.conexion}». ` +
      `\`SHOW TABLES IN ${c.conexion}.${c.esquemaOrigen}\` lista las que hay.`);
  }
  const traducidas = columnas.map((col) => `${q(col.nombre)} ${col.tipo}`);

  // ── ②·bis EL FAN-OUT — N lectores en paralelo por rangos ────────────────
  //
  // Spark particiona una fuente JDBC dándole `partitionColumn` + `lowerBound` +
  // `upperBound` + `numPartitions`: abre N conexiones y cada una se lleva un rango. Es
  // la «fan-out por rangos de PK» del tubo viejo, y sin ella una tabla grande la lee
  // **un solo hilo** por muchos ejecutores que haya.
  //
  // ⭐⭐ Los extremos se le piden AL ORIGEN, no a Spark. `SELECT min(c), max(c)` sobre la
  // vista ya creada podría resolverse escaneando la tabla entera —justo lo que se
  // intenta evitar—; mandarlo como `dbtable` lo convierte en una consulta que ejecuta
  // **PostgreSQL**, que para eso tiene el índice.
  //
  // ⚠️ Y la corrección no depende de que la columna sea única: los rangos parten FILAS,
  // no claves. Una columna repetida da particiones desiguales, no resultados malos.
  let particionado = '';
  let comoSeLeyo = `1 lector · lotes de ${LOTE_FILAS}`;
  const colPart = columnas.find((x) => PARTICIONABLE.test(x.tipo.trim()));
  // ⚠️ Con `LIKE` no se lee ni una fila, así que averiguar los extremos sería una
  // consulta al origen del cliente para no usarla.
  if (!c.soloEstructura && colPart && PARTICIONES > 1) {
    const filtro = c.donde ? ` WHERE ${c.donde}` : '';
    const vistaB = `${vista}_b`;
    try {
      await fontaneria(
        vistaJdbc(vistaB,
          `(SELECT min(${colPart.nombre}) AS lo, max(${colPart.nombre}) AS hi ` +
          `FROM ${c.esquemaOrigen}.${c.tablaOrigen}${filtro}) AS b`),
        ctx.workspaceId, ctx.principal.id);
      const b = (await fontaneria(`SELECT lo, hi FROM ${q(vistaB)}`, ctx.workspaceId, ctx.principal.id))[0];
      const lo = b?.[0];
      const hi = b?.[1];
      // ⚠️ Tabla vacía (`null`) o rango pequeño ⇒ un solo lector. Abrir cuatro
      // conexiones contra 250 filas cuesta más de lo que ahorra.
      if (lo !== null && hi !== null && lo !== undefined && hi !== undefined) {
        const rango = Number(hi) - Number(lo);
        if (Number.isFinite(rango) && rango >= RANGO_MINIMO) {
          particionado =
            `, partitionColumn ${lit(colPart.nombre)}` +
            `, lowerBound ${lit(String(lo))}` +
            `, upperBound ${lit(String(hi))}` +
            `, numPartitions ${lit(String(PARTICIONES))}`;
          comoSeLeyo = `${PARTICIONES} lectores por «${colPart.nombre}» [${lo}..${hi}] · lotes de ${LOTE_FILAS}`;
        }
      }
    } catch {
      // ⭐ Si los extremos no se pueden averiguar, se lee sin particionar. El fan-out es
      // una OPTIMIZACIÓN: degradar a un lector da el mismo resultado más despacio, y
      // abortar la copia por no poder acelerarla sería cambiar un problema por otro.
    }
  }

  // La vista definitiva. Si hay particionado hay que rehacerla: `numPartitions` se
  // decide al crear la relación, no al leerla.
  if (!c.soloEstructura && particionado) {
    const vistaP = `${vista}_p`;
    try {
      await fontaneria(vistaJdbc(vistaP, dbtable, particionado), ctx.workspaceId, ctx.principal.id);
      vistaLectura = vistaP;
    } catch {
      // Igual que arriba: se sigue con la vista sin particionar.
      particionado = '';
      comoSeLeyo = `1 lector · lotes de ${LOTE_FILAS}`;
    }
  }


  // ── ③ CREAR EL DESTINO ──────────────────────────────────────────────────
  //
  // Por `runQuery`, que es la MISMA puerta que todo lo demás: resuelve coordenada,
  // materializa en Index, firma y deja ledger. Un camino propio aquí sería una segunda
  // forma de nacer, y ya sabemos lo que cuesta tener dos.
  // ── ⛔⛔ LA IDEMPOTENCIA — antes de crear nada ───────────────────────────
  //
  // `CREATE TABLE IF NOT EXISTS t AS SELECT …` en SQL estándar, si la tabla existe,
  // **no hace nada**. La primera versión de esto creaba (no-op) y **cargaba igual**,
  // así que la segunda corrida DUPLICABA las filas — en silencio y sin un solo error.
  //
  // Es justo lo que el censo de C·0 llamó «modo REPLACE / idempotencia» y dio por
  // cubierto en C·5. No lo estaba. Y duplicar datos no es una carencia estética: es la
  // clase de fallo que se descubre semanas después, mirando un total que no cuadra.
  //
  // ⚠️ La existencia se comprueba en INDEX, no en el catálogo, y a propósito: Index es
  // quien decide si un nombre está ocupado en este inquilino —es lo que hace fallar al
  // `CREATE`— así que preguntarle a él es preguntar por lo mismo que va a decidir.
  const { data: yaExiste } = await supabaseAdmin
    .from('datasets').select('id')
    .eq('workspace_id', ctx.workspaceId).eq('name', c.destino).maybeSingle();

  if (yaExiste) {
    if (c.siNoExiste) {
      // ⭐ La semántica de `IF NOT EXISTS`: si está, no se toca. Se dice cuántas filas
      // se copiaron (cero) en vez de callar, para que el usuario no lo lea como que la
      // copia se rehízo.
      return {
        ok: true,
        filas: [{
          table: c.destino,
          source: `${c.conexion}.${c.esquemaOrigen}.${c.tablaOrigen}`,
          rows_copied: 0,
          skipped: 'la tabla ya existe y se pidió IF NOT EXISTS: no se ha copiado nada',
        }],
        sentencia: 'copy-from-connection',
      };
    }
    // ⛔ Sin `IF NOT EXISTS` la copia NO reemplaza, y el motivo dice qué hacer. Un
    // REPLACE implícito sobre una tabla con datos es destructivo, y el editor tampoco
    // tiene `TABLE_DROP` — así que ofrecerlo aquí sería abrir por la puerta de atrás
    // algo que la puerta principal niega.
    return falla(
      `ya existe una tabla «${c.destino}» en tu Warehouse, y la copia no reemplaza. ` +
      'Usa `CREATE TABLE IF NOT EXISTS …` si quieres que no haga nada cuando ya está, ' +
      'o copia a otro nombre. Reemplazar el contenido de una tabla con datos es una ' +
      'operación destructiva y tiene que pedirse aparte.');
  }

  const crear =
    // Sin `IF NOT EXISTS`: si el flujo llega aquí, se acaba de comprobar que NO existe.
    // Dejarlo puesto escondería una carrera detrás de un no-op silencioso; así, si dos
    // copias del mismo nombre corren a la vez, la segunda falla y se entera.
    `CREATE TABLE ${q(c.destino)} (${traducidas.join(', ')})`;
  // ⚠️ `runQuery` LANZA (`QueryRejectedError`), no devuelve un `{error}`. Tratarlo como
  // valor de retorno haría que un rechazo de la puerta pasara por éxito — el fallo
  // silencioso que la definición de listo prohíbe.
  try {
    await runQuery(crear, { userId: ctx.principal.id, workspaceId: ctx.workspaceId },
      { workspaceId: ctx.workspaceId, writeTarget: c.destino });
  } catch (e) {
    return falla(`no se pudo crear «${c.destino}»: ${(e as Error).message.slice(0, 300)}`);
  }

  // El dataset recién nacido — hace falta su id para poder compensarlo si la carga falla.
  const { data: ds } = await supabaseAdmin
    .from('datasets').select('id, iceberg_namespace')
    .eq('workspace_id', ctx.workspaceId).eq('name', c.destino)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();

  // ── ④ LA CARGA ──────────────────────────────────────────────────────────
  //
  // La vista ya existe (se creó para leerle el esquema), así que aquí sólo queda el
  // verbo. ⭐ Y es `INSERT` y no un CTAS **a propósito**: mañana puede ser `MERGE` sin
  // tocar nada más — la segunda reserva del §7.
  // ⭐⭐ SE CARGA CON `MERGE`, NO CON `INSERT`, y no es un rodeo.
  //
  // Medido: la puerta **no admite `INSERT`** («Admitidos: DELETE · MERGE · UPDATE»), y
  // no por descuido — `carbon-sql-contract.ts` lo tiene como **decisión pendiente**,
  // sujeta a que el corpus de escritura la cubra. Ampliar la superficie de escritura de
  // la plataforma para que quepa una copia sería decidir eso de refilón.
  //
  // ⭐ Y `MERGE` no es el sustituto pobre: es **la segunda reserva del §7** del approach
  // («que la escritura pueda ser MERGE y no sólo INSERT, aunque hoy siempre sea append»).
  // Con `ON false` todas las filas caen en `NOT MATCHED`, así que hoy es un append puro;
  // el día del incremental sólo cambia la condición, no el camino.
  const cargar =
    `MERGE INTO ${q(c.destino)} AS dst USING ${q(vistaLectura)} AS src ON false` +
    ' WHEN NOT MATCHED THEN INSERT *';

  // ── ⭐⭐ `LIKE` · SÓLO LA ESTRUCTURA ────────────────────────────────────
  //
  // La tabla ya nació con el esquema del origen. Aquí se para **a propósito**: es el
  // caso «metadata-only», y decir cuántas filas se copiaron (cero) importa tanto como
  // crearla — un `ok` mudo se leería como que la copia se hizo.
  if (c.soloEstructura) {
    return {
      ok: true,
      filas: [{
        table: c.destino,
        source: `${c.conexion}.${c.esquemaOrigen}.${c.tablaOrigen}`,
        rows_copied: 0,
        columns: columnas.length,
        structure_only: 'LIKE: la tabla nace con el esquema del origen y sin datos',
      }],
      sentencia: 'copy-from-connection',
    };
  }

  let errorDeCarga: string | null = null;
  try {
    await runQuery(cargar, { userId: ctx.principal.id, workspaceId: ctx.workspaceId },
      // ⭐ La vista se DECLARA como relación de la sesión del motor. Sin esto el plan
      // la marca como tabla inexistente —y tiene razón: no está en el catálogo—, así
      // que la copia no podría escribir lo que acaba de leer.
      { workspaceId: ctx.workspaceId, writeTarget: c.destino, fuentesDeMotor: [vistaLectura] });
  } catch (e) {
    errorDeCarga = (e as Error).message;
  }

  // ── ④ LA COMPENSACIÓN ───────────────────────────────────────────────────
  //
  // ⛔⛔ **La duda no borra.** No se infiere del control-flow que la tabla no exista: un
  // fallo puede ser un permiso, un conflicto o un corte de red, y borrar ante cualquiera
  // convierte un error transitorio en pérdida de gobierno. Se le PREGUNTA al catálogo, y
  // `compensateIfPhantom` sólo actúa sobre un «no existe» comprobado.
  if (errorDeCarga) {
    if (ds?.id) {
      const existeEnCatalogo = await tablaExisteEnCatalogo(String(ds.id), ctx.workspaceId);
      const compensado = await compensateIfPhantom(String(ds.id), existeEnCatalogo);
      return falla(
        `la carga de «${c.destino}» falló: ${errorDeCarga.slice(0, 300)}. ` +
        (compensado
          ? 'La tabla no llegó a existir en el catálogo, así que se ha retirado el registro: puedes reintentar.'
          : 'La tabla SÍ existe en el catálogo, así que NO se ha borrado nada — revísala antes de reintentar.'));
    }
    return falla(`la carga de «${c.destino}» falló: ${errorDeCarga.slice(0, 300)}`);
  }

  // ── ⑤ EL RECUENTO, EN EL DESTINO ────────────────────────────────────────
  //
  // ⚠️ «El INSERT no dio error» no es «se escribieron las filas»: es exactamente el
  // fallo silencioso que la definición de listo prohíbe (§3·5), medido cuatro veces el
  // 08-16. Se cuenta preguntándole a la tabla.
  let filas: number | null = null;
  try {
    const rr = await runQuery(`SELECT count(*) AS n FROM ${q(c.destino)}`,
      { userId: ctx.principal.id, workspaceId: ctx.workspaceId }, { workspaceId: ctx.workspaceId });
    const fila = rr.rows?.[0] as Record<string, unknown> | undefined;
    if (fila) filas = Number(Object.values(fila)[0]);
  } catch { /* el recuento es informativo: no invalida una copia que sí ocurrió */ }

  return {
    ok: true,
    filas: [{
      table: c.destino,
      source: `${c.conexion}.${c.esquemaOrigen}.${c.tablaOrigen}`,
      rows_copied: filas,
      // ⭐ Se DICE cómo se leyó. Un fan-out que no se nota es indistinguible de uno que
      // no se aplicó, y eso convierte el gate en decorativo.
      read_as: comoSeLeyo,
    }],
    sentencia: 'copy-from-connection',
  };
}

/**
 * ¿Existe la tabla en el catálogo? Se le PREGUNTA — es lo que separa compensar de
 * destruir. Ante la duda devuelve `true` (⇒ **no** se compensa): equivocarse hacia «no
 * tocar» deja una fila de más, que es contable y borrable; equivocarse hacia borrar
 * pierde el gobierno de una tabla que sí está.
 */
async function tablaExisteEnCatalogo(datasetId: string, workspaceId: string): Promise<boolean> {
  try {
    const { upstreamBase, upstreamToken, upstreamPrefix } = await import('./catalog-upstream');
    const { tenantUpstreamPrefix } = await import('@/lib/storage/tenant-warehouse');
    const base = upstreamBase();
    if (!base) return true;
    const { data: ds } = await supabaseAdmin
      .from('datasets').select('iceberg_namespace').eq('id', datasetId).maybeSingle();
    const ns = (ds?.iceberg_namespace as string | null) ?? null;
    if (!ns) return true;
    const pref = (await tenantUpstreamPrefix(workspaceId).catch(() => null)) ?? (await upstreamPrefix());
    const nsUrl = ns.split(/[.]/).filter(Boolean).map(encodeURIComponent).join('%1F');
    const r = await fetch(
      `${base}/v1/${pref}/namespaces/${nsUrl}/tables/ds_${datasetId.replace(/-/g, '')}`,
      { headers: { authorization: `Bearer ${await upstreamToken()}` }, signal: AbortSignal.timeout(15_000) });
    // ⭐ Sólo un 404 EXPLÍCITO autoriza a compensar. Un 5xx o un corte no dicen «no está».
    return r.status !== 404;
  } catch {
    return true;
  }
}
