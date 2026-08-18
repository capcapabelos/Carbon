// ═══════════════════════════════════════════════════════════════════
// lib/governance/privilege.ts
//
// C3 · El VOCABULARIO de privilegios y la cadena de roles del Index Catalog.
// Calcado del modelo de Apache Polaris — ver docs/architecture/index-catalog-sota.md §6·C3.
//
// ── ⚠️ LA ADVERTENCIA QUE VA PRIMERO ───────────────────────────────
//   «C3 sin C5 es decoración.»
// Ampliar el modelo sin mover el punto de aplicación no compra nada: pasar de 3
// privilegios a 40 en una capa que no impide nada produce 40 declaraciones que no
// impiden nada. Este módulo **resuelve**, no aplica. Quien aplique será la cara
// Iceberg REST (N·3a) y el motor Cedar. Hasta entonces esto es INERTE por diseño,
// y decirlo aquí evita confundir «modelado» con «gobernado».
//
// ── LA CADENA, y por qué son dos niveles y no uno ──────────────────
//
//   principal ──▶ principal role ──▶ catalog role ──▶ grant(privilegio, securable)
//    (persona,      (equipo,           (paquete de
//     servicio,      función)           permisos)
//     agente)
//
// Las dos relaciones son N:M. El nivel de en medio es lo que resuelve el problema
// que nuestra matriz 3×6 no podía expresar: *«este equipo lee el schema entero
// salvo dos tablas»*. Con un solo nivel habría que repetir el paquete de permisos
// por cada equipo; con dos, el paquete se define una vez y se presta.
//
// ── HERENCIA ───────────────────────────────────────────────────────
// Un grant sobre un contenedor rige sobre todo lo que contiene: workspace →
// catalog → schema → dataset. Es la MISMA jerarquía que resuelve C1 (políticas) y
// sobre la que C2 agrupa el uso. Que los tres pilares compartan eje no es
// elegancia: es lo que permite cruzar «qué se usó», «bajo qué política» y «con
// qué permiso» con un `JOIN` en vez de con una tabla de traducción.
//
// Módulo PURO: sin I/O. La carga vive en `privilege-queries.ts`.
// ═══════════════════════════════════════════════════════════════════

import { SECURABLE_HIERARCHY, SECURABLE_KINDS, type SecurableKind, type SecurableRef } from './policy';

// ── El principal ───────────────────────────────────────────────────

/** Quién pide. Mismo vocabulario que `actor_kind` en C2, a propósito: lo que
 *  autoriza y lo que se registra tienen que poder cruzarse. */
export type PrincipalKind = 'user' | 'service' | 'agent' | 'job';

export interface PrincipalRef {
  kind: PrincipalKind;
  id: string;
}

// ── El vocabulario ─────────────────────────────────────────────────

/**
 * Los privilegios, adaptados de Polaris a nuestros cuatro securables.
 *
 * Tres desviaciones deliberadas respecto del original, y las tres por el modelo,
 * no por gusto:
 *
 *  1. **`WORKSPACE_*` no existe en Polaris.** Nosotros tenemos un nivel por
 *     encima del catálogo —el inquilino— y sin privilegios ahí no habría dónde
 *     colgar «administrador del workspace».
 *  2. **`SCHEMA_*` en vez de `NAMESPACE_*`.** Mismo concepto, el nombre que usa
 *     nuestro modelo de objetos. El namespace físico es otra cosa y ya nos costó
 *     una fase separarlos.
 *  3. **`TABLE_*` y `VIEW_*` conviven sobre el securable `dataset`**, porque
 *     nuestra tabla `datasets` es la unión Table ∪ View. El discriminante es
 *     `view_definition`, no el tipo de securable.
 */
