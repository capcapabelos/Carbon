// lib/warehouse/query/duck-plan.ts
//
// Builder del plan de LECTURA DuckDB para el SQL Editor. Toma el SELECT lógico del
// usuario (nombres de dataset) + el catálogo, y produce:
//   · las TABLAS BASE que la query toca — para que la puerta las autorice ANTES de
//     enviar. Éste es hoy su trabajo principal, y la razón de que `sql-parse.ts`
//     sobreviva a M2: la gobernanza necesita saber qué se toca antes de tocarlo.
//   · VISTA → se EXPANDE a una CTE; el token exterior resuelve a la CTE homónima.
//
// ⭐ M2c (2026-07-31): YA NO PRE-CUALIFICA. La sustitución de tokens por FQN física
// reescribía también dentro de las cadenas literales —`SELECT 'ventas' FROM ventas`
// devolvía la FQN en el literal, verificado en producción—. Resuelve el AST del
// motor, que no puede cometerlo: un literal es otro nodo. El SQL que sale de aquí
// conserva los nombres LÓGICOS.
//   · VISTA       → se EXPANDE a una CTE DuckDB (`"<vista>" AS (<cuerpo>)`), cuyo
//                   cuerpo se resuelve recursivamente (base→FQN, vista→otra CTE),
//                   en orden topológico (dependencias primero). Guard de ciclos +
//                   tope de profundidad. El token de la vista se deja intacto en
//                   el SQL exterior → resuelve a la CTE (mismo nombre).
//
// Esto es lo que permite RETIRAR el shim PG de expansión de vistas
// (translateQuery/baseCteString): DuckDB ejecuta la vista sobre Iceberg real vía
// CTE, no reconstruimos filas desde JSONB. Node sigue siendo el SSOT de nombres
// (pre-cualifica; duck-server no resuelve nombres lógicos).

import { datasetFqn } from './fqn';
import { namespaceFromRow } from '@/lib/lakehouse/dataset-namespace';
import { extractCteNames, rewriteDottedFromRefs, scanTableRefs, ALLOWED_TABLE_FUNCTIONS } from './sql-parse';
import { qIdent, type PlanDialect } from './ident';
import { resolverPorCoordenada } from './coordenada';
import type { SchemaColumn } from '../../types/iceberg-decode';

// ⭐ C1 · `PlanDialect` se re-exporta desde su nuevo hogar (`ident.ts`) para no romper a
// quien lo importa de aquí. El tipo vive con el CITADOR porque es lo que decide la
// forma del SQL, no con el builder que la consume.
export type { PlanDialect };

/** Alias del catálogo Iceberg adjunto en duck-server. */
const CATALOG_ALIAS = 'lake';
/** Tope de anidamiento de vistas (espeja el guard del shim PG). */
const MAX_VIEW_DEPTH = 12;

export interface DuckCatalogEntry {
  id: string;
  schema?: SchemaColumn[];
  /** Presente sii la entrada es una VISTA — su SELECT almacenada. */
  viewSql?: string;
  /** M4 · DEFINER — nombre lógico → dataset_id, atado al CREAR la vista. */
  viewBindings?: Record<string, string> | null;
  iceberg_namespace?: string | null;
  workspace_id?: string | null;
  /** M5 · N3 · `false` ⇒ el principal la VE pero no puede LEERLA. */
  legible?: boolean;
  motivoNoLegible?: string;
  /** M5 · N5 · una relación de METADATA: su cuerpo es literal (`VALUES …`), no una
   *  tabla física. Para el plan es una vista más — se emite como CTE y ya está. */
  inlineSql?: string;
}

/** Una tabla BASE física que el plan realmente va a leer. Incluye las que están
 *  DENTRO del cuerpo de una vista expandida — que es justo la razón de existir de
 *  esto: la gobernanza tiene que ver el MISMO conjunto de tablas que ejecuta el
 *  motor. Derivarlo de un escaneo de tokens paralelo dejaría fuera las bases de las
 *  vistas y la validación de tenencia miraría a otro sitio (F4a). */
export interface DuckBaseTable {
  /** El token tal como aparecía en el SQL (o dentro del cuerpo de la vista). */
  token: string;
  datasetId: string;
  workspaceId: string | null;
  namespace: string | null;
  schema?: SchemaColumn[];
  /** FQN física — la identidad AUTORIZADA que viaja en la rebanada. */
  fqn: string;
}

