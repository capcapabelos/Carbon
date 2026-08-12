// ═══════════════════════════════════════════════════════════════════
// lib/governance/membership-grants.ts
//
// ⭐⭐ F·2·0·① — **LOS GRANTS DE USUARIO, DERIVADOS DE LA MEMBRESÍA.**
// Approach: docs/architecture/plano-gobernado-approach.md §7·sexies · §7·septies
//
// ── LA FRASE QUE MANDA SOBRE ESTE FICHERO ──────────────────────────
//
//   **Un tipo que no deriva del catálogo es una DECLARACIÓN; uno derivado es un
//   CONTRATO.** (§2)
//
// Por eso aquí NO se declara «quién puede qué»: se PROYECTA lo que ya es verdad
// en `workspace_members`, que es la tabla que Clerk mantiene. Un grant escrito a
// mano para 8 inquilinos sería el legacy otra vez con otro nombre.
//
// ── Y POR ESO ES UNA PROYECCIÓN, NO UNA MIGRACIÓN ──────────────────
//
// Una copia se hace una vez y empieza a mentir al día siguiente. Esto reconcilia
// en LAS DOS DIRECCIONES: quien entra en el workspace recibe su rol, y **quien
// deja de ser miembro deja de tenerlo**. Sin la segunda mitad esto no sería una
// derivación: sería un volcado con fecha de caducidad.
//
// ── LOS GRANTS NO VAN A PERSONAS — VAN A ROLES (§7·septies·①) ──────
//
// Snowflake: *«no ata privilegios directamente a usuarios»*. UC: grupos, y los
// grupos vienen del IdP. Aquí la cadena que ya existe lo expresa tal cual:
//
//   usuario ──▶ principal role (`ws-admin`)  ──▶ catalog role (`writer`) ──▶ grant
//    (Clerk)     ← ESTO es lo que se deriva       ← esto YA existía (plantilla)
//
// El usuario es MIEMBRO de un rol; el privilegio nunca cuelga de él. Cambiar los
// permisos de todos los admin es tocar un rol, no doce filas.
//
// ── LO QUE DELIBERADAMENTE NO SE DERIVA (todavía), Y POR QUÉ ───────
//
// **La PROPIEDAD.** El approach la pedía (§7·septies·②), y medirla la desactivó
// para este paso — 2026-08-12:
//   · los **109 datasets** con dueño humano los creó el **`owner`** de su
//     workspace, que por membresía ya recibe todo ⇒ derivar de la propiedad no
//     concedería **ni un privilegio nuevo**;
//   · y **14 datasets tienen por dueño un SERVICIO** (`lakekeeper-spark-editor`,
//     `f2-canary`) ⇒ ⛔ **`datasets.created_by` no es «el dueño»: es «quién lo
//     tecleó»**. Derivar propiedad de esa columna metería servicios como sujetos
//     humanos.
//
// ⇒ La propiedad entra cuando exista una columna que signifique dueño (y sea de
// un ROL, como manda §7·septies·②), no antes. Decirlo aquí es más barato que
// descubrirlo cuando conceda de más.
//
// Módulo PURO en su parte de decisión (`planDerivacion`): la I/O vive en
// `membership-grants-queries.ts`.
// ═══════════════════════════════════════════════════════════════════

/** Los cinco roles de membresía. Espejo de `workspace_members.role` y de
 *  `lib/hooks/useWorkspaceRole.ts` — mismo vocabulario, a propósito. */
export type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'viewer' | 'guest';

export const WORKSPACE_ROLES: readonly WorkspaceRole[] = [
  'owner', 'admin', 'editor', 'viewer', 'guest',
];

export interface RolDerivado {
  /** El principal role que se crea en el catálogo. Prefijo `ws-` para que nunca
   *  colisione con los de la plantilla de servicios (`UNIQUE (workspace_id, name)`). */
  principalRole: string;
  descripcion: string;
  /** Paquetes de permisos que se le PRESTAN. Todos existen ya (tenant-template). */
  catalogRoles: readonly string[];
}

