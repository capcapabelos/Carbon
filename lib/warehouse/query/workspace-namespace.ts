// lib/warehouse/query/workspace-namespace.ts
// ============================================================================
// ⭐⭐ EL NAMESPACE DE LECTURA DE UN WORKSPACE — declarado, no adivinado.
// ============================================================================
//
// Approach: `docs/architecture/parser-plan-motor-approach.md` §6·decies.
//
// ── QUÉ RESUELVE, Y QUÉ NO ───────────────────────────────────────────────────
//
// Contesta **qué significa un nombre PELADO** para un inquilino: es el default de
// RESOLUCIÓN. ⚠️ **No** es dónde nace un dataset sin coordenada —eso es el default de
// COLOCACIÓN (`LAKEHOUSE_NAMESPACE`)— y confundirlos fue un error de encuadre que ya
// costó una vuelta. Databricks también los separa.
//
// Es el equivalente exacto del *workspace default catalog* de Databricks, cuya cadena
// de resolución es `USE CATALOG` (sesión) → config del cluster → **default del
// workspace**. Snowflake lo lleva incluso por usuario (`DEFAULT_NAMESPACE`).
//
// ── ⭐ POR QUÉ SE DECLARA Y NO SE DERIVA ────────────────────────────────────
//
// La tentación era derivarlo: *«el namespace donde este workspace tiene más tablas»*.
// Hoy daría `main.default` (84 de 114) y funcionaría. Pero **una derivación cambia
// sola**: el día que alguien cargue 200 tablas en otro esquema, el significado de todos
// los nombres pelados del inquilino se voltea **sin que nadie lo decida**. Un default
// que se mueve solo es peor que uno equivocado, porque no se puede razonar sobre él.
//
// ⇒ Vive en `workspaces.settings.defaultNamespace` (JSONB, ya existente: **sin
// migración**), y si no está, se cae al valor global —que el contrato declara
// TRANSITORIO— en vez de inventar uno.
//
// ── LA FORMA DEL VALOR ───────────────────────────────────────────────────────
//
// `catálogo.esquema`, que es literalmente lo que Index ya modela: `catalogs(name)` →
// `schemas(catalog_id, name)`, y `datasets.schema_id` poblado 114/114. El namespace
// Iceberg **no es un concepto paralelo**: es esa pareja, escrita con un punto.

import supabaseAdmin from '../../db/client';
import { NAMESPACE_POR_DEFECTO } from '../carbon-sql-contract';

/** TTL de la caché. Corto a propósito: un cambio de default es raro pero tiene que
 *  poder aplicarse sin reiniciar, y equivocarse durante un minuto es barato. */
const TTL_MS = 60_000;
const CACHE = new Map<string, { valor: string; hasta: number }>();

/** Sólo para tests. */
export function limpiarCacheNamespace() { CACHE.clear(); }

/** Forma admitida: `catalogo.esquema`. Se valida para no mandar basura a un `USE`. */
const FORMA = /^[A-Za-z_][\w$]*\.[A-Za-z_][\w$]*$/;

/**
 * El namespace que la sesión de este inquilino adopta al nacer.
 *
 * **Nunca lanza**: si Index no contesta se devuelve el global. Un fallo leyendo un
 * *ajuste* no puede impedir consultar — sería cambiar una comodidad por una caída.
 */
export async function namespaceDeLectura(workspaceId: string): Promise<string> {
  const ahora = Date.now();
  const c = CACHE.get(workspaceId);
  if (c && c.hasta > ahora) return c.valor;

  // `string`, no el literal: `NAMESPACE_POR_DEFECTO` es `as const` (bien: así el
  // contrato no se toca por accidente) y sin esto el global no se podría sustituir
  // por el declarado del inquilino, que es justo lo que esta función existe para hacer.
  let valor: string = NAMESPACE_POR_DEFECTO.resolucion;
  try {
    const { data } = await supabaseAdmin
      .from('workspaces')
      .select('settings')
      .eq('id', workspaceId)
      .maybeSingle();
    const declarado = (data as { settings?: Record<string, unknown> } | null)
      ?.settings?.defaultNamespace;
    if (typeof declarado === 'string' && FORMA.test(declarado.trim())) {
      valor = declarado.trim();
    } else if (declarado != null) {
      // Declarado pero con mala forma: se dice y se cae al global. Callarlo dejaría a
      // alguien convencido de haber configurado algo que no se aplica.
      console.log(`[ns-lectura] ⚠️ ws=${workspaceId} declara un defaultNamespace inválido (${String(declarado).slice(0, 40)}) — se usa ${valor}`);
    }
  } catch (e) {
    console.log(`[ns-lectura] ⚠️ no se pudo leer el ajuste de ws=${workspaceId} — se usa ${valor}`);
  }

  CACHE.set(workspaceId, { valor, hasta: ahora + TTL_MS });
  return valor;
}
