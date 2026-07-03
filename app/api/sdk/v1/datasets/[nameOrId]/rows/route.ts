// app/api/sdk/v1/datasets/[nameOrId]/rows/route.ts
//
// GET /api/sdk/v1/datasets/{nameOrId}/rows?limit=&offset=
// Auth: Authorization: Bearer <kernel JWT>
// Accept: application/json (default) → 200 DatasetRowsResponse
// Accept: application/x-ndjson         → 200 streaming NDJSON body
//
// Enchufe del Data Space: la lectura pasa por la facade `loadItemForConsumption`
// (una sola puerta). El router resuelve identidad + puntero + modo + frescura +
// overlay de branch (claim `br` → dataset_branch_rows, plano PG) + fallback. Esta
// ruta ya NO habla dataset_rows/dataset_branch_rows a mano — es consumidor puro.
//
// Dos materialisaciones comparten la URL:
//
//   · JSON pagination (default): una página por llamada, offset+limit posicional
//     (contrato externo de la SDK v1). El kernel itera páginas hasta hasMore=false.
//     Servido por handle.read({offset, limit}) — offset nativo en PG, emulado en
//     Iceberg. Memory bounded por limit.
//
//   · NDJSON streaming: handle.stream() itera el dataset en orden keyset por
//     __row_index, memory-bounded, y cada fila sale como una línea NDJSON. Para
//     lecturas de millones de filas que reventarían la memoria del kernel.
//
// La resolución nombre→id (con las semánticas de error específicas de la SDK:
// WORKSPACE_MISMATCH vs DATASET_NOT_FOUND) sigue en resolveDatasetForKernel; a la
// facade se le pasa el datasetId ya resuelto + la branch del JWT.

import { NextRequest, NextResponse } from 'next/server';

