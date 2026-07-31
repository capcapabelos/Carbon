// app/api/graphs/explorer/expand/route.ts
/**
 * GET /api/graphs/explorer/expand — ⛔ CERRADO (D·1).
 *
 * Expandía los vecinos de un nodo resolviendo cada salto con `resolveHop`, que emitía
 * SQL de Postgres contra `dataset_rows` (join por `data->>fromColumn`). Ese fichero
 * —`lib/graphs/pg-edge-resolver.ts`— se borró con el plano de datos legacy.
 *
 * No se sustituye por una lectura equivalente sobre Iceberg aquí: decidir SOBRE QUÉ
 * MOTOR compila el grafo es de la spec del plano Iceberg. Ver §7 de
 * docs/architecture/legacy-plane-removal.md.
 */

import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json(
    {
      error: 'graph_expand_closed',
      message:
        'La expansión de vecinos está cerrada: resolvía cada salto con SQL de Postgres ' +
        'sobre el plano de datos legacy, que ha sido retirado.',
      nodes: [],
      edges: [],
    },
    { status: 410, headers: { 'Cache-Control': 'no-store' } },
  );
}
