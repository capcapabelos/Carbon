// app/api/semantic/test-definitions/route.ts
// ═══════════════════════════════════════════════════════════════════
// El catálogo de la «Biblioteca de Pruebas» de OpenMetadata.
//   GET ?entityType=&platform=&after=&pageSize= → { rows, total, nextCursor }
//
// Detrás: `GET /api/v1/dataQuality/testDefinitions` (`getListTestDefinitions`).
//
// ── Por qué esta ruta pagina distinta a las otras tres ───────────────
// Las listas de casos, suites e incidentes tienen `…/search/list`, van por
// Elasticsearch y paginan por `offset`. Ésta NO tiene `search/list`: es el
// endpoint base de la entidad y pagina por CURSOR (`after`/`before`), que es
// como pagina el resto del API de OM. Uniformarlas inventando un `offset`
// habría dado una paginación que parece funcionar y se salta filas.
//
// ── Qué son estas filas, y por qué la sección importa ────────────────
// No son pruebas ejecutadas: son las REGLAS disponibles —el vocabulario con
// el que se escriben las pruebas de las otras secciones—. La instancia trae 25
// de fábrica (`provider: system`).
//
// ── Dos trampas de los filtros, MEDIDAS en la instancia viva ─────────
// Las dos fallan sin error: devuelven 200 y un resultado plausible.
//   1. El parámetro es `testPlatform`, en SINGULAR, aunque el campo de la
//      entidad sea `testPlatforms`. Con el plural: 25 filas (la lista entera)
//      en vez de 1 — un filtro que no filtra y no lo dice.
//   2. `entityType` distingue mayúsculas: `TABLE` → 9 filas, `table` → 0.
//      El valor bueno es el del enum (`COLUMN` / `TABLE`), no el de la
//      etiqueta.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { listTestDefinitions, openMetadataStatus, OpenMetadataError } from '@/lib/semantic/openmetadata/client';

const PAGE_SIZE_MAX = 100;

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const status = openMetadataStatus();
  if (!status.enabled) {
    return NextResponse.json({ disabled: status.reason, rows: [], total: 0, nextCursor: null, error: null });
  }

  const sp = req.nextUrl.searchParams;
  const pageSize = Math.min(parseInt(sp.get('pageSize') ?? '25', 10) || 25, PAGE_SIZE_MAX);

  try {
    const res = await listTestDefinitions({
      limit: pageSize,
      after: sp.get('after') || undefined,
      entityType: sp.get('entityType') || undefined,
      testPlatform: sp.get('platform') || undefined,
    });

    return NextResponse.json({
      disabled: null,
      total: res.paging?.total ?? 0,
      // `after` ausente = última página. La vista lo usa para apagar el botón,
      // no para adivinar cuántas páginas quedan: con cursores no se sabe.
      nextCursor: res.paging?.after ?? null,
      error: null,
      rows: (res.data ?? []).map(d => ({
        id: d.id,
        name: d.displayName || d.name,
        fqn: d.fullyQualifiedName ?? null,
        description: d.description ?? null,
        entityType: d.entityType ?? null,
        platforms: d.testPlatforms ?? [],
        // OM pinta `enabled ?? true`: una definición sin el campo está activa.
        enabled: d.enabled ?? true,
        // Su tabla NO enseña estos tres. Se añaden porque son lo que hace
        // útil un catálogo de reglas: con qué dimensión cuenta la regla (es el
        // puente con la tarjeta «Dimensiones de Datos»), qué parámetros pide y
        // si es del sistema o la escribió alguien.
        dimension: d.dataQualityDimension ?? null,
        parameters: (d.parameterDefinition ?? []).map(p => p.displayName || p.name).filter(Boolean),
        provider: d.provider ?? null,
      })),
    });
  } catch (e) {
    const msg = e instanceof OpenMetadataError ? `${e.status}: ${e.message}` : String(e);
    return NextResponse.json({ disabled: null, rows: [], total: 0, nextCursor: null, error: msg });
  }
}