export type Privilege =
  // ── workspace (nuestro, no de Polaris)
  | 'WORKSPACE_MANAGE_ACCESS'
  | 'WORKSPACE_MANAGE_CONTENT'
  | 'WORKSPACE_READ_PROPERTIES'
  | 'WORKSPACE_WRITE_PROPERTIES'
  // ── travesía (G·6) — el prerrequisito para llegar a lo de dentro
  | 'CATALOG_USE'
  | 'SCHEMA_USE'

  // ── C·1 · LA CONEXIÓN a un sistema externo ────────────────────────
  // Tres, y se queda corto a propósito: cada entrada es una decisión sobre qué puede
  // hacer alguien. Es el mismo recorte que Databricks (`USE CONNECTION` /
  // `CREATE CONNECTION`) más el de administrar su acceso, que aquí ya existe como eje.
  | 'CONNECTION_USE'
  | 'CONNECTION_CREATE'
  | 'CONNECTION_MANAGE_ACCESS'

  // ── ⭐⭐ FD·1 · LA BASE FORÁNEA ────────────────────────────────────
  // Dos, y siguen el corte de Databricks al pie de la letra: `CREATE FOREIGN CATALOG` se
  // concede **sobre la conexión** (quien deja montar un espejo de una base es el dueño de
  // esa conexión, no quien administra el inquilino), y administrar su acceso es su propio
  // eje — igual que en la conexión, y por el mismo motivo.
  | 'FOREIGN_DATABASE_CREATE'
  | 'FOREIGN_DATABASE_MANAGE_ACCESS'
  // ── catalog
  | 'CATALOG_MANAGE_ACCESS'
  | 'CATALOG_MANAGE_CONTENT'
  | 'CATALOG_MANAGE_METADATA'
  | 'CATALOG_READ_PROPERTIES'
  | 'CATALOG_WRITE_PROPERTIES'
  | 'CATALOG_ATTACH_POLICY'
  | 'CATALOG_DETACH_POLICY'
  // ── schema (namespace)
  | 'SCHEMA_CREATE'
  | 'SCHEMA_DROP'
  | 'SCHEMA_LIST'
  | 'SCHEMA_READ_PROPERTIES'
  | 'SCHEMA_WRITE_PROPERTIES'
  | 'SCHEMA_FULL_METADATA'
  | 'SCHEMA_ATTACH_POLICY'
  | 'SCHEMA_DETACH_POLICY'
  // ── table
  | 'TABLE_CREATE'
  | 'TABLE_DROP'
  | 'TABLE_LIST'
  | 'TABLE_READ_PROPERTIES'
  | 'TABLE_WRITE_PROPERTIES'
  | 'TABLE_READ_DATA'
  | 'TABLE_WRITE_DATA'
  | 'TABLE_FULL_METADATA'
  | 'TABLE_ATTACH_POLICY'
  | 'TABLE_DETACH_POLICY'
  // ── view
  | 'VIEW_CREATE'
  | 'VIEW_DROP'
  | 'VIEW_LIST'
  | 'VIEW_READ_PROPERTIES'
  | 'VIEW_WRITE_PROPERTIES'
  | 'VIEW_FULL_METADATA'
  // ── policy (la entidad de C1)
  | 'POLICY_CREATE'
  | 'POLICY_READ'
  | 'POLICY_WRITE'
  | 'POLICY_LIST'
  | 'POLICY_DROP'
  | 'POLICY_FULL_METADATA'
  // ── ⭐ propiedad (G·5) — ver el bloque largo sobre `OWNERSHIP` más abajo
  | 'OWNERSHIP';

interface PrivilegeSpec {
  /** Dónde tiene sentido CONCEDERLO. Un grant fuera de esta lista se rechaza. */
  grantableOn: readonly SecurableKind[];
  /** Privilegios que este subsume. Se expande transitivamente al resolver. */
  implies?: readonly Privilege[];
}

/**
 * Los cuatro niveles de la cadena de DATOS, para los privilegios concedibles en
 * cualquiera de ellos.
 *
 * ⚠️ C·1 · **No incluye los securables laterales**, y es a propósito: `TABLE_READ_DATA`
 * sobre una conexión no significa nada. Sólo `OWNERSHIP` se concede sobre todo el
 * vocabulario — ver su entrada.
 */
const ANY = SECURABLE_HIERARCHY;
const CONTAINERS = ['workspace', 'catalog', 'schema'] as const;