/**
 * ⭐ **EL MAPEO.** Cada rol de membresía → el paquete que ya existe.
 *
 * Y la regla que lo gobierna: **no se inventa ni un privilegio**. Los cinco
 * prestan catalog roles que la plantilla de servicios ya sembró y que están
 * probados. Si un rol necesitara algo que no existe, la pregunta sería si falta
 * el privilegio — no si se añade aquí a mano.
 *
 * ── De dónde sale cada línea ───────────────────────────────────────
 *
 * El producto YA tiene la semántica, en `useWorkspaceRole`:
 *   `canWrite = owner | admin | editor`   ·   `canAdmin = owner | admin`
 * Derivar significa respetarla, no reinventarla. Y donde Clerk distingue más que
 * el producto, se aprovecha:
 *
 * ⭐ **`owner` y `admin` NO reciben lo mismo, y ésa es la separación de deberes**
 * (§7·septies·⑤): sólo `owner` lleva `operator`, que es el único paquete con
 * `WORKSPACE_MANAGE_ACCESS` — *conceder* es un oficio distinto de *crear*.
 * `admin` administra el dato entero y **no puede repartirse permisos**. Es el
 * corte de Polaris y el de Snowflake (`SECURITYADMIN` ≠ `SYSADMIN`), y aquí no
 * cuesta nada porque la membresía ya distingue los dos nombres.
 *
 * ⚠️ **`guest` es la ÚNICA línea que no sale del dato**, y se dice en voz alta.
 * `useWorkspaceRole` afirma *«todos los roles pueden ver»*, lo que daría
 * `reader` — pero eso es el permiso de la UI, no el del dato, y llamar `guest` a
 * quien lee todas las filas del inquilino sería una trampa de nombre. Se le da
 * `catalog-browser`: recorre el catálogo, **no abre ninguna tabla**. Hoy la
 * decisión es inocua —hay **0 miembros `guest`**— y por eso es el momento barato
 * de tomarla.
 */
export const ROL_DE_MEMBRESIA: Record<WorkspaceRole, RolDerivado> = {
  owner: {
    principalRole: 'ws-owner',
    descripcion: 'Dueños del workspace (derivado de la membresía). Administran el dato Y los permisos.',
    catalogRoles: ['operator'],
  },
  admin: {
    principalRole: 'ws-admin',
    descripcion: 'Administradores (derivado). Crean, sueltan, leen y escriben. NO conceden permisos.',
    // `writer` = `CATALOG_MANAGE_CONTENT`, que implica listar, metadata completa,
    // crear/soltar y leer/escribir dato. Añadirle `reader` sería repetir en una
    // segunda lista lo que la primera ya concede — y el día que discrepen, gana
    // la equivocada.
    catalogRoles: ['writer'],
  },
  editor: {
    principalRole: 'ws-editor',
    descripcion: 'Editores (derivado). Leen todo y escriben DATOS. No crean ni sueltan tablas.',
    // ⭐ Exactamente la composición del SQL Editor (`['reader','dml-writer']`), y
    // no por casualidad: es la misma capacidad —leer todo, escribir filas, no
    // poder soltar una tabla— expresada para un humano en vez de para un motor.
    catalogRoles: ['reader', 'dml-writer'],
  },
  viewer: {
    principalRole: 'ws-viewer',
    descripcion: 'Lectores (derivado). Metadata y datos. Nada de escritura.',
    catalogRoles: ['reader'],
  },
  guest: {
    principalRole: 'ws-guest',
    descripcion: 'Invitados (derivado). Recorren el catálogo; no abren ninguna tabla.',
    catalogRoles: ['catalog-browser'],
  },
};

/** La marca que hace reconciliable la proyección: **sólo se toca lo que ella
 *  escribió**. Sin esto, reconciliar podría borrar miembros de servicio. */
export const MARCA_DERIVACION = 'membership-derivation';

/** Todos los nombres de principal role que produce la derivación. */
export const PRINCIPAL_ROLES_DERIVADOS: readonly string[] =
  WORKSPACE_ROLES.map((r) => ROL_DE_MEMBRESIA[r].principalRole);

