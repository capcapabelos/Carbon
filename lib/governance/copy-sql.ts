// ═══════════════════════════════════════════════════════════════════
// lib/governance/copy-sql.ts
//
// ⭐⭐ C·5 · LA GRAMÁTICA DE LA COPIA — traer una tabla de fuera, en una sentencia.
//
//   CREATE TABLE ventas_2026 AS SELECT * FROM pg_ventas.public.ventas
//   CREATE TABLE ventas_2026 AS SELECT * FROM pg_ventas.public.ventas WHERE anio > 2025
//
// ── ⚠️⚠️ ESTA FORMA ES AMBIGUA, Y ES LA MISMA TRAMPA DE C·4 ─────────
//
// `CREATE TABLE dst AS SELECT * FROM main.default.t` es un **CTAS del warehouse**, y es
// legítimo. Interceptar por sintaxis se lo quitaría, y el fallo aparecería lejos de aquí
// —en una pantalla que dejó de copiar tablas internas—, no en este fichero.
//
// ⇒ Igual que C·4: **la desambiguación es de EXISTENCIA**. Aquí sólo se extrae la forma;
// decide el ejecutor mirando si hay una conexión que se llame así, y si no la hay
// devuelve `noEsConexion` y el flujo SIGUE. Este carril tampoco puede `return` en el caso
// negativo.
//
// ── ⛔ POR QUÉ ESTO NO ES UN CTAS QUE SE REENVÍA ────────────────────
//
// El CTAS **no existe** en el conector Iceberg de Gravitino (`apache/gravitino#10750`).
// La puerta lo DESCOMPONE en `CREATE TABLE` + carga. Que el usuario escriba una sentencia
// y por debajo sean dos es justo lo que hace la puerta: si esto se reenviara tal cual,
// fallaría en el motor con un error que no dice nada.
//
// ── ⭐ EL SITIO QUE SE DEJA PARA EL INCREMENTAL (approach §7) ────────
//
// El `WHERE` se parsea y se conserva **aunque hoy la copia siempre sea completa**. No es
// código muerto por gusto: es la diferencia entre añadir CDC y reescribir la copia. Las
// otras dos reservas del §7 (poder ser `MERGE`, dejar rastro reanudable) viven en el
// ejecutor, no en la gramática.
//
// Módulo **puro**: parsea y decide. Toda la I/O vive fuera.
// ═══════════════════════════════════════════════════════════════════

/** Un identificador SQL pelado o entrecomillado. */
const IDENT = String.raw`(?:[A-Za-z_][A-Za-z0-9_]*|\`[^\`]+\`|"[^"]+")`;

