// app/api/semantic/test-cases/route.ts
// ═══════════════════════════════════════════════════════════════════
// La lista de la pestaña «Casos de Prueba» de OpenMetadata.
//   GET ?q=&status=&type=&platform=&dimension=&page=&pageSize= → { rows, total }
//
// Detrás va `GET /api/v1/dataQuality/testCases/search/list`, que es la que usa
// su UI (`getListTestCaseBySearch`) — NO `/dataQuality/testCases` a secas.
// La diferencia no es cosmética: `search/list` pasa por Elasticsearch y es la
// única que acepta los filtros de la barra y el `sortField`. La otra devuelve
// la lista sin filtrar, y el filtrado «funcionaría» silenciosamente mal.
//
// ── Lo que se proyecta, y por qué ────────────────────────────────────
// La entidad `TestCase` de OM trae ~40 campos. La tabla pinta siete. Se
// proyecta aquí para no mandar el resto al navegador: la agregación se hace
// donde están los datos, no en el cliente. Mismo criterio que
// `api/semantic/observability`.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { openMetadataStatus, searchTestCases, OpenMetadataError } from '@/lib/semantic/openmetadata/client';

/** `DEFAULT_SORT_ORDER` de `constants/profiler.constant.ts`, literal. */
const SORT = { sortField: 'testCaseResult.timestamp', sortType: 'desc' };

/** Los campos que su UI pide en esta pantalla (TabSpecificField.*). */
const FIELDS = 'testCaseResult,testSuite,incidentId';

const PAGE_SIZE_MAX = 100;

/** `entityLink` de OM: `<#E::table::main.default.ventas::columns::importe>`.
 *  De ahí salen las dos columnas «Tabla» y «Columna» de su tabla — no hay
 *  campos separados para eso, hay que partirlo. Literal de
 *  `utils/EntityLink` (getEntityFQN + getColumnNameFromEntityLink). */
function splitEntityLink(link: string | undefined): { table: string | null; column: string | null } {
  if (!link) return { table: null, column: null };
  const parts = link.replace(/^<#E::/, '').replace(/>$/, '').split('::');
  // parts = [entityType, fqn, ('columns', name)?]
  const table = parts[1] ?? null;
  const column = parts[2] === 'columns' ? (parts[3] ?? null)?.replace(/\+/g, ' ') ?? null : null;
  return { table, column };
}

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const status = openMetadataStatus();
  if (!status.enabled) {
    return NextResponse.json({ disabled: status.reason, rows: [], total: 0, error: null });
  }

  const sp = req.nextUrl.searchParams;
  const pageSize = Math.min(parseInt(sp.get('pageSize') ?? '25', 10) || 25, PAGE_SIZE_MAX);
  const page = Math.max(parseInt(sp.get('page') ?? '1', 10) || 1, 1);
  const q = sp.get('q')?.trim();

  try {
    const res = await searchTestCases({
      ...SORT,
      fields: FIELDS,
      limit: pageSize,
      offset: (page - 1) * pageSize,
      includeAllTests: true,
      // Su barra de búsqueda envuelve el término en comodines: `*texto*`.
      q: q ? `*${q}*` : undefined,
      testCaseStatus: sp.get('status') || undefined,
      testCaseType: sp.get('type') || undefined,
      testPlatforms: sp.get('platform') || undefined,
      dataQualityDimension: sp.get('dimension') || undefined,
    });

    return NextResponse.json({
      disabled: null,
      total: res.paging?.total ?? 0,
      error: null,
      rows: (res.data ?? []).map(tc => {
        const { table, column } = splitEntityLink(tc.entityLink);
        return {
          id: tc.id,
          name: tc.displayName || tc.name,
          fqn: tc.fullyQualifiedName ?? null,
          status: tc.testCaseResult?.testCaseStatus ?? null,
          // El «Motivo de fallo/aborto» sólo se pinta cuando NO es éxito —
          // en un caso verde el `result` es el valor medido, no un motivo.
          result: tc.testCaseResult?.result ?? null,
          lastRun: tc.testCaseResult?.timestamp ?? null,
          table,
          column,
          testSuite: tc.testSuite?.displayName || tc.testSuite?.name || null,
          // Presencia de incidente abierto. La GESTIÓN del incidente (estado,
          // severidad, asignado) es la sección «Gestor de Incidentes», que
          // todavía no está portada — aquí sólo se dice si lo hay.
          incidentId: tc.incidentId ?? null,
        };
      }),
    });
  } catch (e) {
    const msg = e instanceof OpenMetadataError ? `${e.status}: ${e.message}` : String(e);
    return NextResponse.json({ disabled: null, rows: [], total: 0, error: msg });
  }
}