export const PRIVILEGES: Record<Privilege, PrivilegeSpec> = {
  // ⭐ Los agregados son la parte que más se usa y la que más se equivoca al
  // copiarla: `*_FULL_METADATA` NO da acceso al DATO. Leer la metadata de una
  // tabla y leer sus filas son permisos distintos, y fundirlos es cómo se
  // filtran datos por accidente.
  // Quien administra el acceso tiene que poder VER sobre qué concede: sin travesía
  // estaría repartiendo permisos sobre objetos que él mismo no puede alcanzar.
  WORKSPACE_MANAGE_ACCESS: { grantableOn: ['workspace'], implies: ['CATALOG_USE', 'SCHEMA_USE'] },
  WORKSPACE_MANAGE_CONTENT: {
    grantableOn: ['workspace'],
    // ⭐ C·1 · incluye `CONNECTION_USE`: quien gobierna el contenido del inquilino puede
    // usar sus conexiones. Es seguro pese a que `implies` sea ciego al nivel, porque
    // `WORKSPACE_MANAGE_CONTENT` **sólo se concede sobre el workspace** y la cadena de una
    // conexión es `[workspace, connection]` — un grant sobre un catálogo nunca aparece ahí.
    //
    // ⚠️ Y NO implica `CONNECTION_CREATE` ni `CONNECTION_MANAGE_ACCESS`: crear una conexión
    // es traer un sistema externo al inquilino, y repartir su acceso es repartir una
    // credencial. Administrar contenido no debería dar ninguna de las dos por herencia.
    implies: ['CATALOG_MANAGE_CONTENT', 'CATALOG_MANAGE_METADATA', 'CONNECTION_USE'],
  },
  WORKSPACE_READ_PROPERTIES: { grantableOn: ['workspace'] },
  WORKSPACE_WRITE_PROPERTIES: { grantableOn: ['workspace'] },

  // ═══════════════════════════════════════════════════════════════
  // ⭐⭐⭐ G·6 · LA TRAVESÍA — el prerrequisito, no un permiso más
  //
  // `CATALOG_USE` y `SCHEMA_USE` no conceden nada por sí solos: son la condición para
  // que un grant de más abajo llegue a ejercerse. Es el modelo de Databricks UC
  // (`USE CATALOG` / `USE SCHEMA`) y de Snowflake (`USAGE`), y lo adoptamos por una
  // razón operativa, no por parecernos a ellos:
  //
  //   ⇒ **un solo `REVOKE SCHEMA_USE` corta el acceso a todo lo que hay dentro.**
  //     Sin travesía, retirar el acceso a un schema obliga a revocar tabla por tabla, y
  //     la que se olvide sigue abierta sin que nadie lo note.
  //
  // ⚠️ Se conceden en el CONTENEDOR o por encima, nunca en el objeto: «atravesar una
  //    tabla» no significa nada.
  // ═══════════════════════════════════════════════════════════════
  CATALOG_USE: { grantableOn: ['workspace', 'catalog'] },

  // ═══════════════════════════════════════════════════════════════
  // ⭐⭐ C·1 · LA CONEXIÓN — un securable, no una cadena en un DDL
  //
  // `CREATE TABLE … USING JDBC OPTIONS (password '…')` mete el secreto en el TEXTO de una
  // sentencia: no se puede revocar, ni auditar, ni conceder a un rol. Por eso Databricks
  // lo sustituyó por objetos con privilegios propios, y por eso aquí la conexión entra en
  // el mismo plano que todo lo demás.
  //
  // ⚠️ `CONNECTION_USE` **no entrega la credencial**: habilita a pedirla. Quien la emite,
  // con TTL y ámbito, es la cara (C·3). Un privilegio que devolviera un secreto sería un
  // secreto con la vida del grant.
  // ═══════════════════════════════════════════════════════════════
  CONNECTION_USE: { grantableOn: ['workspace', 'connection'] },

  // ═══════════════════════════════════════════════════════════════
  // ⭐⭐ FD·1 · LA BASE FORÁNEA
  //
  // `FOREIGN_DATABASE_CREATE` se concede **sobre la CONEXIÓN**, no sobre el workspace, y
  // es el corte de Databricks tal cual (`CREATE FOREIGN CATALOG` cuelga de la connection):
  // montar el espejo de una base es una decisión sobre **ese origen concreto**, y quien la
  // toma es quien lo administra — no quien administra el inquilino entero.
  //
  // ⚠️ Y NO lo implica `CONNECTION_USE`: usar una conexión para consultar es una cosa, y
  // colgar del catálogo un espejo permanente de una base ajena es otra. Un privilegio que
  // implicara al otro haría que conceder lo pequeño concediera lo grande.
  // ═══════════════════════════════════════════════════════════════
  FOREIGN_DATABASE_CREATE: { grantableOn: ['workspace', 'connection'] },
  FOREIGN_DATABASE_MANAGE_ACCESS: { grantableOn: ['workspace', 'connection', 'foreign_database'] },
  // Se concede sobre el WORKSPACE y sólo ahí: crear una conexión es un acto del inquilino,
  // no de una conexión concreta — no existe «crear dentro de una conexión».
  CONNECTION_CREATE: { grantableOn: ['workspace'] },
  CONNECTION_MANAGE_ACCESS: { grantableOn: ['workspace', 'connection'] },
  SCHEMA_USE: { grantableOn: CONTAINERS },

  CATALOG_MANAGE_ACCESS: { grantableOn: ['workspace', 'catalog'] },
  CATALOG_MANAGE_CONTENT: {
    grantableOn: ['workspace', 'catalog'],
    implies: [
      // ⭐ La travesía va DENTRO de los agregados, y eso es lo que hace que el cambio no
      // retire acceso a nadie: quien ya gobierna el contenido de un catálogo no necesita
      // permiso para entrar en él. Sin esto, los 224 grants de workspace medidos en
      // producción dejarían de valer el día que se encendiera la regla.
      'CATALOG_USE', 'SCHEMA_USE',
      'SCHEMA_CREATE', 'SCHEMA_DROP', 'SCHEMA_FULL_METADATA',
      'TABLE_CREATE', 'TABLE_DROP', 'TABLE_FULL_METADATA', 'TABLE_WRITE_DATA', 'TABLE_READ_DATA',
      'VIEW_CREATE', 'VIEW_DROP', 'VIEW_FULL_METADATA',
    ],
  },
  CATALOG_MANAGE_METADATA: {
    grantableOn: ['workspace', 'catalog'],
    implies: ['CATALOG_USE', 'SCHEMA_USE', 'SCHEMA_FULL_METADATA', 'TABLE_FULL_METADATA', 'VIEW_FULL_METADATA'],
  },
  CATALOG_READ_PROPERTIES: { grantableOn: ['workspace', 'catalog'] },
  CATALOG_WRITE_PROPERTIES: { grantableOn: ['workspace', 'catalog'] },
  CATALOG_ATTACH_POLICY: { grantableOn: ['workspace', 'catalog'] },
  CATALOG_DETACH_POLICY: { grantableOn: ['workspace', 'catalog'] },

  SCHEMA_CREATE: { grantableOn: CONTAINERS },
  SCHEMA_DROP: { grantableOn: CONTAINERS },
  /**
   * ⭐ Implica `SCHEMA_USE` por CONTINUIDAD, no por generosidad.
   *
   * `USAGE ON SCHEMA` del dialecto ya se traducía a `SCHEMA_LIST` (+ propiedades +
   * `TABLE_LIST`), así que lo que este producto lleva llamando «usage» ES la travesía.
   * No implicarla convertiría en denegación lo que ayer permitía, sin que nadie hubiera
   * revocado nada — el fallo silencioso que G·6·0 midió para evitarlo.
   */
  SCHEMA_LIST: { grantableOn: CONTAINERS, implies: ['SCHEMA_USE'] },
  SCHEMA_READ_PROPERTIES: { grantableOn: CONTAINERS },
  SCHEMA_WRITE_PROPERTIES: { grantableOn: CONTAINERS },
  SCHEMA_FULL_METADATA: {
    grantableOn: CONTAINERS,
    implies: ['SCHEMA_LIST', 'SCHEMA_READ_PROPERTIES', 'SCHEMA_WRITE_PROPERTIES'],
  },
  SCHEMA_ATTACH_POLICY: { grantableOn: CONTAINERS },
  SCHEMA_DETACH_POLICY: { grantableOn: CONTAINERS },

  TABLE_CREATE: { grantableOn: CONTAINERS },
  TABLE_DROP: { grantableOn: ANY },
  TABLE_LIST: { grantableOn: ANY },
  TABLE_READ_PROPERTIES: { grantableOn: ANY },
  TABLE_WRITE_PROPERTIES: { grantableOn: ANY },
  /** Leer FILAS. Deliberadamente NO lo implica ningún `*_METADATA`. */
  TABLE_READ_DATA: { grantableOn: ANY },
  TABLE_WRITE_DATA: { grantableOn: ANY },
  TABLE_FULL_METADATA: {
    grantableOn: ANY,
    implies: ['TABLE_LIST', 'TABLE_READ_PROPERTIES', 'TABLE_WRITE_PROPERTIES'],
  },
  TABLE_ATTACH_POLICY: { grantableOn: ANY },
  TABLE_DETACH_POLICY: { grantableOn: ANY },

  VIEW_CREATE: { grantableOn: CONTAINERS },
  VIEW_DROP: { grantableOn: ANY },
  VIEW_LIST: { grantableOn: ANY },
  VIEW_READ_PROPERTIES: { grantableOn: ANY },
  VIEW_WRITE_PROPERTIES: { grantableOn: ANY },
  VIEW_FULL_METADATA: {
    grantableOn: ANY,
    implies: ['VIEW_LIST', 'VIEW_READ_PROPERTIES', 'VIEW_WRITE_PROPERTIES'],
  },

  POLICY_CREATE: { grantableOn: CONTAINERS },
  POLICY_READ: { grantableOn: ANY },
  POLICY_WRITE: { grantableOn: ANY },
  POLICY_LIST: { grantableOn: ANY },
  POLICY_DROP: { grantableOn: ANY },
  POLICY_FULL_METADATA: {
    grantableOn: ANY,
    implies: ['POLICY_LIST', 'POLICY_READ', 'POLICY_WRITE'],
  },

  // ═══════════════════════════════════════════════════════════════
  // ⭐⭐⭐ OWNERSHIP — la respuesta a «¿quién tiene derecho a hacer este GRANT?»
  //
  // Es el privilegio de Snowflake, y entra por la misma puerta que los demás: una
  // fila de `privilege_grants` a un catalog_role sobre un securable. Eso lo hace
  // visible en la vista `principal_grants`, resoluble por `decidePrivilege`,
  // escribible por la API de gestión y auditable — sin plano nuevo ni columna
  // paralela. `datasets.created_by` NO sirve de fuente: significa «quién lo
  // tecleó» (medido: 109 filas de una persona, 19 de dos servicios).
  //
  // ── ⛔⛔ POR QUÉ NO IMPLICA NINGÚN `*_MANAGE_ACCESS` ────────────────
  // **`implies` es CIEGO AL NIVEL.** `expandPrivilege` expande el privilegio sin
  // saber sobre qué securable se concedió, y `decidePrivilege` sólo comprueba que
  // ese securable esté en la cadena. ⇒ si `OWNERSHIP` implicase
  // `WORKSPACE_MANAGE_ACCESS`, **ser dueño de UNA TABLA daría administración del
  // WORKSPACE ENTERO** en cualquier consulta cuya cadena contenga las dos —
  // exactamente `canOnDataset(…, 'WORKSPACE_MANAGE_ACCESS')`, que hoy es
  // `[workspace, catalog, schema, dataset]`.
  //
  // Por eso el dueño manda sobre el CONTENIDO y sobre la POLÍTICA de lo suyo, y
  // **nunca** sobre el acceso por implicación. Que el dueño pueda conceder sobre
  // su objeto no se resuelve implicando un privilegio: se resuelve preguntando por
  // `OWNERSHIP` explícitamente — eso es `decideGrantAuthority`, aquí abajo.
  // Es el mismo corte que Polaris hace entre `*_MANAGE_ACCESS` y `*_MANAGE_CONTENT`.
  //
  // ── EXCLUSIVO ──────────────────────────────────────────────────────
  // Un securable tiene como mucho UN dueño (`EXCLUSIVE_PRIVILEGES`). Lo garantiza
  // un índice único parcial en la base; aquí se declara para que la puerta pueda
  // rechazar antes de llegar a ella y dar un motivo legible.
  // ═══════════════════════════════════════════════════════════════
  OWNERSHIP: {
    // ⭐ C·1 · el vocabulario ENTERO, laterales incluidos: se puede ser dueño de una
    // conexión igual que de una tabla. Sin esto, quien la crea no podría concederla —
    // `decideGrantAuthority` pregunta por `OWNERSHIP` literal.
    grantableOn: SECURABLE_KINDS,
    implies: [
      // Contenido y metadata de lo que se posee, a cualquier nivel: los agregados
      // ya existentes: no se reescribe la lista, se presta.
      'CATALOG_MANAGE_CONTENT',
      'CATALOG_MANAGE_METADATA',
      // Adjuntar y retirar política sobre lo propio es acto de dueño (es lo que
      // hace un owner de Snowflake con una masking policy), y no es dar acceso.
      'SCHEMA_ATTACH_POLICY', 'SCHEMA_DETACH_POLICY',
      'TABLE_ATTACH_POLICY', 'TABLE_DETACH_POLICY',
      'POLICY_FULL_METADATA',
    ],
  },
};