export interface DuckReadPlan {
  /** SELECT para duck-server: CTEs de vista antepuestas y nombres LÓGICOS
   *  intactos — desde M2c los resuelve el AST del motor, no una sustitución. */
  sql: string;
  /** Unión de schemas de las bases referenciadas (para el overlay de los 12
   *  tipos JSON_ENCODED en la decodificación). */
  overlaySchema: SchemaColumn[];
  /** Workspace de la primera base resuelta (para firmar el JWT). */
  workspaceId: string | null;
  /** TODAS las tablas base que el plan lee, vistas expandidas incluidas — la fuente
   *  de verdad del `CatalogBinding` de Junction. Deduplicadas por datasetId. */
  baseTables: DuckBaseTable[];
  /** true si el plan EXPANDIÓ ≥1 vista a CTE (el caller lo gatea con flag hasta
   *  que el harness e2e valide la paridad Spark↔DuckDB del cuerpo de la vista). */
  hasViews: boolean;
}

export type DuckPlanResult =
  | { ok: true; plan: DuckReadPlan }
  /** `missingToken` presente sii el fallo fue "ese nombre no existe" — permite al
   *  caller distinguir un nombre mal escrito de una vista cíclica o demasiado
   *  profunda, que son problemas muy distintos para el usuario. */
  | { ok: false; error: string; missingToken?: string; unreadableToken?: string };

/** Antepone las CTEs de vista al SELECT del usuario, FUSIONÁNDOSE con su propio
 *  WITH cuando exista (las CTEs de vista van PRIMERO, así un WITH del usuario
 *  puede referenciarlas). Espeja `mergeWithCtes` de la route. */
function mergeViewCtes(ctes: string[], userSql: string): string {
  if (ctes.length === 0) return userSql;
  const u = userSql.trimStart();
  const m = u.match(/^WITH\s+(RECURSIVE\s+)?/i);
  if (m) {
    const recursive = m[1] ? 'RECURSIVE ' : '';
    const rest = u.slice(m[0].length);
    return `WITH ${recursive}${ctes.join(',\n')},\n${rest}`;
  }
  return `WITH ${ctes.join(',\n')}\n${userSql}`;
}

/**
 * Construye el plan de lectura DuckDB. Devuelve `{ok:false,error}` si algún
 * nombre no resuelve o una vista es cíclica/demasiado profunda (el caller
 * decide: reportar o caer al fallback). `workspaceId` es null si no se resolvió
 * ninguna tabla base (p.ej. sólo vistas vacías) → el caller no debe llamar a
 * duck-server sin workspace.
 */
/**
 * ⭐⭐ 2026-08-10 · EL DIALECTO DE CUALIFICACIÓN — por qué este plan dejó de ser
 * «el de DuckDB».
 *
 * `rewriteDottedFromRefs` COLAPSA `main.default.diets` a `diets`, y eso no era una
 * simplificación: era una **adaptación a duck-server**. El namespace Iceberg lleva
 * punto (`main.default`), así que la FQN completa tendría cuatro niveles
 * (`lake.main.default.diets`) y DuckDB no la parsea. Se manda el nombre pelado y
 * **duck-server lo resuelve con su propio AST** (M2c).
 *
 * Spark no tiene ese resolutor: recibe `FROM diets` y responde
 * `UnresolvedRelation [diets]`. Medido el 2026-08-10 con la query de un usuario.
 *
 * ⇒ La cualificación pasa a depender del MOTOR:
 *
 *   · `duckdb` — como siempre: nombre pelado, lo resuelve duck-server.
 *   · `spark`  — se emite un **CTE de alias** al FQN LÓGICO:
 *
 *         WITH `diets` AS (SELECT * FROM main.default.`diets`)
 *         SELECT * FROM diets LIMIT 10
 *
 * ⭐ **Por qué un CTE y no sustituir el texto**: M2c quitó la sustitución porque
 * reescribía el nombre **también dentro de los literales** —`SELECT 'ventas' FROM
 * ventas` devolvía la FQN física en el literal; no fallaba, MENTÍA—. Un CTE es una
 * relación con nombre, no un reemplazo de cadena: los literales quedan intactos.
 * Y reusa `mergeViewCtes`, que ya existe para las vistas.
 *
 * ⭐ **Y el CTE apunta al nombre LÓGICO, no a `ds_<uuid>`**, porque desde hoy es la
 * CARA quien resuelve nombres (patrón Unity Catalog, `lib/governance/catalog-names.ts`).
 * Sin eso habría que meter aquí el nombre físico y volveríamos a tener la
 * traducción repartida en dos sitios.
 *
 * ⛔ **C1 (2026-08-11) · y aquí estaba el defecto D1.** Este bloque sólo arregló el CTE
 * de la TABLA BASE. El de una **VISTA** y el de una **relación inline** seguían citando
 * con comillas dobles —el citador de DuckDB— también con `dialect:'spark'`, y como
 * `doubleQuotedIdentifiers=false`, `WITH "v" AS (…)` es **ParseException**: toda query
 * del editor que tocara una vista o `information_schema` moría. Ahora los tres pasan
 * por el citador ÚNICO de `ident.ts`.
 */

