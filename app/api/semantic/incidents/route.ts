// app/api/semantic/incidents/route.ts
// ═══════════════════════════════════════════════════════════════════
// La lista del «Gestor de Incidentes» de OpenMetadata.
//   GET ?status=&q=&page=&pageSize= → { rows, total }
//
// Detrás: `GET /api/v1/dataQuality/testCases/testCaseIncidentStatus/search/list`
// (`getListTestCaseIncidentStatusFromSearch`), la misma que su UI.
//
// ── El parámetro que decide si la pantalla dice la verdad ────────────
// `latest=true`. Un incidente en OM no es una fila: es un ciclo de vida
// (New → Ack → Assigned → Resolved) donde cada transición se guarda como un
// documento con el mismo `stateId`. Sin `latest`, la lista enseña el mismo
// incidente hasta cuatro veces y el recuento total miente. Va puesto por
// defecto en el cliente (`searchIncidents`), no aquí, para que no se pueda
// olvidar desde ninguna llamada.
//
// ── Lo que esta pantalla NO hace, y por qué ──────────────────────────
// En OM el estado, la severidad y el asignado se editan EN LA TABLA. Aquí son
// de sólo lectura, y no por falta de tiempo: el bot de Carbon tiene una
// política que le permite leer toda la metadata y escribir sólo
// configuración (decisión N2-bis del runbook). Editar un incidente es
// escribir metadata ⇒ 403. Cuando esa frontera se mueva, se mueve en la
// política primero y en esta pantalla después.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { openMetadataStatus, searchIncidents, OpenMetadataError } from '@/lib/semantic/openmetadata/client';

const PAGE_SIZE_MAX = 100;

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

  try {
    const res = await searchIncidents({
      limit: pageSize,
      offset: (page - 1) * pageSize,
      testCaseResolutionStatusType: sp.get('status') || undefined,
      assignee: sp.get('assignee') || undefined,
      sortField: 'timestamp',
      sortType: 'desc',
    });

    return NextResponse.json({
      disabled: null,
      total: res.paging?.total ?? 0,
      error: null,
      rows: (res.data ?? []).map(i => {
        const fqn = i.testCaseReference?.fullyQualifiedName ?? '';
        return {
          id: i.id ?? i.stateId ?? fqn,
          // El nombre de la prueba y su tabla salen los DOS del mismo FQN
          // (`servicio.bd.esquema.tabla.nombrePrueba`): las cuatro primeras
          // partes son la tabla, la última la prueba. Es lo que hace su
          // `getPartialNameFromTableFQN(…, [Service, Database, Schema, Table])`.
          testCase: i.testCaseReference?.displayName || i.testCaseReference?.name || null,
          testCaseFqn: fqn || null,
          table: fqn ? fqn.split('.').slice(0, 4).join('.') : null,
          timestamp: i.timestamp ?? null,
          status: i.testCaseResolutionStatusType ?? null,
          severity: i.severity ?? null,
          assignee: i.testCaseResolutionStatusDetails?.assignee?.displayName
            || i.testCaseResolutionStatusDetails?.assignee?.name || null,
        };
      }),
    });
  } catch (e) {
    const msg = e instanceof OpenMetadataError ? `${e.status}: ${e.message}` : String(e);
    return NextResponse.json({ disabled: null, rows: [], total: 0, error: msg });
  }
}