export const ALL_PRIVILEGES = Object.keys(PRIVILEGES) as Privilege[];

/**
 * ⭐ El patrón del `CHECK` de `privilege_grants.privilege`, copiado aquí **para
 * poder comprobar que sigue de acuerdo con esta lista**.
 *
 * 🪤 La migración de C3 escribió *«un test comprueba que ambos siguen de acuerdo»*
 * y ese test **no existía**. Cuando `OWNERSHIP` entró en el vocabulario, el CHECK
 * —`^(WORKSPACE|CATALOG|SCHEMA|TABLE|VIEW|POLICY)_…`— lo habría rechazado con un
 * `23514` después de que TypeScript, `assertGrantable` y la API lo dieran por
 * bueno. **Un comentario que promete un test no es un test.**
 *
 * Fuente de verdad: `supabase/migrations/20261290_connections_securable.sql` (que amplió
 * el de `20261281_ownership.sql` con `CONNECTION`).
 *
 * ⭐ C·1 · El trinquete funcionó: al añadir `CONNECTION_USE` al vocabulario, el test de
 * arriba falló ANTES de que nadie tocara la base — que es exactamente lo que aquella
 * migración prometía y no cumplía.
 */
export const PRIVILEGE_NAME_PATTERN =
  /^((WORKSPACE|CATALOG|SCHEMA|TABLE|VIEW|POLICY|CONNECTION|FOREIGN_DATABASE)_[A-Z_]+|OWNERSHIP)$/;

