// ═══════════════════════════════════════════════════════════════════
// lib/governance/catalog-tenant.ts
//
// C5 · **CÓMO DECLARA UN MOTOR EN NOMBRE DE QUÉ INQUILINO PREGUNTA.**
//
// ── EL PROBLEMA, MEDIDO ────────────────────────────────────────────
// La cara sacaba el inquilino del NOMBRE del namespace (`{env}.w_{workspace}`,
// la forma opaca de N·1). Pero los namespaces vivos son `main.default` y
// `main.test` — el canary opaco nunca se encendió — así que **toda operación de
// namespace devolvía 403**. Y hay un caso que ninguna forma de nombre arregla:
// `listNamespaces` (el `SHOW SCHEMAS` de cualquier motor) **no lleva namespace**,
// así que no hay nombre del que sacar nada.
//
// ── LA SOLUCIÓN, Y NO ES NUESTRA: ES DE LA SPEC ────────────────────
// Iceberg REST ya tiene un mecanismo para esto y se llama `prefix`. El motor
// pide `/v1/config?warehouse=<X>`, el catálogo le contesta con un `prefix`, y a
// partir de ahí **todas** sus rutas lo llevan: `/v1/{prefix}/namespaces/…`.
// Lakekeeper lo usa para su warehouse-id; nosotros lo usamos para el inquilino.
//
//   warehouse (lo que el motor configura) = `w_<workspace sin guiones>`
//   prefix    (lo que la cara le devuelve) = el mismo `w_<…>`
//
// **Tres cosas se ganan, y la tercera es la que cierra el agujero:**
//   · el inquilino viaja en TODAS las operaciones, incluida `listNamespaces`;
//   · la gobernanza deja de depender del nombre del namespace ⇒ `main.default`
//     sigue valiendo tal cual y la migración N·1 deja de ser un bloqueante;
//   · el motor declara el inquilino **explícitamente**. Un plano que adivina el
//     inquilino es uno que un día sirve al que no era — la misma decisión que ya
//     se tomó en el plano de control de C4 (`?workspace=`).
//
// ⚠️ Y lo que NO cambia: el prefijo declara, **no autoriza**. Decir `w_<X>` no
// da acceso a `X` — lo da el grant. Un prefijo sin grants recibe 403 en todo,
// que es el comportamiento de una puerta fail-closed.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
// ⭐ D·5 · El ÚNICO sitio que compone la coordenada del inquilino. Ver
// docs/architecture/tenencia-derivada-approach.md y `check:tenencia-derivada`.
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';

/** El prefijo de inquilino: `w_` + uuid sin guiones. La MISMA forma que el
 *  segmento de tenant de `opaque-namespace.ts`, a propósito: un solo vocabulario
 *  para el inquilino en el namespace físico y en la ruta de la cara. */
const TENANT_PREFIX_RE = /^w_([0-9a-f]{32})$/i;

/** `w_7b500f4d…` → `7b500f4d-cd7b-…`. `null` si no tiene la forma — y ese `null`
 *  NIEGA: un inquilino que no se sabe leer no se sirve. */
export function workspaceFromPrefix(prefix: string | null | undefined): string | null {
  const m = TENANT_PREFIX_RE.exec((prefix ?? '').trim());
  if (!m) return null;
  const h = m[1]!.toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** El prefijo de un workspace — lo que la cara devuelve en `/v1/config`. */
export function tenantPrefix(workspaceId: string): string | null {
  const bare = workspaceId.trim().replace(/-/g, '').toLowerCase();
  // D·5 · La forma sale del derivador; el `null` se queda aquí porque es el
  // contrato de ESTA función —«un inquilino que no se sabe leer no se sirve»— y
  // el derivador, en cambio, lanza. Convertir uno en otro es la traducción.
  return /^[0-9a-f]{32}$/.test(bare) ? prefijoDeCara(bare) : null;
}

/**
 * Los namespaces físicos que Index gobierna para un inquilino.
 *
 * ⭐ Es lo que permite que `listNamespaces` **no filtre por nombre sino por
 * pertenencia**: el catálogo destino tiene namespaces que no son de nadie de
 * este inquilino (`bench`, `datasets`…), y una puerta que los enseña está
 * filtrando el dato pero no su FORMA — que es la mitad del mapa de por dónde
 * atacar.
 *
 * Devuelve los namespaces de PRIMER NIVEL, que es la unidad que lista la spec:
 * de `main.default` y `main.test` sale `main`.
 */
export async function governedNamespaces(workspaceId: string): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('iceberg_namespace')
    .eq('workspace_id', workspaceId)
    .not('iceberg_namespace', 'is', null);
  // Igual que en el resto del camino de autorización: un error de lectura NO se
  // traduce a «no hay namespaces». Un fail-open silencioso al revés —enseñar
  // nada— es igual de malo: el motor concluiría que el warehouse está vacío.
  if (error) throw new Error(`governedNamespaces: ${error.message}`);

  const out = new Set<string>();
  for (const r of data ?? []) {
    const ns = (r.iceberg_namespace as string | null)?.trim();
    if (!ns) continue;
    out.add(ns.split('.')[0]!);
  }
  return out;
}

/**
 * Filtra la respuesta de `listNamespaces` a lo que es del inquilino.
 *
 * Función PURA: la respuesta de la spec es `{ namespaces: [["main"], …] }`, y un
 * namespace anidado llega como varios niveles. Se juzga por el PRIMERO, que es
 * el que `governedNamespaces` conoce.
 */
export function filterNamespacesResponse(body: unknown, permitidos: ReadonlySet<string>): unknown {
  if (!body || typeof body !== 'object') return body;
  const b = body as { namespaces?: unknown };
  if (!Array.isArray(b.namespaces)) return body;
  return {
    ...b,
    namespaces: b.namespaces.filter(
      (ns) => Array.isArray(ns) && typeof ns[0] === 'string' && permitidos.has(ns[0]),
    ),
  };
}
