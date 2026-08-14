// ═══════════════════════════════════════════════════════════════════
// lib/governance/partition-fit.ts
//
// ⭐⭐⭐ P·2 · ¿PUEDE ESTA TABLA SERVIR SU POLÍTICA? — el requisito, dicho antes de leer.
//
// ── DE DÓNDE SALE ESTE MÓDULO ───────────────────────────────────────
// S·3 dejó la política de fila viajando en el plan, con una limitación medida: **sólo
// protege si el filtro queda RESUELTO**; si vuelve como `residual-filter`, el motor lo
// ignora (medido con Spark 4.1 / Iceberg 1.11) y la cara deniega. Hasta hoy eso era un
// techo: una tabla con política podía dejar de leerse y nadie sabía por qué ni cuáles
// estaban en ese estado.
//
// P·0 y P·0·b lo convirtieron en un **requisito conocido y comprobable**:
//
//   ┌──────────────────────────┬────────────────┬────────────┬──────────────┐
//   │ partición                │ `cliente_id=1` │ ¿poda?     │ ¿residual?   │
//   ├──────────────────────────┼────────────────┼────────────┼──────────────┤
//   │ (ninguna)                │ 3 → 1 tareas   │ sí         │ ⛔ pendiente │
//   │ `bucket(4, cliente_id)`  │ 4 → 1 tareas   │ sí         │ ⛔ pendiente │
//   │ `identity(cliente_id)`   │ 3 → 1 tareas   │ sí         │ ✅ `true`    │
//   └──────────────────────────┴────────────────┴────────────┴──────────────┘
//
// ⭐⭐ **PODAR NO ES LO QUE PROTEGE.** Los tres podan. Lo que decide es si el residual
// queda resuelto, y eso sólo lo da una partición que **determine el valor**: `identity`.
// Con `bucket` la partición no es inyectiva —varios ids caen en el mismo bucket—, así que
// saber la partición no decide el predicado y el residuo sobrevive.
//
// ⇒ Por eso este módulo exige `identity` y no «alguna partición sobre esa columna». La
// diferencia no es teórica: un consejo que diga «particiona por `cliente_id`» y se cumpla
// con `bucket` deja la tabla igual de muerta, y encima con la sensación de haberlo hecho.
//
// ── LO QUE ESTE MÓDULO NO ES ────────────────────────────────────────
// ⚠️ **No es el punto de aplicación.** Quien decide si un plan se sirve sigue siendo
// `tieneResidualPendiente` sobre el plan REAL que devolvió el catálogo — la verdad última,
// que no depende de que aquí se prevea bien. Esto es un **diagnóstico**: sirve para
// avisar antes, para explicar después y para censar el catálogo. Si alguna vez discrepan,
// manda el plan.
//
// Función pura, sin dependencias: se le da lo que ya se tiene en la mano.
// ═══════════════════════════════════════════════════════════════════

/** Un campo de la `partition-spec` de Iceberg, en lo que nos importa. */
export interface CampoDeParticion {
  transform?: unknown;
  'source-id'?: unknown;
}

/** El esquema de la tabla, en lo que nos importa: id de campo → nombre. */
export interface EsquemaDeTabla {
  fields?: Array<{ id?: unknown; name?: unknown }>;
}

/**
 * ⭐ Las columnas que una expresión Iceberg restringe.
 *
 * Recorre `and` / `or` / `not` y recoge los `term`. Un `term` puede ser el nombre pelado
 * (`"cliente_id"`) o un término transformado (`{type: 'transform', term: 'ts', …}`).
 *
 * ⚠️ **Un `term` transformado cuenta como la columna de origen, y aun así no se dará por
 * cubierto**: `day(ts) = X` sobre una partición `identity(ts)` no se resuelve en general.
 * Se recoge la columna para poder NOMBRARLA en el aviso, no para aprobarla.
 */
export function columnasDeExpresion(expr: unknown): string[] {
  const vistas = new Set<string>();

  const recorre = (e: unknown): void => {
    if (!e || typeof e !== 'object') return;
    const n = e as Record<string, unknown>;

    // Los combinadores: se baja por donde haya.
    for (const rama of ['left', 'right', 'child', 'term'] as const) {
      const v = n[rama];
      if (rama === 'term' && typeof v === 'string') { vistas.add(v); continue; }
      if (v && typeof v === 'object') recorre(v);
    }
    // Algunas formas llevan la lista de operandos en `args` / `terms`.
    for (const lista of ['args', 'terms'] as const) {
      const v = n[lista];
      if (Array.isArray(v)) for (const x of v) { if (typeof x === 'string') vistas.add(x); else recorre(x); }
    }
  };

  recorre(expr);
  return [...vistas];
}