export function isPrivilege(v: unknown): v is Privilege {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(PRIVILEGES, v);
}

/** ¿Tiene sentido conceder este privilegio en este nivel? */
export function isGrantableOn(p: Privilege, kind: SecurableKind): boolean {
  return PRIVILEGES[p].grantableOn.includes(kind);
}

/**
 * ⭐ Privilegios de los que un securable admite **como mucho uno**.
 *
 * Hoy sólo `OWNERSHIP`: dos dueños de la misma tabla no es un permiso más ancho,
 * es una pregunta sin respuesta —«¿a quién le pido permiso?»—. Lo aplica de verdad
 * un índice único parcial en `privilege_grants`; esta lista existe para que la
 * puerta pueda rechazar ANTES y explicar por qué, en vez de traducir un `23505`.
 */
export const EXCLUSIVE_PRIVILEGES: readonly Privilege[] = ['OWNERSHIP'] as const;

export function isExclusive(p: Privilege): boolean {
  return EXCLUSIVE_PRIVILEGES.includes(p);
}

/** El `*_MANAGE_ACCESS` que gobierna las concesiones en cada nivel. */
const MANAGE_ACCESS_AT: Partial<Record<SecurableKind, Privilege>> = {
  workspace: 'WORKSPACE_MANAGE_ACCESS',
  catalog: 'CATALOG_MANAGE_ACCESS',
  // ⭐ C·1 · una conexión reparte acceso a un sistema EXTERNO, así que tiene su propio
  // eje de administración en vez de heredar el del catálogo — que ni siquiera está en su
  // cadena. Sin esta entrada, sólo el dueño podría conceder sobre ella.
  connection: 'CONNECTION_MANAGE_ACCESS',
  // ⭐ FD·1 · su propio eje, igual que la conexión: quien reparte acceso a un espejo de
  // una base ajena no tiene por qué ser quien administra el catálogo.
  foreign_database: 'FOREIGN_DATABASE_MANAGE_ACCESS',
};

