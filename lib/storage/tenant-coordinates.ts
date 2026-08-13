// lib/storage/tenant-coordinates.ts
//
// ⭐⭐⭐ D·1 · LA TENENCIA, DERIVADA — el único sitio que compone «de quién es esto».
// Approach: docs/architecture/tenencia-derivada-approach.md
//
// ══════════════════════════════════════════════════════════════════════════════
// EL PROBLEMA QUE CIERRA
//
// «De quién es esto» estaba escrito CINCO veces, en cinco vocabularios, y ninguno
// mandaba sobre los demás:
//
//     ① warehouse_name        carbon-{env}-w-{hex}      (Index)
//     ② key_prefix            {env}/w_{hex}             (Index → el bucket)
//     ③ el prefijo de la cara w_{hex}                   (Iceberg REST)
//     ④ el namespace opaco    {env}.w_{hex}             (el catálogo)
//     ⑤ el nombre del warehouse EN Lakekeeper           (= ①, registrado fuera)
//
// Medido el 2026-08-13: **cuatro filas de `tenant_warehouses` se contradicen a sí
// mismas** — ① dice `carbon-prod-w-…` y ② dice `test/w_…`, en la misma fila.
//
// ── LA CAUSA, Y POR QUÉ ESTE MÓDULO LA MATA ─────────────────────────────────
//
// Los cinco se componían con `envToken(process.env)`, es decir con una propiedad
// del **PROCESO**, y su resultado se **GUARDABA**. Dos procesos con distinto
// `LAKEHOUSE_ENV` componían **nombres distintos para el mismo recurso físico**, y
// el que escribiera último dejaba la fila mintiendo.
//
// ⇒ Aquí el entorno es un **PARÁMETRO EXPLÍCITO**, nunca `process.env`. Este módulo
// no sabe en qué despliegue corre, y ésa es toda la reparación.
//
// ── ⭐ Y POR QUÉ EL `env` SE ALMACENA (y no se deriva del proceso) ──────────
//
// La convención de la industria dice las dos cosas a la vez, y juntas deciden:
//   · el entorno **sí** va en el nombre del recurso (tipo · workload · entorno · …);
//   · pero **un nombre sólo debe llevar propiedades INMUTABLES** — lo que puede
//     cambiar (ubicación, tier) no va en el nombre, porque los nombres no se
//     renombran.
//
// Para un prefijo de almacenamiento CON BYTES DENTRO, el entorno **es inmutable**:
// no se cambia, se MUDA. Luego pertenece al nombre, y por tanto tiene que ser un
// dato del inquilino —autoritativo, almacenado una vez— y no algo que cada proceso
// recalcule. `LAKEHOUSE_ENV` queda sólo como **defecto al CREAR** un inquilino
// nuevo; jamás como entrada de esta derivación.
//
// ⚠️ Este módulo es PURO a propósito: sin I/O, sin `process.env`, sin fechas. Es lo
// que permite que D·2 lo use como oráculo del censo sin tocar nada.
// ══════════════════════════════════════════════════════════════════════════════

export class CoordenadaError extends Error {
  readonly code = 'TENANT_COORDINATE';
  constructor(message: string) {
    super(message);
    this.name = 'CoordenadaError';
  }
}

/** Un token de entorno: `prod`, `test`, `dev`. Minúsculas, sin separadores — porque
 *  va DENTRO de un nombre de recurso y de un segmento de namespace. */
const ENV_RE = /^[a-z][a-z0-9]*$/;

/** El uuid del workspace, sin guiones. */
const HEX_RE = /^[0-9a-f]{32}$/;

export interface CoordenadasDeInquilino {
  /** Las dos ÚNICAS entradas. Todo lo demás de este objeto sale de ellas. */
  workspaceId: string;
  env: string;
  /** ① El nombre del warehouse — el que Index guarda y el que Lakekeeper registra. */
  warehouseName: string;
  /** ② El prefijo dentro del bucket. El entorno va primero a propósito: un listado
   *     del bucket agrupa por despliegue, que es como se mira cuando algo va mal. */
  keyPrefix: string;
  /** ③ Lo que el motor declara en `/v1/config?warehouse=` y la cara devuelve como
   *     `prefix`. **No lleva entorno**: la cara ya sabe en cuál está. */
  facePrefix: string;
  /** ④ El namespace opaco de N·1. */
  opaqueNamespace: string;
}

function hexDe(workspaceId: string): string {
  const bare = (workspaceId ?? '').trim().replace(/-/g, '').toLowerCase();
  if (!HEX_RE.test(bare)) {
    throw new CoordenadaError(
      `workspaceId no es un uuid: ${JSON.stringify(workspaceId)}. La coordenada se pinea ` +
        'en cada tabla que nazca dentro; no se acuña sobre un id que no se reconoce.',
    );
  }
  return bare;
}

function envDe(env: string): string {
  const t = (env ?? '').trim();
  if (!t) {
    throw new CoordenadaError(
      'falta el token de entorno. NO se cae a `process.env` a propósito: ese respaldo ' +
        'es exactamente lo que dejó cuatro filas contradiciéndose (approach §1·1).',
    );
  }
  if (!ENV_RE.test(t)) {
    throw new CoordenadaError(`token de entorno inválido: ${JSON.stringify(env)}`);
  }
  return t;
}