/**
 * Normaliza el rol crudo. Espejo de `normaliseRole` en `lib/hooks/useWorkspaceRole.ts`
 * — Clerk prefija con `org:` y su rol por defecto es `basic_member`.
 *
 * ⚠️ **Y aquí el desconocido NO cae en `editor`, cae en `viewer`.** El hook de la
 * UI puede permitirse el default permisivo; una puerta de autorización no: un rol
 * que no sabemos leer no puede concedernos escritura. Es la misma regla que
 * `datasetIdFromTableName` — lo que no se sabe traducir, no se abre.
 *
 * ⚠️ **Y el orden importa: se baja a minúsculas ANTES de quitar el prefijo.** Al
 * revés —que es como está en el hook de la UI— un `ORG:Admin` no casa con
 * `/^org:/`, se queda como `org:admin` y cae en el default. Ahí es latente
 * (Clerk manda el prefijo en minúsculas); aquí el default deniega, así que un
 * admin perdería la escritura. Lo cazó su test.
 */
export function normalizarRolDeMembresia(raw: string | null | undefined): WorkspaceRole {
  const s = (raw ?? '').trim().toLowerCase().replace(/^org:/, '');
  return (WORKSPACE_ROLES as readonly string[]).includes(s) ? (s as WorkspaceRole) : 'viewer';
}

// ── La decisión, pura ──────────────────────────────────────────────

/** Una membresía tal cual está en `workspace_members`. */
export interface Membresia {
  userId: string;
  role: string;
}

/** Una fila de `principal_role_members` que produjo la derivación. */
export interface MiembroDerivado {
  principalRole: string;
  userId: string;
}

export interface PlanDeDerivacion {
  /** Filas que hay que crear. */
  alta: MiembroDerivado[];
  /** Filas derivadas que ya no se sostienen — cambio de rol o baja del workspace. */
  baja: MiembroDerivado[];
  /** Ya correctas: ni se tocan ni se cuentan como trabajo. */
  estables: MiembroDerivado[];
}

/**
 * ⭐ **La proyección, en función pura.** Membresías de hoy + lo derivado ayer →
 * qué dar de alta y qué **retirar**.
 *
 * @param derivadoActual SÓLO las filas marcadas como derivadas. Pasarle las de
 *        servicio haría que la reconciliación las borrase — por eso el llamante
 *        filtra por `MARCA_DERIVACION` y no por «todas las de este workspace».
 *
 * La mitad que se olvida es `baja`: un usuario degradado de `admin` a `viewer`
 * tiene que **perder** `ws-admin`, no sólo ganar `ws-viewer`. Sin eso, degradar
 * a alguien no le quita nada y la retícula acumula permisos que nadie concedió.
 */
export function planDerivacion(
  membresias: readonly Membresia[],
  derivadoActual: readonly MiembroDerivado[],
): PlanDeDerivacion {
  const clave = (m: MiembroDerivado) => `${m.principalRole}${m.userId}`;

  // Lo que la membresía dice que debe existir. Un usuario con dos filas (no
  // debería: la PK es (workspace, user)) colapsa en una — el `Map` es también
  // la defensa contra un duplicado que no debería estar ahí.
  const deseado = new Map<string, MiembroDerivado>();
  for (const m of membresias) {
    if (!m.userId) continue;
    const rol = ROL_DE_MEMBRESIA[normalizarRolDeMembresia(m.role)];
    const fila = { principalRole: rol.principalRole, userId: m.userId };
    deseado.set(clave(fila), fila);
  }

  const actual = new Map<string, MiembroDerivado>();
  for (const d of derivadoActual) actual.set(clave(d), d);

  const plan: PlanDeDerivacion = { alta: [], baja: [], estables: [] };
  for (const [k, v] of deseado) (actual.has(k) ? plan.estables : plan.alta).push(v);
  for (const [k, v] of actual) if (!deseado.has(k)) plan.baja.push(v);

  return plan;
}