/**
 * Cierre transitivo de las implicaciones de un privilegio (incluido él mismo).
 *
 * Se calcula con visitados para que un ciclo accidental en la tabla no cuelgue
 * el resolvedor. Un ciclo sería un error de datos, pero un bucle infinito en el
 * camino de autorización sería una caída.
 */
export function expandPrivilege(p: Privilege): Set<Privilege> {
  const out = new Set<Privilege>();
  const stack: Privilege[] = [p];
  while (stack.length) {
    const cur = stack.pop()!;
    if (out.has(cur)) continue;
    out.add(cur);
    for (const next of PRIVILEGES[cur]?.implies ?? []) stack.push(next);
  }
  return out;
}

// ── Los grants y la resolución ─────────────────────────────────────

/** Una concesión, ya resuelta la cadena de roles: privilegio sobre securable. */
export interface Grant {
  privilege: Privilege;
  securable: SecurableRef;
  /** De qué catalog role viene — para poder explicar POR QUÉ se concedió. */
  viaCatalogRole?: string;
}

export interface PrivilegeDecision {
  allowed: boolean;
  /** El grant que lo concedió, si alguno. Es la mitad «por qué» de la respuesta. */
  grantedBy?: Grant;
  /** `true` si el grant estaba en un nivel por encima del objetivo. */
  inherited?: boolean;
  /**
   * ⭐ G·6 · Presente cuando el privilegio SÍ estaba concedido pero **faltaba la
   * travesía** de un contenedor. Es una negativa de otra naturaleza —«no puedes llegar»,
   * no «no puedes hacerlo»— y sin distinguirla, quien la reciba irá a conceder otra vez
   * el permiso que ya tenía.
   */
  missingTraversal?: { privilege: Privilege; on: SecurableRef };
}

const key = (s: SecurableRef) => `${s.kind}:${s.id}`;

/**
 * ⭐⭐⭐ G·6 · La travesía que exige cada nivel de contenedor.
 *
 * El workspace no aparece: es la RAÍZ, y por encima de ella no hay nada que atravesar.
 * Sin esa ausencia, los 224 grants de workspace medidos en producción quedarían
 * bloqueados por un prerrequisito que nadie puede satisfacer.
 */
const TRAVESIA_DE: Partial<Record<SecurableKind, Privilege>> = {
  catalog: 'CATALOG_USE',
  schema: 'SCHEMA_USE',
};

