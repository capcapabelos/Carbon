// lib/lakehouse/opaque-namespace.ts
//
// N·1 · ROMPER EL ESPEJO DE NOMBRES.
// docs/architecture/index-n0-n2-approach.md §3 · index-frontier.md §3
//
// Hasta hoy el namespace físico de una tabla se derivaba de la TAXONOMÍA:
// `{catalog.slug}.{schema.slug}`. Es decir, el nombre donde viven los bytes
// espejaba el nombre que el usuario puede renombrar. De ese espejo salían tres
// problemas que se venían tratando por separado como si no fueran el mismo:
//
//   1. la fórmula tenía que existir en dos lenguajes y mantenerse a mano — y ya
//      se rompió una vez (F3: DuckDB y ml-runner apuntando a tablas distintas);
//   2. renombrar un schema MOVERÍA datos, así que en la práctica no se puede
//      — de ahí el pin defensivo de `datasets.iceberg_namespace`;
//   3. dos sistemas (Index y Lakekeeper) afirmaban ser la autoridad del namespace.
//
// EL PRINCIPIO QUE LO RESUELVE:
//
//   El namespace físico debe espejar lo INMUTABLE (el tenant),
//   no lo EDITABLE (la taxonomía).
//
// Forma: `{env}.w_{workspace sin guiones}`.
//
//  · `w_<workspace>` — el tenant no cambia nunca, así que el nombre no puede
//    mentir. Y hay un bonus que no es cosmético: Lakekeeper autoriza con OpenFGA,
//    que hace HERENCIA JERÁRQUICA sobre namespaces — un namespace por workspace
//    convierte la tenencia en algo aplicable en el catálogo, que es justo lo que
//    N·3 va a necesitar.
//  · `{env}.` — hoy dev y prod se aíslan POR namespace (`main.test` vs
//    `main.default`, ver INFRA.md). Romper el espejo borraría esa separación si no
//    se sustituye a propósito. `env` es inmutable para un despliegue dado, así que
//    no reintroduce el problema que estamos quitando.
//
// ⚠️ EL NAMESPACE SE PINEA AL COMMITEAR (`datasets.iceberg_namespace`), así que un
// valor mal acuñado es PERMANENTE para esa tabla. Por eso aquí se falla RUIDOSO
// ante un token de entorno inválido en vez de caer a un default: un default
// silencioso es exactamente cómo se acuñaría basura para siempre.

// ⭐ D·5 · El ÚNICO sitio que compone la coordenada del inquilino. Ver
// docs/architecture/tenencia-derivada-approach.md y `check:tenencia-derivada`.
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';

/** Las DOS únicas variables que este módulo lee. Tiparlas al mínimo —en vez de
 *  `NodeJS.ProcessEnv`— hace explícita la dependencia y deja el módulo probable sin
 *  fabricar un entorno entero. Una función que lee dos variables no debería exigir
 *  las cien que tenga el proceso. */
export interface NamespaceEnv {
  LAKEHOUSE_ENV?: string;
  LAKEHOUSE_OPAQUE_NS_WORKSPACES?: string;
  /** El resto del entorno, ignorado. Hace falta declararlo para que `process.env`
   *  sea asignable: un tipo con TODAS las propiedades opcionales es un «weak type»
   *  y TS rechaza asignarle algo que no comparta ninguna. */
  [k: string]: string | undefined;
}

/** Token de entorno válido: identificador en minúsculas. Deliberadamente estrecho
 *  — este valor acaba siendo un prefijo de namespace permanente. */
const ENV_TOKEN_RE = /^[a-z][a-z0-9_]*$/;

export class OpaqueNamespaceError extends Error {
  readonly code = 'OPAQUE_NAMESPACE_INVALID';
  constructor(message: string) {
    super(message);
    this.name = 'OpaqueNamespaceError';
  }
}

/** El token de entorno (`prod`, `test`, …). `null` si no está configurado —
 *  y sin él NO se acuña nada opaco (fail-safe): ver `opaqueNamespaceFor`. */
export function environmentToken(env: NamespaceEnv = process.env): string | null {
  const raw = (env.LAKEHOUSE_ENV ?? '').trim();
  if (!raw) return null;
  if (!ENV_TOKEN_RE.test(raw)) {
    throw new OpaqueNamespaceError(
      `LAKEHOUSE_ENV inválido: ${JSON.stringify(raw)}. Debe ser un identificador en ` +
        'minúsculas (p.ej. "prod", "test"). Se acuña como prefijo PERMANENTE del ' +
        'namespace físico, así que no se acepta un valor dudoso.',
    );
  }
  return raw;
}