export function buildDuckReadPlan(
  selectBody: string,
  catalog: Map<string, DuckCatalogEntry>,
  opts?: {
    dialect?: PlanDialect;
    /** ⭐ P·5·b·2·b · el namespace de RESOLUCIÓN de la sesión del inquilino. Las tablas
     *  que vivan ahí no necesitan CTE: su nombre pelado ya resuelve. Ausente = no se
     *  salta ninguno (el comportamiento de siempre). */
    sessionNamespace?: string;
    /**
     * ⭐⭐ C·5 · Relaciones que viven en la SESIÓN DEL MOTOR y no en el Warehouse
     * —hoy sólo la vista JDBC temporal de una copia—, **declaradas fuera de banda**
     * por quien ya las creó y ya las autorizó.
     *
     * ⚠️ Es el mismo patrón que `writeTarget`: un hecho que el plan no puede deducir
     * del texto y que por tanto se DECLARA en vez de adivinarse. Sin esto el plan
     * marca la vista como `missingToken` —y tiene razón, no está en el catálogo—, así
     * que la copia no podría escribir lo que acaba de leer.
     *
     * ⛔ Y no abre nada: estos nombres **no se resuelven ni se reescriben**, se dejan
     * pasar tal cual para que los resuelva el motor. Uno que no exista en la sesión
     * falla en Spark, no aquí. Los objetos del Warehouse siguen pasando por la misma
     * regla de siempre.
     */
    fuentesDeMotor?: readonly string[];
  },
): DuckPlanResult {
  const dialect: PlanDialect = opts?.dialect ?? 'duckdb';
  const sessionNamespace = opts?.sessionNamespace?.trim() || '';
  const fuentesDeMotor = new Set((opts?.fuentesDeMotor ?? []).map((f: string) => f.toLowerCase()));
  const ctes: string[] = [];               // CTEs de vista, orden topológico
  const emitted = new Set<string>();        // vistas ya convertidas en CTE
  const overlay: SchemaColumn[] = [];
  const seenCols = new Set<string>();
  let workspaceId: string | null = null;
  // Las bases REALES que el plan leerá (incluidas las de dentro de las vistas).
  const baseTables: DuckBaseTable[] = [];
  const seenBases = new Set<string>();
  /** Token inexistente hallado dentro del cuerpo de una vista (se propaga arriba). */
  let nestedMissing: string | null = null;
  // M5 · N3 — el motivo específico también se propaga desde DENTRO del cuerpo de una
  // vista: una vista sobre una tabla sin materializar no es «una vista rota», es una
  // tabla sin datos, y decir lo primero mandaría al usuario a arreglar lo que no es.
  let nestedUnreadable: string | null = null;

  const addOverlay = (schema?: SchemaColumn[]) => {
    for (const c of schema ?? []) {
      if (c?.name && !seenCols.has(c.name)) { seenCols.add(c.name); overlay.push(c); }
    }
  };

  // Cualifica un fragmento (query exterior o cuerpo de vista): bases → FQN in
  // place; vistas → CTE antepuesta (recursivo). Devuelve el SQL o un error.
  // M4 · índice por id: lo que necesita la resolución DEFINER, que ata a `dataset_id`
  // y no a un nombre. Se construye una vez sobre las MISMAS entradas del catálogo.
  const porId = new Map<string, DuckCatalogEntry>();
  for (const e of catalog.values()) if (!porId.has(e.id)) porId.set(e.id, e);

  const qualifyFragment = (
    fragment: string,
    path: string[],
    /** ⭐ M4 · DEFINER. Cuando se expande el cuerpo de una VISTA, sus referencias se
     *  resuelven con las ataduras que se fijaron al crearla — NO re-resolviendo el
     *  nombre contra el catálogo de quien consulta.
     *
     *  Medido el 2026-08-01: hay dos `bronze_customers` (99.441 filas y 30), y el
     *  nombre pelado resuelve al que se actualizó más tarde. Una vista atada no se
     *  entera de ese desempate; una sin atar cambia de significado sin que nadie la
     *  toque. `null` = vista anterior a M4: se resuelve como antes. */
    bindings?: Record<string, string> | null,
  ): { sql?: string; error?: string; missingToken?: string; unreadableToken?: string } => {
    const collapsed = rewriteDottedFromRefs(fragment, dialect);
    const innerCtes = extractCteNames(collapsed);
    const scan = scanTableRefs(collapsed);
    // H5 · una FUNCIÓN DE TABLA en posición de tabla no es una tabla del Warehouse,
    // así que la tenencia no la cubre: `read_parquet('s3://…')` leería el object
    // store con la llave compartida por una query que la puerta daba por buena.
    // Lista blanca (generadores puros) — todo lo demás se niega sin enumerarlo.
    const prohibida = scan.functions.find(f => !ALLOWED_TABLE_FUNCTIONS.has(f.toLowerCase()));
    if (prohibida) {
      return {
        error: `Table function "${prohibida}()" is not allowed here — the SQL Editor reads the Warehouse, not the object store.`,
      };
    }
    const tokens = scan.names.filter(t => !innerCtes.has(t.toLowerCase()));
    let out = collapsed;
    for (const token of tokens) {
      const atado = bindings?.[token.toLowerCase()];
      // ⭐⭐⭐ N·5 · aquí había un `catalog.get(token.toLowerCase())` a pelo, y eso
      // significaba que **el régimen de coordenada era inerte en la LECTURA**: la clave
      // cualificada del catálogo nunca se probaba y `NS_COORDENADA` sólo gobernaba la
      // escritura. Con dos tablas homónimas, el token cualificado no casaba con nada y
      // resolvía —o no— por donde tocara. Ahora pasa por la MISMA regla que el resto.
      const entry = atado ? porId.get(atado) : (resolverPorCoordenada(catalog, token) ?? undefined);
      if (atado && !entry) {
        // La vista apunta a un objeto que este principal no ve.
        //
        // ⭐ M5 · N3 · POR QUÉ LA ELEVACIÓN DE DEFINER SIGUE SIN ACTIVARSE, y ahora
        // con el motivo medido. Elevar significa «leer a través de la vista algo que
        // no puedes leer directamente». Tras N2 la visibilidad es el workspace, así
        // que este caso sólo se da si la atadura apunta a **otro workspace** — y eso
        // no es un privilegio que elevar, es tenencia: debe seguir fallando. Lo único
        // que hoy niega una lectura DENTRO del workspace es que el objeto no esté
        // materializado (N3), y ninguna elevación conjura datos que no existen.
        //
        // O sea: la elevación no está inerte por falta de trabajo, sino porque **no
        // hay ningún caso al que aplicarla** mientras no existan grants por objeto.
        // El día que los haya, entra como una condición en `puedeLeer` y esta rama es
        // donde se nota. Fingirla antes sería abrir un agujero para nadie.
        return {
          error: `Esta vista está atada a una tabla que no está en tu Warehouse (${atado}). ` +
            'Su dueño la creó sobre un objeto que tú no ves.',
          missingToken: token,
        };
      }
      if (!entry && fuentesDeMotor.has(token.toLowerCase())) {
        // ⭐ C·5 · declarada como relación de la SESIÓN DEL MOTOR: se deja INTACTA.
        // No se cualifica ni se envuelve en CTE — el motor ya sabe qué es.
        //
        // ⚠️ `continue`, no `return`: esto va DENTRO del bucle de tokens, y devolver
        // aquí abortaría la cualificación de toda la sentencia — incluido el destino
        // del `INSERT`, que sí hay que resolver.
        continue;
      }
      if (!entry) {
        return { error: `Table or view "${token}" not found in your Warehouse.`, missingToken: token };
      }
      // ⭐ M5 · N3 — VER no es LEER. La entrada está en el catálogo porque el
      // principal la ve (BROWSE); si no es legible, el rechazo se da AQUÍ y con su
      // motivo. Antes se le construía una FQN con el namespace por defecto y el
      // motor contestaba con una identidad física que el usuario nunca escribió
      // —«Table with name ds_b60865d3… does not exist! Did you mean "ds_51685d44…"?»,
      // medido en vivo—, filtrando de paso los ids físicos de otros objetos.
      if (entry.legible === false) {
        return {
          error: `"${token}" ${entry.motivoNoLegible ?? 'no se puede leer.'}`,
          unreadableToken: token,
        };
      }
      // M5 · N5 — una relación de metadata entra como CTE con su cuerpo literal. No
      // recursa (no referencia nada) y no aporta tabla base: es dato ya autorizado
      // por Index, no una identidad física que gobernar.
      if (entry.inlineSql) {
        const key = token.toLowerCase();
        if (!emitted.has(key)) {
          // ⭐ C1 · citado por DIALECTO. Con comillas dobles esto era ParseException en
          // Spark, y era el camino de TODA query que tocara `information_schema`.
          ctes.push(`${qIdent(token, dialect)} AS (
${entry.inlineSql}
)`);
          emitted.add(key);
        }
        continue;
      }
      if (entry.viewSql) {
        const err = expandView(token, entry, path);
        // Un nombre inexistente DENTRO del cuerpo de una vista sigue siendo un
        // nombre inexistente: se propaga el motivo específico, no se degrada.
        if (err) return { error: err, ...(nestedMissing ? { missingToken: nestedMissing } : {}), ...(nestedUnreadable ? { unreadableToken: nestedUnreadable } : {}) };
        // token intacto → resuelve a la CTE homónima.
      } else {
        const fqn = datasetFqn(CATALOG_ALIAS, entry.iceberg_namespace ?? null, entry.id);
        // ⭐ M2c · AQUÍ YA NO SE SUSTITUYE TEXTO.
        //
        // Esta línea era `out = replaceTableToken(out, token, fqn)`, y reescribía el
        // nombre de tabla **también dentro de las cadenas literales**: una query como
        // `SELECT 'ventas' AS s FROM ventas` devolvía la FQN física en el literal.
        // No fallaba: mentía. Verificado en producción el 2026-07-31.
        //
        // La resolución la hace ahora el AST del motor, que no puede cometerlo — un
        // literal es un nodo distinto de una referencia a tabla. Lo que SÍ sigue
        // pasando aquí es el DESCUBRIMIENTO: qué tablas toca la query, que Node
        // necesita saber ANTES de enviar para autorizarlas. Esa es la razón de que
        // `sql-parse.ts` sobreviva; ver el plan de milestones §M2c.
        // ⭐ SPARK · el alias por CTE (ver `PlanDialect` arriba). El nombre del CTE
        // es el token TAL COMO lo escribió el usuario, así que su `FROM diets`
        // sigue resolviendo; el cuerpo lleva la coordenada completa, que es lo que
        // Spark necesita y lo único que le faltaba.
        //
        // ⚠️ No hay recursión posible: el cuerpo cita el FQN con namespace y los
        // CTE no se pueden cualificar, así que `main.default.diets` sólo puede
        // resolver a la tabla del catálogo, nunca al CTE homónimo.
        if (dialect === 'spark') {
          const key = token.toLowerCase();
          const ns = namespaceFromRow(entry);

          // ⭐⭐ P·5·b·2·b · EL PRÓLOGO SÓLO DONDE HACE FALTA.
          //
          // Desde P·5·b la sesión nace con el namespace de RESOLUCIÓN del inquilino
          // (B9 lo probó; `p5b2-gate…` lo hizo por workspace). Para una tabla que vive
          // **en ese mismo namespace**, el nombre pelado ya resuelve solo: el CTE
          // sobra, y no era gratis — su forma homónima del destino fue lo que hizo
          // **imposible el único rodeo seguro del corruptor del `DELETE`** (P·6), y el
          // origen de tres de los seis fallos de dialecto de la semana.
          //
          // ⚠️ **La condición es POR TABLA, no global, y eso es lo que la hace segura.**
          // `rewriteDottedFromRefs` colapsa TODA coordenada al último segmento, así que
          // una tabla de OTRO namespace, sin su CTE, resolvería contra el de la sesión
          // — la tabla equivocada, en silencio. Manteniendo el CTE exactamente para las
          // que difieren, cada referencia sigue apuntando donde debe.
          //
          // ⚠️ Y sin `sessionNamespace` NO se salta nada: el default seguro es el
          // comportamiento de siempre. Una optimización que se activa por ausencia de
          // dato es la forma más silenciosa de romper algo.
          // ⚠️⚠️ N·5 · **Y sólo con el token PELADO.** Desde que la coordenada deja de
          // colapsarse, un token cualificado llega aquí entero (`main.default.diets`).
          // Saltarse su CTE dejaría en el SQL un `` FROM `main.default.diets` `` sin
          // nada que lo defina, y Spark buscaría una tabla llamada literalmente así en
          // el namespace de la sesión: no existe ⇒ la query fallaría. El atajo sólo es
          // válido para el nombre corto, que es el caso que motivó el atajo.
          const resuelveSola = !!sessionNamespace && ns === sessionNamespace && !token.includes('.');

          if (!resuelveSola && !emitted.has(key)) {
            // ⭐⭐ N·5 · el CUERPO lleva el nombre LÓGICO de la tabla, no el token.
            //
            // Era `${ns}.${qIdent(token)}`, y con un token cualificado producía
            // `main.default.`main.default.diets`` — la coordenada DUPLICADA. Vinculaba
            // bien y emitía mal, que es la peor de las dos: el `baseTables` decía la
            // tabla correcta mientras el SQL apuntaba a una que no existe.
            //
            // El nombre físico para Spark es el LÓGICO (la cara traduce lógico→físico),
            // y de la coordenada ya se encarga `ns`. Así que el cuerpo necesita el
            // último segmento y nada más; el alias sigue siendo el token entero, que es
            // lo que hace que la referencia del usuario case.
            const nombreLogico = token.split('.').pop() || token;
            ctes.push(
              `${qIdent(token, 'spark')} AS (SELECT * FROM ${ns}.${qIdent(nombreLogico, 'spark')})`,
            );
            emitted.add(key);
          }
        }
        addOverlay(entry.schema);
        workspaceId = workspaceId ?? entry.workspace_id ?? null;
        // Se registra la base AQUÍ —dentro de la traversal que produce el SQL— para
        // que el binding de gobernanza y lo que ejecuta el motor no puedan divergir.
        if (!seenBases.has(entry.id)) {
          seenBases.add(entry.id);
          baseTables.push({
            token,
            datasetId: entry.id,
            workspaceId: entry.workspace_id ?? null,
            namespace: entry.iceberg_namespace ?? null,
            schema: entry.schema,
            fqn,
          });
        }
      }
    }
    return { sql: out };
  };

  // Expande una vista a su CTE (tras resolver sus dependencias). Devuelve un
  // mensaje de error o null.
  const expandView = (token: string, entry: DuckCatalogEntry, path: string[]): string | null => {
    const key = token.toLowerCase();
    if (emitted.has(key)) return null;
    if (path.includes(key)) return `View "${token}" has a cyclic definition.`;
    if (path.length >= MAX_VIEW_DEPTH) return `View nesting too deep (> ${MAX_VIEW_DEPTH}) at "${token}".`;
    const r = qualifyFragment(entry.viewSql ?? '', [...path, key], entry.viewBindings ?? null);
    if (r.error) {
      nestedMissing = r.missingToken ?? null;
      nestedUnreadable = r.unreadableToken ?? null;
      return r.error;
    }
    // La CTE va DESPUÉS de sus dependencias (ya empujadas por la recursión).
    // ⭐ C1 · citado por DIALECTO — ver `ident.ts`. Éste era el otro D1.
    ctes.push(`${qIdent(token, dialect)} AS (\n${r.sql}\n)`);
    emitted.add(key);
    return null;
  };

  const top = qualifyFragment(selectBody, []);
  if (top.error) {
    // Los tres motivos NO se colapsan: «no existe», «existe y no se puede leer» y
    // «el plan falló» piden acciones distintas del usuario. Es la misma regla que
    // M6 aplicó a los gates de los verbos.
    if (top.unreadableToken) {
      return { ok: false, error: top.error, unreadableToken: top.unreadableToken };
    }
    return top.missingToken
      ? { ok: false, error: top.error, missingToken: top.missingToken }
      : { ok: false, error: top.error };
  }

  return {
    ok: true,
    plan: {
      sql: mergeViewCtes(ctes, top.sql ?? selectBody),
      overlaySchema: overlay,
      workspaceId,
      baseTables,
      hasViews: ctes.length > 0,
    },
  };
}

/**
 * Normaliza un prefijo EXPLAIN del usuario al que entiende DuckDB. DuckDB soporta
 * `EXPLAIN` y `EXPLAIN ANALYZE`; NO las opciones PG (`(FORMAT ...)`, `VERBOSE`).
 * Preservamos ANALYZE (ejecuta, pero en modo lectura es seguro) y descartamos lo
 * PG-específico → el usuario ve el plan REAL sobre Iceberg, no el falso sobre
 * JSONB.
 */
export function duckExplainPrefix(userPrefix: string): string {
  return /\bANALYZE\b/i.test(userPrefix) ? 'EXPLAIN ANALYZE' : 'EXPLAIN';
}