/**
 * ⭐ **La decisión.** ¿Puede este conjunto de grants ejercer `privilege` sobre el
 * último securable de `chain`?
 *
 * @param chain del MENOS específico al MÁS específico, terminando en el objetivo.
 *              La misma forma que consume el resolvedor de políticas de C1.
 *
 * Modelo **aditivo dentro de cada nivel, y sin deny**. Un `forbid` explícito es
 * competencia de Cedar, que es quien lo sabe expresar; meterlo aquí sería tener
 * dos motores de política otra vez, que es exactamente lo que la decisión del
 * owner descartó.
 *
 * ⚠️ **«Aditivo» ya no significa «un grant basta».** Desde G·6 hay PRERREQUISITO: además
 * del privilegio hace falta poder ATRAVESAR cada contenedor de la cadena. Sumar sigue
 * siendo la única forma de conceder —nada resta—, pero un grant suelto sobre una tabla no
 * alcanza si no se puede llegar a ella. Es el modelo de Databricks UC y Snowflake, y es lo
 * que hace que un solo `REVOKE` en el contenedor corte todo lo de dentro.
 * ⇒ Ver `TRAVESIA_DE` y el bloque de la travesía, más abajo.
 *
 * Devuelve el grant que concedió, no un booleano a secas: sin el «por qué», una
 * autorización no se puede auditar — y es el `policy_id` de C2 aplicado a los
 * permisos.
 */
export function decidePrivilege(
  chain: readonly SecurableRef[],
  grants: readonly Grant[],
  privilege: Privilege,
): PrivilegeDecision {
  if (chain.length === 0) return { allowed: false };
  const target = chain[chain.length - 1]!;

  const best = buscaGrant(chain, grants, privilege);
  if (!best) return { allowed: false };

  // ── ⭐⭐⭐ G·6 · LA TRAVESÍA ────────────────────────────────────
  //
  // Tener el privilegio no basta: hay que **poder llegar**. Se exige la travesía de cada
  // contenedor ANTERIOR al objetivo — el catálogo y el schema de una tabla, el catálogo
  // de un schema— y nunca la del propio objetivo ni la de la raíz.
  //
  // ⚠️ Cada travesía se busca sobre la sub-cadena **hasta ese contenedor**, no sobre la
  // cadena entera. Si se buscara sobre la entera, un `SCHEMA_USE` concedido en el schema
  // satisfaría la travesía del CATÁLOGO que está por encima — o sea, se podría entrar en
  // un catálogo desde dentro. La herencia va hacia abajo, y sólo hacia abajo.
  for (let i = 0; i < chain.length - 1; i++) {
    const contenedor = chain[i]!;
    const necesaria = TRAVESIA_DE[contenedor.kind];
    if (!necesaria) continue;                                   // la raíz no se atraviesa
    if (necesaria === privilege) continue;                      // no se exige a sí misma
    if (!buscaGrant(chain.slice(0, i + 1), grants, necesaria)) {
      return { allowed: false, missingTraversal: { privilege: necesaria, on: contenedor } };
    }
  }

  return {
    allowed: true,
    grantedBy: best.grant,
    inherited: key(best.grant.securable) !== key(target),
  };
}

/**
 * El emparejamiento puro: ¿algún grant de la cadena concede este privilegio?
 *
 * Separado de `decidePrivilege` porque la comprobación de travesía **lo usa también**, y
 * hacerlo con `decidePrivilege` sería recursión infinita: la travesía exigiría travesía.
 *
 * Gana el grant MÁS ESPECÍFICO — no por precedencia (el modelo es aditivo y cualquiera
 * bastaría) sino porque al explicar la decisión, el nivel más cercano al objeto es el que
 * un humano espera ver.
 */
function buscaGrant(
  chain: readonly SecurableRef[],
  grants: readonly Grant[],
  privilege: Privilege,
): { grant: Grant; rank: number } | null {
  const inChain = new Map<string, number>();
  chain.forEach((s, i) => inChain.set(key(s), i));

  let best: { grant: Grant; rank: number } | null = null;
  for (const g of grants) {
    const rank = inChain.get(key(g.securable));
    if (rank === undefined) continue;              // fuera de la cadena
    if (!expandPrivilege(g.privilege).has(privilege)) continue;
    if (!best || rank > best.rank) best = { grant: g, rank };
  }
  return best;
}

export interface GrantAuthorityDecision extends PrivilegeDecision {
  /** Por qué NO, en un motivo que se pueda enseñar. Sólo cuando `allowed` es falso. */
  reason?: string;
}

