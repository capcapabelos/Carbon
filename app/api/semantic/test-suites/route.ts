// app/api/semantic/test-suites/route.ts
// ═══════════════════════════════════════════════════════════════════
// La lista de la pestaña «Suites de Pruebas» de OpenMetadata.
//   GET ?q=&kind=table|bundle&page=&pageSize= → { rows, total }
//
// Detrás: `GET /api/v1/dataQuality/testSuites/search/list`
// (`getListTestSuitesBySearch`), igual que su UI.
//
// ── Las dos sub-pestañas son UN parámetro ────────────────────────────
// «Suites de Tabla» y «Suites de Paquetes» no son dos endpoints: son
// `testSuiteType=basic|logical` sobre la misma llamada. Y `basic` lleva
// además `includeEmptyTestSuites=false` — una suite de tabla sin pruebas no
// es una suite, es una tabla. Literal de `TestSuites.component.tsx`.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { openMetadataStatus, searchTestSuites, OpenMetadataError } from '@/lib/semantic/openmetadata/client';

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
  const q = sp.get('q')?.trim();
  const isTable = (sp.get('kind') ?? 'table') === 'table';

  try {
    const res = await searchTestSuites({
      fields: 'owners,summary',
      limit: pageSize,
      offset: (page - 1) * pageSize,
      q: q ? `*${q}*` : undefined,
      testSuiteType: isTable ? 'basic' : 'logical',
      includeEmptyTestSuites: !isTable,
      sortField: 'lastResultTimestamp',
      sortType: 'desc',
    });

    return NextResponse.json({
      disabled: null,
      total: res.paging?.total ?? 0,
      error: null,
      rows: (res.data ?? []).map(s => ({
        id: s.id,
        // Una suite `basic` se PRESENTA con el FQN de su tabla, no con su
        // propio nombre — que es un `…_testSuite` generado y no dice nada.
        name: s.basic
          ? (s.basicEntityReference?.fullyQualifiedName ?? s.basicEntityReference?.name ?? s.name)
          : (s.displayName || s.name),
        fqn: s.fullyQualifiedName ?? null,
        basic: s.basic ?? false,
        total: s.summary?.total ?? 0,
        success: s.summary?.success ?? 0,
        failed: s.summary?.failed ?? 0,
        aborted: s.summary?.aborted ?? 0,
        owners: (s.owners ?? []).map(o => o.displayName || o.name || '').filter(Boolean),
      })),
    });
  } catch (e) {
    const msg = e instanceof OpenMetadataError ? `${e.status}: ${e.message}` : String(e);
    return NextResponse.json({ disabled: null, rows: [], total: 0, error: msg });
  }
}