/** El segmento de tenant. El workspace es un uuid; se normaliza a
 *  `w_<32 hex>` para que sea un identificador válido en cualquier catálogo. */
export function workspaceSegment(workspaceId: string): string {
  const bare = workspaceId.trim().replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(bare)) {
    throw new OpaqueNamespaceError(
      `workspaceId no es un uuid: ${JSON.stringify(workspaceId)}. El namespace físico ` +
        'se pinea de forma permanente; no se acuña sobre un id que no se reconoce.',
    );
  }
  // D·5 · La forma sale del derivador. Es LA MISMA que el prefijo de la cara, y
  // eso ya estaba dicho aquí y en `catalog-tenant.ts` («un solo vocabulario para
  // el inquilino») — ahora también es el mismo código, que es lo que impide que
  // dejen de coincidir.
  return prefijoDeCara(bare);
}

/** ¿Está el canary encendido para este workspace?
 *
 *  `LAKEHOUSE_OPAQUE_NS_WORKSPACES` = lista de ids separada por comas, o `*` para
 *  todos. Canary por WORKSPACE y no global a propósito: el namespace se pinea al
 *  nacer la tabla, así que el alcance del error es «las tablas nuevas de este
 *  workspace», no «las tablas nuevas de la plataforma». */
export function opaqueNamespaceEnabled(
  workspaceId: string,
  env: NamespaceEnv = process.env,
): boolean {
  const raw = (env.LAKEHOUSE_OPAQUE_NS_WORKSPACES ?? '').trim();
  if (!raw) return false;
  if (raw === '*') return true;
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .some((id) => id.toLowerCase() === workspaceId.trim().toLowerCase());
}

/**
 * El namespace OPACO de un workspace, o `null` si no procede acuñarlo.
 *
 * Devuelve `null` —y el llamante cae al espejo de siempre— cuando el canary está
 * apagado para ese workspace o cuando falta `LAKEHOUSE_ENV`. **Las dos condiciones
 * tienen que darse**: un solo interruptor no basta para algo que se pinea.
 *
 * LANZA (no devuelve null) si el canary está encendido pero la configuración es
 * inválida. La distinción importa: «no procede» es un estado normal; «procede pero
 * está mal configurado» es un error que hay que ver, no un fallback silencioso.
 */
export function opaqueNamespaceFor(
  workspaceId: string | null | undefined,
  env: NamespaceEnv = process.env,
): string | null {
  if (!workspaceId) return null;
  if (!opaqueNamespaceEnabled(workspaceId, env)) return null;
  const token = environmentToken(env);
  if (!token) return null; // canary encendido pero sin entorno declarado → no se acuña
  // ⭐⭐⭐ UN SOLO NIVEL (2026-08-16) · `{env}_{tenant}`, no `{env}.{tenant}`.
  //
  // ⛔⛔ El punto hacía el namespace MULTINIVEL, y eso es lo que impedía NACER: el hook
  // `createTable` → `importTable` → `loadTable` de Gravitino **aplana** el namespace —
  // crea en `prod.w_<hex>.t` y relee en `prod.t`—, no se encuentra a sí mismo y
  // devuelve **500 con la tabla ya creada**. Medido en las dos direcciones el 08-16:
  // la tabla existe en el namespace real (200) y no en el aplanado (404).
  //
  // ⭐ Y el 504 de 30 s del editor era el MISMO fallo: un 5xx es reintentable para el
  // cliente Iceberg de Spark, que reintentaba con backoff hasta que el proxy cortaba.
  // Una causa, dos síntomas —el `CREATE` roto y la sesión envenenada—.
  //
  // Medido: con un solo nivel, `createTable` devuelve **200 en 0,8 s**.
  //
  // ⚠️ Lo que se pierde: `{env}` deja de ser un nodo PADRE en el catálogo, así que ya
  // no agrupa visualmente. Sigue separando entornos —es un prefijo del identificador,
  // y `prod_…` nunca colisiona con `test_…`—, que es lo único que se le pedía.
  //
  // ⚠️ NO hay migración, y no hace falta: el namespace se PINEA por tabla en
  // `datasets.iceberg_namespace`. Las que nacieron con punto siguen leyéndose donde
  // están; sólo las nuevas nacen sanas. Es el mismo mecanismo por el que se pasó del
  // espejo al opaco sin mover un byte.
  return `${token}_${workspaceSegment(workspaceId)}`;
}
