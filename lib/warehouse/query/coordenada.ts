/**
 * ⭐⭐⭐ N·5 · LA RESOLUCIÓN POR COORDENADA, EN UN SOLO SITIO.
 *
 * ── Por qué existe este módulo ────────────────────────────────────────────────
 *
 * La regla —«clave exacta primero; el último segmento sólo si el régimen lo
 * permite»— vivía en `catalog.ts`, pero **el camino de lectura no la usaba**:
 * `duck-plan.ts` hacía `catalog.get(token)` a pelo (medido el 2026-08-12). O sea
 * que `NS_COORDENADA` gobernaba la escritura y era **inerte en la lectura**, que
 * es justo donde N·5 duele.
 *
 * La salida obvia —importar `catalog.ts` desde `duck-plan.ts`— no vale: aquél
 * arrastra `catalog-sql/principal` → `graphs/auth` → Clerk y Supabase, y el
 * planificador es código PURO que se prueba sin red ni variables de entorno.
 *
 * La otra salida —copiar la regla— es peor: dos implementaciones de la MISMA
 * decisión se separan, y este repositorio ya sabe cómo acaba eso (el censo que
 * reimplementó `isDedicated()` y concluyó lo contrario de la verdad).
 *
 * ⇒ La regla se extrae aquí, **sin una sola dependencia**, y los dos la usan.
 */

/** `permisiva` (por defecto, el comportamiento histórico) · `estricta`. */
export type RegimenCoordenada = 'permisiva' | 'estricta';

export function regimenDeCoordenada(): RegimenCoordenada {
  return (process.env.NS_COORDENADA ?? '').toLowerCase() === 'estricta' ? 'estricta' : 'permisiva';
}

/** Quita las comillas de un identificador SQL (`"a"` o `` `a` `` → `a`). */
export function unquoteIdent(s: string): string {
  const t = s.trim();
  if (t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1).replace(/""/g, '"');
  if (t.startsWith('`') && t.endsWith('`')) return t.slice(1, -1).replace(/``/g, '`');
  return t;
}

/**
 * Resuelve una referencia contra un catálogo, con el régimen de coordenada.
 *
 *   1. **Clave exacta.** `main.default.diets` casa con la entrada de ESA coordenada.
 *      Es lo que hace que dos tablas homónimas en esquemas distintos se puedan
 *      direccionar por separado.
 *   2. **Último segmento**, y sólo en `permisiva`. La caída al nombre pelado es
 *      deliberada y está documentada en `catalog.ts`: hace que una FQN estilo
 *      Databricks cuya coordenada no case (`workspace.public.ventas`) siga
 *      resolviendo. En `estricta` no cae: **si el usuario AFIRMA una coordenada,
 *      esa coordenada tiene que ser la suya.** Un nombre pelado resuelve igual en
 *      los dos regímenes — la severidad es sobre lo que afirma, no sobre lo que omite.
 *
 * Genérica sobre el valor para que sirva a los dos catálogos (el de Junction y el
 * del planificador) sin acoplarlos entre sí.
 */
export function resolverPorCoordenada<T>(
  catalog: { get(clave: string): T | undefined },
  ref: string,
  regimen: RegimenCoordenada = regimenDeCoordenada(),
): T | null {
  const limpia = unquoteIdent(ref);

  const exacta = catalog.get(limpia.toLowerCase()) ?? catalog.get(ref.toLowerCase());
  if (exacta !== undefined) return exacta;

  const partes = limpia.split('.').map(unquoteIdent).filter(Boolean);
  if (regimen === 'estricta' && partes.length > 1) return null;

  const bare = partes.pop();
  return (bare ? catalog.get(bare.toLowerCase()) : undefined) ?? null;
}