const desnudar = (s: string): string => s.trim().replace(/^[`"]|[`"]$/g, '');

export interface CopiaDeConexion {
  tipo: 'copy-from-connection';
  /** El nombre de la tabla que va a nacer en el warehouse. */
  destino: string;
  /** `CREATE TABLE IF NOT EXISTS` — no es un error que ya esté. */
  siNoExiste: boolean;
  /** El nombre que **PODRÍA** ser una conexión. Comprobarlo es I/O. */
  conexion: string;
  esquemaOrigen: string;
  tablaOrigen: string;
  /**
   * ⭐ La condición del origen, tal cual la escribió el usuario. Hoy la copia es completa
   * y esto casi nunca viene; se conserva porque es el sitio del incremental (§7).
   */
  donde?: string;
  /**
   * ⛔⛔ La proyección, **sin validar todavía**, y ése es el punto.
   *
   * La copia sólo admite `SELECT *`. Pero rechazar aquí una lista de columnas le quitaría
   * `CREATE TABLE t AS SELECT id FROM main.default.x` al warehouse, que es un CTAS
   * legítimo con exactamente esta forma. ⇒ el parser **no juzga la proyección**: la
   * entrega, y el ejecutor la valida **DESPUÉS** de confirmar que la conexión existe.
   *
   * Es la misma regla que hace que este carril no pueda `return` en el caso negativo.
   */
  proyeccion: string;
  /**
   * ⭐⭐ `CREATE TABLE … LIKE <conexión>.<esquema>.<tabla>` — **sólo la estructura**.
   *
   * Es el caso «metadata-only»: la tabla nace con el esquema del origen y **no se copia
   * ni una fila**. Sale casi gratis del diseño de C·5, porque el esquema ya se obtiene
   * del motor **antes** de crear nada: esto es quitarle el paso de carga.
   *
   * ⭐ Y no necesita un catálogo federado temporal que crear y borrar después —el flujo
   * canónico de Databricks—: aquí la conexión ya es un securable, así que el origen se
   * nombra directamente.
   */
  soloEstructura: boolean;
}

export interface ErrorDeCopia {
  motivo: string;
}

export function esErrorDeCopia(r: CopiaDeConexion | ErrorDeCopia): r is ErrorDeCopia {
  return (r as ErrorDeCopia).motivo !== undefined;
}

/**
 * ⭐⭐ ¿Podría ser una copia desde una conexión?
 *
 * `null` = **ni siquiera tiene la forma**, y el flujo sigue sin haber pagado nada.
 * Un objeto = tiene la forma; **que la conexión exista lo decide el ejecutor**, y de ahí
 * el nombre de la función.
 *
 * ⚠️ Se exige que el origen tenga **TRES segmentos**. Con dos (`esquema.tabla`) sería
 * indistinguible de un CTAS interno, y con uno tampoco tiene forma. Ése es el filtro que
 * hace barata la desambiguación: sin tres segmentos ni se consulta la base.
 */
export function puedeSerCopia(sql: string): CopiaDeConexion | null {
  const limpio = sql.trim().replace(/;\s*$/, '').replace(/\s+/g, ' ');

  const m = new RegExp(
    `^CREATE\\s+TABLE\\s+(?:(IF\\s+NOT\\s+EXISTS)\\s+)?(${IDENT})\\s+AS\\s+` +
      `SELECT\\s+(.+?)\\s+FROM\\s+(${IDENT})\\.(${IDENT})\\.(${IDENT})\\s*(?:WHERE\\s+(.+))?$`,
    'i',
  ).exec(limpio);
  if (m) {
    const donde = m[7]?.trim();
    return {
      tipo: 'copy-from-connection',
      destino: desnudar(m[2]!),
      siNoExiste: Boolean(m[1]),
      conexion: desnudar(m[4]!),
      esquemaOrigen: desnudar(m[5]!),
      tablaOrigen: desnudar(m[6]!),
      proyeccion: m[3]!.trim(),
      soloEstructura: false,
      ...(donde ? { donde } : {}),
    };
  }

  // ── `CREATE TABLE … LIKE <conexión>.<esquema>.<tabla>` — SÓLO la estructura ──
  //
  // ⚠️ MISMA AMBIGÜEDAD, MISMA REGLA: `CREATE TABLE x LIKE main.default.t` es una forma
  // legítima del warehouse. Aquí sólo se extrae la forma; decide el ejecutor mirando si
  // existe una conexión con ese nombre.
  const l = new RegExp(
    `^CREATE\\s+TABLE\\s+(?:(IF\\s+NOT\\s+EXISTS)\\s+)?(${IDENT})\\s+LIKE\\s+` +
      `(${IDENT})\\.(${IDENT})\\.(${IDENT})$`,
    'i',
  ).exec(limpio);
  if (!l) return null;
  return {
    tipo: 'copy-from-connection',
    destino: desnudar(l[2]!),
    siNoExiste: Boolean(l[1]),
    conexion: desnudar(l[3]!),
    esquemaOrigen: desnudar(l[4]!),
    tablaOrigen: desnudar(l[5]!),
    // No hay proyección que juzgar: `LIKE` no lleva `SELECT`.
    proyeccion: '*',
    soloEstructura: true,
  };
}

/**
 * ⛔ La proyección, validada — **la llama el EJECUTOR**, ya sabiendo que la conexión
 * existe. Devuelve el motivo, o `null` si es admisible.
 *
 * Una lista de columnas se rechaza **con motivo** en vez de ignorarse: aceptarla y
 * copiarlo todo dejaría al usuario creyendo que proyectó en el origen — la misma clase de
 * fallo que aceptar un `password` desconocido en C·2.
 */
export function motivoDeProyeccion(proyeccion: string): string | null {
  if (proyeccion === '*') return null;
  return (
    `la copia sólo admite \`SELECT *\` por ahora, y «${proyeccion.slice(0, 60)}» no lo es. ` +
    'Copia la tabla entera y proyecta después sobre el destino: aceptar una lista de ' +
    'columnas y copiarlas todas te dejaría creyendo que se proyectó en el origen.'
  );
}

/** Lo que el autocompletado ofrece de esta gramática. */
export const FORMAS_DE_COPIA: string[] = ['CREATE TABLE', 'AS SELECT', 'LIKE', 'FROM', 'WHERE'];