import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { normalizeColumns } from '@/lib/sdk/columnTypes';
import { sdkError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type { DatasetRow, DatasetRowsResponse } from '@/lib/sdk/types';
import { loadItemForConsumption, BranchNotReadableError } from '@/lib/lakehouse/item-consumption';
import type { Row } from '@/lib/lakehouse/consumption-contract';

const DEFAULT_LIMIT = 10_000;
const MAX_LIMIT = 100_000;

export const GET = withSdkInstrumentation(
  'GET /datasets/:ref/rows',
  async (
    req: NextRequest,
    { params }: { params: Promise<{ nameOrId: string }> },
  ) => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;
    setSdkRequestScope({ workspaceId: auth.claims.ws });

    const { nameOrId } = await params;
    const ref = nameOrId.trim();
    if (!ref) {
      return sdkError('INVALID_INPUT', 'nameOrId is required');
    }

    const resolved = await resolveDatasetForKernel(ref, auth.claims.ws);
    if (resolved.kind === 'not_found') {
      return sdkError(
        'DATASET_NOT_FOUND',
        `No dataset matching "${ref}" in this workspace`,
      );
    }
    if (resolved.kind === 'workspace_mismatch') {
      return sdkError(
        'WORKSPACE_MISMATCH',
        "Dataset is not in the kernel's workspace",
      );
    }
    const ds = resolved.dataset;
    setSdkRequestScope({ datasetId: ds.id });

    const accept = (req.headers.get('accept') || '').toLowerCase();
    const wantStream = accept.includes('application/x-ndjson');

    // ── UNA puerta: la facade resuelve identidad + puntero + modo + frescura +
    //    overlay de branch (claim `br`) + fallback. El route ya no orquesta nada. ──
    let handle;
    try {
      handle = await loadItemForConsumption(
        { datasetId: ds.id, branchId: auth.claims.br },
        wantStream ? 'stream' : 'read',
        { readerId: 'sdk.rows', workspaceId: auth.claims.ws, userId: auth.claims.sub },
        { workspaceId: auth.claims.ws },
      );
    } catch (e) {
      // El router valida la legibilidad de la branch (archivada/inactiva) — mapeamos
      // su error tipado al código de dominio de la SDK.
      if (e instanceof BranchNotReadableError) {
        return sdkError('BRANCH_NOT_ACTIVE', e.message);
      }
      return sdkError('INTERNAL_ERROR', e instanceof Error ? e.message : 'read failed');
    }

    // ── NDJSON streaming ──────────────────────────────────────────
    if (wantStream) {
      return streamNdjson(
        handle.stream(),
        handle.schema,
        handle.rowCount ?? 0,
        handle.currentTransactionId ?? null,
      );
    }

    // ── Paginated JSON ────────────────────────────────────────────
    const url = new URL(req.url);
    const rawLimit = url.searchParams.get('limit');
    const rawOffset = url.searchParams.get('offset');
    const limit = rawLimit !== null ? Number(rawLimit) : DEFAULT_LIMIT;
    const offset = rawOffset !== null ? Number(rawOffset) : 0;
    if (!Number.isFinite(limit) || !Number.isInteger(limit) || limit <= 0 || limit > MAX_LIMIT) {
      return sdkError('INVALID_INPUT', `limit must be an integer in [1, ${MAX_LIMIT}]`);
    }
    if (!Number.isFinite(offset) || !Number.isInteger(offset) || offset < 0) {
      return sdkError('INVALID_INPUT', 'offset must be a non-negative integer');
    }

    // Over-fetch by one to compute hasMore without a second COUNT round-trip.
    let page;
    try {
      page = await handle.read({ offset, limit: limit + 1 });
    } catch (e) {
      return sdkError('INTERNAL_ERROR', e instanceof Error ? e.message : 'row read failed');
    }
    const hasMore = page.rows.length > limit;
    const rows = (hasMore ? page.rows.slice(0, limit) : page.rows) as DatasetRow[];

    const res: DatasetRowsResponse = {
      id: ds.id,
      name: ds.name,
      schema: normalizeColumns(handle.schema),
      rows,
      rowCount: handle.rowCount ?? 0,
      hasMore,
      transactionId: handle.currentTransactionId ?? '',
      pagination: { limit, offset },
    };
    return NextResponse.json(res, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  },
);


// ─────────────────────────────────────────────────────────────────
// NDJSON streaming response
// ─────────────────────────────────────────────────────────────────
//
// Drena el AsyncIterable de la facade (handle.stream(), keyset + memory-bounded) a
// líneas NDJSON — una por fila. La typing la lleva el kernel vía cabeceras:
//
//   Content-Type: application/x-ndjson
//   X-Node-Schema:         base64(JSON de SdkColumn[] normalizado)
//   X-Node-Row-Count:      row count declarado (stat)
//   X-Node-Transaction-Id: txn committed a la que apunta el acceso
//
// Un error a mitad de stream sale como una línea sentinela {__node_stream_error__}
// que el kernel parsea y eleva — cerrar el stream a secas parecería un EOF limpio.

function streamNdjson(
  rows: AsyncIterable<Row>,
  schema: unknown,
  rowCount: number,
  transactionId: string | null,
): NextResponse {
  const schemaJson = JSON.stringify(normalizeColumns(schema));
  const schemaB64 = Buffer.from(schemaJson, 'utf-8').toString('base64');

  const encoder = new TextEncoder();
  const iterator = rows[Symbol.asyncIterator]();

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) {
          controller.close();
          return;
        }
        if (value && typeof value === 'object') {
          controller.enqueue(encoder.encode(JSON.stringify(value) + '\n'));
        }
      } catch (e) {
        controller.enqueue(
          encoder.encode(
            JSON.stringify({
              __node_stream_error__: true,
              error: 'INTERNAL_ERROR',
              message: e instanceof Error ? e.message : 'stream failed',
            }) + '\n',
          ),
        );
        controller.close();
      }
    },
    async cancel() {
      await iterator.return?.(undefined);
    },
  });

  return new NextResponse(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      'X-Node-Schema': schemaB64,
      'X-Node-Row-Count': String(rowCount),
      'X-Node-Transaction-Id': transactionId ?? '',
    },
  });
}