/**
 * ⭐⭐ Las columnas cuyo valor queda DETERMINADO por la partición — las únicas sobre las
 * que un predicado se resuelve sin residuo.
 *
 * Sólo `identity`. Medido en P·0·b: `bucket[4]` poda y deja residuo.
 *
 * ⚠️ Se resuelve por **`source-id` contra el esquema**, no por el `name` del campo de
 * partición: ese nombre es libre (Iceberg lo pone igual que la columna por defecto, pero
 * admite alias, y con `bucket` ya viene como `cliente_id_bucket`). Fiarse del texto haría
 * pasar por cubierta una columna que no lo está.
 */
export function columnasDeterminadasPorParticion(
  campos: readonly CampoDeParticion[] | undefined,
  esquema: EsquemaDeTabla | undefined,
): string[] {
  if (!campos?.length) return [];
  const porId = new Map<number, string>();
  for (const f of esquema?.fields ?? []) {
    if (typeof f?.id === 'number' && typeof f?.name === 'string') porId.set(f.id, f.name);
  }

  const salida = new Set<string>();
  for (const c of campos) {
    // `identity` a secas. Nada de `startsWith`: `identity` es exacto, y cualquier otro
    // transform —`bucket[4]`, `truncate[2]`, `day`— no determina el valor.
    if (c?.transform !== 'identity') continue;
    const sid = c['source-id'];
    if (typeof sid !== 'number') continue;
    const nombre = porId.get(sid);
    if (nombre) salida.add(nombre);
  }
  return [...salida];
}

export interface Servibilidad {
  /** `true` si toda columna restringida por la política está determinada por la partición. */
  servible: boolean;
  /** Las columnas de política que NINGUNA partición `identity` determina. */
  faltan: string[];
  /** Qué hacer, redactado para quien tiene que arreglarlo. Vacío si es servible. */
  consejo: string;
}

/**
 * ⭐⭐⭐ ¿Se podrá servir el plan de esta tabla con esta política?
 *
 * @param filtro   la expresión Iceberg que la política inyectaría (`gobernarPlan().filter`)
 * @param campos   la `partition-spec` vigente de la tabla
 * @param esquema  su esquema, para resolver `source-id` → nombre
 *
 * ⚠️ **Fallar cerrado también aquí:** si el filtro no declara ninguna columna legible, no
 * se dice «servible» —no se sabe—, se dice que no y se explica. Un diagnóstico optimista
 * en un camino de seguridad es peor que no tenerlo: manda a nadie a arreglar nada.
 */
export function diagnosticarServibilidad(
  filtro: unknown,
  campos: readonly CampoDeParticion[] | undefined,
  esquema: EsquemaDeTabla | undefined,
): Servibilidad {
  const restringidas = columnasDeExpresion(filtro);
  if (restringidas.length === 0) {
    return {
      servible: false,
      faltan: [],
      consejo:
        'no se pudo leer qué columnas restringe la política, así que no se puede afirmar que ' +
        'su plan sea servible. Revisa la `expression` de la política.',
    };
  }

  const determinadas = new Set(columnasDeterminadasPorParticion(campos, esquema));
  const faltan = restringidas.filter((c) => !determinadas.has(c));
  if (faltan.length === 0) return { servible: true, faltan: [], consejo: '' };

  return { servible: false, faltan, consejo: consejoDeParticion(faltan) };
}

/**
 * El consejo, en un sitio y con la palabra exacta.
 *
 * ⚠️ Dice **`identity`** a propósito. «Particiona por esa columna» es el consejo que
 * parece bastar y no basta: con `bucket` la tabla sigue sin servirse (P·0·b).
 */
export function consejoDeParticion(columnas: readonly string[]): string {
  const lista = columnas.map((c) => `\`${c}\``).join(', ');
  const spec = columnas.join(', ');
  return (
    `esta tabla no está particionada por ${lista}, así que el catálogo no puede resolver el ` +
    `filtro de la política y devuelve un residuo que el motor no aplica. Recréala con ` +
    `\`PARTITIONED BY (${spec})\` —partición de identidad, no \`bucket\` ni \`truncate\`: ésas ` +
    `podan pero no determinan el valor—, o lee esta tabla por un camino que aplique la ` +
    `política en el motor.`
  );
}
