// app/api/semantic/dq-trends/route.ts
// ═══════════════════════════════════════════════════════════════════
// Las SERIES TEMPORALES de la vista «Tests de calidad» — las dos tarjetas
// que faltaban del Resumen de OpenMetadata:
//   · «Estado de Casos de Prueba» → 3 series (Éxito · Abortado · Fallido)
//   · «Métricas de Incidentes»    → 4 series (Abiertos · Resueltos ·
//                                   Tiempo de Respuesta · Tiempo de resolución)
//
// Va SEPARADA de `dq-report` a propósito: aquélla son 5 agregaciones
// instantáneas y ésta son 7 histogramas por día. Juntarlas haría que las dos
// primeras tarjetas —las que ya funcionan— esperasen a las siete consultas
// nuevas. Dos rutas, dos ritmos de carga.
//
// Mismo motor que dq-report: UN endpoint
//   GET /api/v1/dataQuality/testSuites/dataQualityReport
// y lo único que cambia es `q` + `index` + `aggregationQuery`.
//
// Todo lo de abajo —el índice, la spec de agregación, los términos del filtro,
// el `calendar_interval=day` pegado con `&` dentro del propio parámetro— es
// LITERAL de `rest/dataQualityDashboardAPI.ts` de OM 1.13.3
// (fetchTestCaseStatusMetricsByDays · fetchCountOfIncidentStatusTypeByDays ·
// fetchIncidentTimeMetrics). No se ha «mejorado» nada: una spec inventada
// devuelve 200 con datos vacíos, que es el peor fallo posible aquí.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { dataQualityReport, openMetadataStatus } from '@/lib/semantic/openmetadata/client';

/** El rango por defecto de su barra: últimos 30 días, de inicio de día a fin
 *  de día (PROFILER_FILTER_RANGE.last30days + getStartOfDayInMillis /
 *  getEndOfDayInMillis). Se calcula en el servidor y se DEVUELVE, para que la
 *  vista pinte el rango real en vez de un rótulo fijo que puede mentir. */
function defaultRange(): { startTs: number; endTs: number } {
  const now = new Date();
  const end = new Date(now); end.setHours(23, 59, 59, 999);
  const start = new Date(now); start.setDate(start.getDate() - 30); start.setHours(0, 0, 0, 0);
  return { startTs: start.getTime(), endTs: end.getTime() };
}

const byDay = 'bucketName=byDay:aggType=date_histogram:field=timestamp&calendar_interval=day';

const AGG = {
  /** El recuento de la serie de estados viaja en `testCase.fullyQualifiedName`
   *  —otro nombre de campo engañoso, como `originEntityFQN` en dq-report. */
  testCaseStatus: `${byDay},bucketName=newIncidents:aggType=cardinality:field=testCase.fullyQualifiedName`,
  incidentType: `${byDay},bucketName=newIncidents:aggType=cardinality:field=stateId`,
  incidentTime:
    `${byDay},bucketName=metrics:aggType=nested:path=metrics,` +
    'bucketName=byName:aggType=terms:field=metrics.name.keyword,' +
    'bucketName=avgValue:aggType=avg:field=metrics.value',
} as const;

const range = (r: { startTs: number; endTs: number }) =>
  ({ range: { timestamp: { lte: r.endTs, gte: r.startTs } } });

/** Serie de resultados por estado. Índice `testCaseResult` — NO `testCase`:
 *  aquí se cuenta cada EJECUCIÓN, no cada prueba. */
const statusQuery = (status: string, r: { startTs: number; endTs: number }) =>
  JSON.stringify({ query: { bool: { must: [{ term: { testCaseStatus: status } }, range(r)] } } });

/** Serie de incidentes por tipo de resolución. Índice `testCaseResolutionStatus`. */
const incidentQuery = (type: string, r: { startTs: number; endTs: number }) =>
  JSON.stringify({
    query: { bool: { must: [{ term: { testCaseResolutionStatusType: type } }, range(r)] } },
  });

/** Serie de tiempos. El filtro por métrica es `nested` porque `metrics` es un
 *  array anidado en el documento — un `term` plano no casaría nada. */
const timeQuery = (metric: string, r: { startTs: number; endTs: number }) =>
  JSON.stringify({
    query: {
      bool: {
        must: [
          range(r),
          {
            nested: {
              path: 'metrics',
              query: { bool: { must: [{ match: { 'metrics.name.keyword': metric } }] } },
            },
          },
        ],
      },
    },
  });

export async function GET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const r = defaultRange();
  const status = openMetadataStatus();
  if (!status.enabled) {
    return NextResponse.json({ disabled: status.reason, range: r, status: null, incidents: null });
  }

  // Siete agregaciones, cada una con su propio destino de fallo: un widget
  // caído no apaga la tarjeta entera. Mismo criterio que dq-report.
  const [success, aborted, failed, open, resolved, responseTime, resolutionTime] =
    await Promise.allSettled([
      dataQualityReport({ q: statusQuery('Success', r), index: 'testCaseResult', aggregationQuery: AGG.testCaseStatus }),
      dataQualityReport({ q: statusQuery('Aborted', r), index: 'testCaseResult', aggregationQuery: AGG.testCaseStatus }),
      dataQualityReport({ q: statusQuery('Failed', r),  index: 'testCaseResult', aggregationQuery: AGG.testCaseStatus }),
      dataQualityReport({ q: incidentQuery('New', r),      index: 'testCaseResolutionStatus', aggregationQuery: AGG.incidentType }),
      dataQualityReport({ q: incidentQuery('Resolved', r), index: 'testCaseResolutionStatus', aggregationQuery: AGG.incidentType }),
      dataQualityReport({ q: timeQuery('timeToResponse', r),   index: 'testCaseResolutionStatus', aggregationQuery: AGG.incidentTime }),
      dataQualityReport({ q: timeQuery('timeToResolution', r), index: 'testCaseResolutionStatus', aggregationQuery: AGG.incidentTime }),
    ]);

  // Las filas se devuelven CRUDAS. El `+cur['testCase.fullyQualifiedName']` lo
  // hace cada widget, igual que en el original — para que el port siga siendo
  // comparable línea a línea con el suyo.
  const series = (x: PromiseSettledResult<{ data: Record<string, string>[] }>) => ({
    rows: x.status === 'fulfilled' ? (x.value.data ?? []) : [],
    error: x.status === 'rejected' ? String((x.reason as Error)?.message ?? x.reason) : null,
  });

  return NextResponse.json({
    disabled: null,
    range: r,
    status: { success: series(success), aborted: series(aborted), failed: series(failed) },
    incidents: {
      open: series(open),
      resolved: series(resolved),
      responseTime: series(responseTime),
      resolutionTime: series(resolutionTime),
    },
  });
}