/**
 * ⭐⭐ **¿Tiene este principal derecho a CONCEDER `privilege` sobre el objetivo?**
 *
 * Es la pregunta que bloqueaba la API de grants, y es distinta de «¿puede
 * ejercerlo?»: quien lee una tabla no por eso puede dársela a otro.
 *
 * Dos vías, y una asimetría deliberada:
 *
 *  · **Conceder algo normal** → basta `OWNERSHIP` en la cadena **o** el
 *    `*_MANAGE_ACCESS` de un nivel de la cadena. Son las dos formas legítimas de
 *    tener autoridad: ser el dueño, o administrar el contenedor.
 *
 *  · ⛔ **Conceder algo EXCLUSIVO (`OWNERSHIP`) exige `OWNERSHIP`.** Un
 *    `WORKSPACE_MANAGE_ACCESS` NO sirve para repartir la propiedad. Si sirviera,
 *    «administrar accesos» y «cambiar de dueño» serían el mismo permiso, y la
 *    transferencia de propiedad —el acto más irreversible del plano— quedaría al
 *    alcance de cualquiera que administre. En Snowflake la propiedad la transfiere
 *    el dueño (o quien lo posee por herencia), no el administrador.
 *
 * 🌱 **El arranque es explícito, no automático.** Al principio nadie tiene
 * `OWNERSHIP` de nada, así que nadie puede conceder el primero: la primera fila la
 * siembra un script contra el workspace, y de ahí baja por herencia. Que el
 * bootstrap sea un acto deliberado y auditado —y no un caso especial escondido en
 * esta función— es la diferencia entre sembrar y tener una puerta trasera.
 *
 * Módulo puro: no comprueba exclusividad contra la base ni existencia del
 * securable. Eso es de la puerta.
 */
export function decideGrantAuthority(
  chain: readonly SecurableRef[],
  grants: readonly Grant[],
  privilege: Privilege,
): GrantAuthorityDecision {
  if (chain.length === 0) return { allowed: false, reason: 'cadena de securables vacía' };

  // ⚠️ Se pregunta por `OWNERSHIP` LITERAL, no por su expansión: `decidePrivilege`
  // devolvería `true` para cualquier privilegio que OWNERSHIP implique, pero aquí
  // lo que importa es tener la propiedad misma. Como nada implica `OWNERSHIP`,
  // preguntar por él es preguntar por él.
  const dueno = decidePrivilege(chain, grants, 'OWNERSHIP');
  if (dueno.allowed) return dueno;

  if (isExclusive(privilege)) {
    return {
      allowed: false,
      reason:
        `'${privilege}' es exclusivo: sólo lo concede quien ya tiene OWNERSHIP sobre ` +
        `${chain[chain.length - 1]!.kind} o sobre algo que lo contenga — ` +
        `administrar accesos NO basta para repartir la propiedad`,
    };
  }

  // La otra vía: administrar el acceso de un nivel de la cadena. Se recorre de lo
  // más específico a lo más general para que el «por qué» que se devuelve sea el
  // nivel más cercano al objeto, igual que hace `decidePrivilege`.
  for (let i = chain.length - 1; i >= 0; i--) {
    const manage = MANAGE_ACCESS_AT[chain[i]!.kind];
    if (!manage) continue;
    const d = decidePrivilege(chain.slice(0, i + 1), grants, manage);
    if (d.allowed) return { ...d, inherited: i !== chain.length - 1 };
  }

  return {
    allowed: false,
    reason:
      `sin autoridad para conceder sobre ${chain[chain.length - 1]!.kind}: ` +
      `hace falta OWNERSHIP en la cadena, o WORKSPACE_MANAGE_ACCESS / CATALOG_MANAGE_ACCESS`,
  };
}

/** Todos los privilegios efectivos sobre el objetivo. Sirve para pintar una UI
 *  de permisos sin preguntar cuarenta veces. */
export function effectivePrivileges(
  chain: readonly SecurableRef[],
  grants: readonly Grant[],
): Set<Privilege> {
  const inChain = new Set(chain.map(key));
  const out = new Set<Privilege>();
  for (const g of grants) {
    if (!inChain.has(key(g.securable))) continue;
    for (const p of expandPrivilege(g.privilege)) out.add(p);
  }

  // ⭐ G·6 · Sin travesía no hay NADA efectivo.
  //
  // No es simetría estética con `decidePrivilege`: si esta función devolviera privilegios
  // que la puerta va a denegar, la UI los pintaría como concedidos y alguien concluiría
  // que el permiso ya está puesto. Una pantalla que promete lo que la puerta niega es
  // peor que una pantalla vacía.
  for (let i = 0; i < chain.length - 1; i++) {
    const necesaria = TRAVESIA_DE[chain[i]!.kind];
    if (!necesaria) continue;
    if (!buscaGrant(chain.slice(0, i + 1), grants, necesaria)) return new Set();
  }
  return out;
}