/** `7b500f4dcd7b…` → `7b500f4d-cd7b-…`. */
function uuidDeHex(h: string): string {
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * ⭐ LAS CINCO CODIFICACIONES, DE DOS ENTRADAS.
 *
 * Que quepan en una sola función **es la demostración del approach**: ninguna de
 * ellas lleva información propia, así que guardarlas por separado no añadía nada —
 * sólo la posibilidad de que discrepen.
 */
export function coordenadasDeInquilino(workspaceId: string, env: string): CoordenadasDeInquilino {
  const hex = hexDe(workspaceId);
  const e = envDe(env);
  return {
    workspaceId: uuidDeHex(hex),
    env: e,
    warehouseName: `carbon-${e}-w-${hex}`,
    keyPrefix: `${e}/w_${hex}`,
    facePrefix: `w_${hex}`,
    opaqueNamespace: `${e}.w_${hex}`,
  };
}

/**
 * ⭐ El segmento de inquilino SIN entorno — `w_<hex>`.
 *
 * Existe aparte porque hay dos sitios que lo necesitan **sin saber el entorno**:
 * el prefijo que la cara devuelve en `/v1/config` y el segmento de tenant del
 * namespace opaco. Su forma es la misma **a propósito** —`catalog-tenant.ts` ya lo
 * decía: *«un solo vocabulario para el inquilino»*— y ahora también es el mismo
 * código, que es lo que impide que dejen de serlo.
 *
 * Obligar a inventar un `env` para obtenerlo habría sido pedir un dato que no
 * interviene, y un parámetro que no se usa acaba usándose mal.
 */
export function prefijoDeCara(workspaceId: string): string {
  return `w_${hexDe(workspaceId)}`;
}

// ── LOS LECTORES INVERSOS ────────────────────────────────────────────────────
//
// No son simetría por gusto: son lo que permite **detectar divergencia** sin
// suponer cuál de las dos partes tiene razón. Un censo que sólo sabe componer
// puede decir «esto no coincide»; uno que además sabe leer puede decir **en qué**.

export interface LeidoDeCodificacion {
  workspaceId: string;
  /** `null` para `facePrefix`, que deliberadamente no lleva entorno. */
  env: string | null;
}

const LECTORES: Record<keyof Omit<CoordenadasDeInquilino, 'workspaceId' | 'env'>, RegExp> = {
  warehouseName:   /^carbon-([a-z][a-z0-9]*)-w-([0-9a-f]{32})$/,
  keyPrefix:       /^([a-z][a-z0-9]*)\/w_([0-9a-f]{32})$/,
  opaqueNamespace: /^([a-z][a-z0-9]*)\.w_([0-9a-f]{32})$/,
  // Sin grupo de entorno: se normaliza abajo devolviendo `env: null`.
  facePrefix:      /^()w_([0-9a-f]{32})$/,
};

/** Lee `(workspaceId, env)` de una codificación, o `null` si no tiene la forma —
 *  y ese `null` significa «esto no es una coordenada», no «coincide». */
export function leerCodificacion(
  cual: keyof typeof LECTORES,
  valor: string | null | undefined,
): LeidoDeCodificacion | null {
  const m = LECTORES[cual].exec((valor ?? '').trim());
  if (!m) return null;
  return { workspaceId: uuidDeHex(m[2]!), env: m[1] ? m[1] : null };
}

// ── LA COMPARACIÓN — el oráculo que D·2 usa como censo ───────────────────────

export type MotivoDivergencia = 'ausente' | 'ilegible' | 'otro-inquilino' | 'otro-entorno' | 'forma';

export interface Divergencia {
  codificacion: keyof typeof LECTORES;
  esperado: string;
  encontrado: string | null;
  motivo: MotivoDivergencia;
}

/**
 * Compara lo ALMACENADO contra lo DERIVADO, y dice **en qué** difiere.
 *
 * ⭐ Los motivos no son adorno: `otro-entorno` y `otro-inquilino` piden reparaciones
 * OPUESTAS. Una fila cuyo prefijo apunta a otro entorno puede tener bytes debajo —
 * repararla sería una MUDANZA, no una corrección (approach §4). Una que apunta a
 * otro inquilino es un fallo de integridad y no se toca sin mirarla.
 */
export function divergencias(
  derivadas: CoordenadasDeInquilino,
  almacenadas: Partial<Record<keyof typeof LECTORES, string | null | undefined>>,
): Divergencia[] {
  const out: Divergencia[] = [];
  for (const cual of Object.keys(LECTORES) as (keyof typeof LECTORES)[]) {
    if (!(cual in almacenadas)) continue; // no se opina de lo que no se preguntó
    const esperado = derivadas[cual];
    const encontrado = almacenadas[cual] ?? null;
    if (encontrado === esperado) continue;

    let motivo: MotivoDivergencia;
    if (!encontrado) {
      motivo = 'ausente';
    } else {
      const leido = leerCodificacion(cual, encontrado);
      if (!leido) motivo = 'ilegible';
      else if (leido.workspaceId !== derivadas.workspaceId) motivo = 'otro-inquilino';
      else if (leido.env !== null && leido.env !== derivadas.env) motivo = 'otro-entorno';
      else motivo = 'forma';
    }
    out.push({ codificacion: cual, esperado, encontrado, motivo });
  }
  return out;
}
