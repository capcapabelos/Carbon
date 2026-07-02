// app/api/dataspaces/catalog/route.ts
// ═══════════════════════════════════════════════════════════════════
// Dataspaces — navegar el catálogo DSP de un partner (consumer side).
//   GET ?counterPartyAddress=<dsp>&counterPartyId=<id>
// Devuelve los datasets ofertados (assetId + offerId) para negociar.
// (Fase 3 Iteración 2. El endpoint de NUESTRO conector va por env.)
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { edcExecutor } from '@/lib/executors/services/edc.executor';

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = request.nextUrl.searchParams;
  const counterPartyAddress = sp.get('counterPartyAddress');
  const counterPartyId = sp.get('counterPartyId') ?? 'provider';
  if (!counterPartyAddress) {
    return NextResponse.json({ error: 'counterPartyAddress is required' }, { status: 400 });
  }

  const r = await edcExecutor.execute({
    resource: 'catalog', operation: 'browse',
    parameters: {},
    credentials: { counterPartyId, counterPartyAddress },
    userId: ctx.userId,
  });
  if (!r.success) return NextResponse.json({ error: r.error }, { status: 502 });

  return NextResponse.json({ datasets: r.data?.datasets ?? [], catalog: r.data?.catalog });
}
