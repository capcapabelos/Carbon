// app/api/semantic/dq-report/route.ts
// ═══════════════════════════════════════════════════════════════════
// El motor de la vista «Tests de calidad» de OpenMetadata, proxyado.
//   GET → { coverage, health, status, dimension }
//
// Existe porque el token del bot es de SERVIDOR: los widgets portados corren
// en el navegador y no pueden llevarlo. Su `rest/dataQualityDashboardAPI` los
// llama directo desde el cliente; nosotros interponemos esta ruta.
//
// ── Todos los widgets son UN endpoint ────────────────────────────────
//   GET /api/v1/dataQuality/testSuites/dataQualityReport
//       ?q=<query ES>&index=<idx>&aggregationQuery=<spec>
// Lo único que cambia entre widgets es la spec de agregación. Verificado en
// vivo contra 1.13.3.
//
// Las specs y los filtros son LITERALES de su código
// (rest/dataQualityDashboardAPI.ts + utils/DataQuality/DataQualityUtils.tsx),
// incluida la rareza de que el recuento viaje en campos llamados
// `originEntityFQN` / `fullyQualifiedName`.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { dataQualityReport, openMetadataStatus } from '@/lib/semantic/openmetadata/client';

/** buildDataQualityDashboardFilters, literal: `unhealthy` añade este término.
 *  Los demás filtros (owner/tier/tag/glossary/dataProduct) se añadirán cuando
 *  se porte la barra de filtros — hoy la vista los pinta pero no filtran. */
const query = (unhealthy = false) =>
  JSON.stringify({
    query: {
      bool: {
        must: unhealthy ? [{ terms: { 'testCaseStatus.keyword': ['Failed', 'Aborted'] } }] : [],
      },
    },
  });

const AGG = {
  entityWithTests: 'bucketName=entityWithTests:aggType=cardinality:field=originEntityFQN',
  totalTables: 'bucketName=count:aggType=cardinality:field=fullyQualifiedName',
  status: 'bucketName=status:aggType=terms:field=testCaseResult.testCaseStatus',
  byDimension:
    'bucketName=dimension:aggType=terms:field=dataQualityDimension,' +
    'bucketName=status:aggType=terms:field=testCaseResult.testCaseStatus',
} as const;

export async function GET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const status = openMetadataStatus();
  if (!status.enabled) {
    return NextResponse.json({
      disabled: status.reason, coverage: null, health: null, status: null, dimension: null,
    });
  }

  // Cada agregación falla por su cuenta: un widget caído no apaga la vista.
  const [covered, totalTables, unhealthy, statusAgg, dimensionAgg] = await Promise.allSettled([
    dataQualityReport({ q: query(false), index: 'testCase', aggregationQuery: AGG.entityWithTests }),
    dataQualityReport({ q: query(false), index: 'table',    aggregationQuery: AGG.totalTables }),
    dataQualityReport({ q: query(true),  index: 'testCase', aggregationQuery: AGG.entityWithTests }),
    dataQualityReport({ q: query(false), index: 'testCase', aggregationQuery: AGG.status }),
    dataQualityReport({ q: query(false), index: 'testCase', aggregationQuery: AGG.byDimension }),
  ]);

  const rows = (r: PromiseSettledResult<{ data: Record<string, string>[] }>) =>
    r.status === 'fulfilled' ? (r.value.data ?? []) : [];
  const err = (r: PromiseSettledResult<unknown>) =>
    r.status === 'rejected' ? String((r.reason as Error)?.message ?? r.reason) : null;

  return NextResponse.json({
    disabled: null,
    // El `parseInt` sobre el campo que toca lo hace cada widget, igual que en
    // el original — no se normaliza aquí, para que el port siga siendo
    // comparable línea a línea con el suyo.
    coverage:  { covered: rows(covered), total: rows(totalTables), error: err(covered) ?? err(totalTables) },
    health:    { unhealthy: rows(unhealthy), covered: rows(covered), error: err(unhealthy) },
    status:    { rows: rows(statusAgg), error: err(statusAgg) },
    dimension: { rows: rows(dimensionAgg), error: err(dimensionAgg) },
  });
}
