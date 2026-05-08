// app/api/sdk/v1/datasets/[nameOrId]/rows/route.ts
//
// GET /api/sdk/v1/datasets/{nameOrId}/rows?limit=&offset=
// Auth: Authorization: Bearer <kernel JWT>
// Accept: application/json (default) → 200 DatasetRowsResponse
// Accept: application/x-ndjson         → 200 streaming NDJSON body
//
// Two materialisation paths share the same URL:
//
//   · JSON pagination (default): one page per call, offset+limit
//     bounded. The kernel's read_table() iterates pages until
//     hasMore=false. Memory bounded by limit (server) + page size
//     (kernel).
//
//   · NDJSON streaming (Phase 3.2 hardening): server iterates the
//     full dataset row-by-row in keyset order and pushes each row
//     as one NDJSON line on a chunked transfer-encoded response.
//     Kernel reads with httpx.stream + iter_lines, builds DataFrame
//     chunks incrementally — peak memory is bounded by chunk size
//     regardless of dataset row count. Suitable for million-row
//     reads that would OOM the kernel under the legacy path.
//
// The writer (lib/workers/polling/dataset-writer.ts) UPSERTs on
// (dataset_id, row_index), so at any moment the table holds rows
// from the latest transaction only. We don't filter by
// transaction_id — there's exactly one to pick from.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { normalizeColumns } from '@/lib/sdk/columnTypes';
import { sdkError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel, type ResolvedDataset } from '@/lib/sdk/resolveDatasetForKernel';
import type { DatasetRow, DatasetRowsResponse } from '@/lib/sdk/types';

const DEFAULT_LIMIT = 10_000;
const MAX_LIMIT = 100_000;

// Streaming chunk size: how many rows we pull per Supabase round-trip
// while iterating the dataset. A larger value cuts roundtrips at the
// cost of holding more rows in memory between chunks; 10k matches
// the legacy page size and works well in practice.
const STREAM_CHUNK_ROWS = 10_000;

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

    // Branch on Accept header. Streaming wins when the kernel asks
    // for it; everyone else gets the legacy paginated JSON.
    const accept = (req.headers.get('accept') || '').toLowerCase();
    if (accept.includes('application/x-ndjson')) {
      return streamNdjson(ds);
    }

    // ── Legacy paginated JSON path ────────────────────────────────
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

    // Fetch one extra row beyond the requested limit to compute hasMore
    // without a second COUNT round-trip.
    const rangeFrom = offset;
    const rangeTo = offset + limit; // inclusive — yields up to limit+1 rows
    const { data, error } = await supabaseAdmin
      .from('dataset_rows')
      .select('row_index, transaction_id, data')
      .eq('dataset_id', ds.id)
      .order('row_index', { ascending: true })
      .range(rangeFrom, rangeTo);

    if (error) {
      return sdkError('INTERNAL_ERROR', `dataset_rows read failed: ${error.message}`);
    }

    const list = data ?? [];
    const hasMore = list.length > limit;
    const trimmed = hasMore ? list.slice(0, limit) : list;

    const rows: DatasetRow[] = trimmed.map((r) => {
      const cell = (r as { data: unknown }).data;
      return cell && typeof cell === 'object' ? (cell as DatasetRow) : {};
    });
    const transactionId =
      trimmed.length > 0
        ? String((trimmed[0] as { transaction_id: unknown }).transaction_id ?? '')
        : '';

    const res: DatasetRowsResponse = {
      id: ds.id,
      name: ds.name,
      schema: normalizeColumns(ds.schema),
      rows,
      rowCount: ds.rowCount,
      hasMore,
      transactionId,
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
// Streams the full dataset's rows in keyset-paginated chunks. Each
// chunk is written as N consecutive NDJSON lines (one JSON object
// per row, terminated by '\n'). The kernel reads them with
// httpx.stream + iter_lines and builds DataFrame slabs incrementally.
//
// Headers we set:
//
//   Content-Type: application/x-ndjson
//   X-Node-Schema:        base64(JSON of normalised SdkColumn[])
//   X-Node-Row-Count:     declared row count (stat — actual count
//                          on stream may differ if a write races)
//   X-Node-Transaction-Id: last committed transaction id
//
// The schema header lets the kernel typecast the resulting frame
// without a second round-trip to /schema. Base64 keeps it ASCII-safe
// for HTTP header restrictions.
//
// ReadableStream-based; runs in the Node runtime where Supabase's
// admin client is available. Each pull() phase fetches one chunk
// and enqueues one batch of NDJSON lines. Memory bounded by
// STREAM_CHUNK_ROWS at any moment.

function streamNdjson(ds: ResolvedDataset): NextResponse {
  const schemaJson = JSON.stringify(normalizeColumns(ds.schema));
  const schemaB64 = Buffer.from(schemaJson, 'utf-8').toString('base64');

  const encoder = new TextEncoder();
  let cursor = -1; // exclusive lower bound on row_index for the next page
  let lastTxnId = '';
  let done = false;

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (done) {
        controller.close();
        return;
      }

      // Keyset pagination: WHERE row_index > cursor ORDER BY row_index
      // LIMIT N. Indexed by the (dataset_id, row_index) UNIQUE
      // constraint — O(log N) per chunk regardless of dataset size.
      const { data, error } = await supabaseAdmin
        .from('dataset_rows')
        .select('row_index, transaction_id, data')
        .eq('dataset_id', ds.id)
        .gt('row_index', cursor)
        .order('row_index', { ascending: true })
        .limit(STREAM_CHUNK_ROWS);

      if (error) {
        // Surface as a chunked error sentinel — the kernel parses
        // the trailing line and raises NodeError. Closing the stream
        // here would otherwise look like a clean EOF.
        controller.enqueue(
          encoder.encode(
            JSON.stringify({
              __node_stream_error__: true,
              error: 'INTERNAL_ERROR',
              message: error.message,
            }) + '\n',
          ),
        );
        controller.close();
        done = true;
        return;
      }

      if (!data || data.length === 0) {
        controller.close();
        done = true;
        return;
      }

      let lastIndex = cursor;
      let chunkText = '';
      for (const r of data) {
        const cell = (r as { data: unknown }).data;
        if (cell && typeof cell === 'object') {
          chunkText += JSON.stringify(cell) + '\n';
        }
        const idx = (r as { row_index: number }).row_index;
        if (typeof idx === 'number' && idx > lastIndex) lastIndex = idx;
        const tx = (r as { transaction_id: unknown }).transaction_id;
        if (typeof tx === 'string' && tx) lastTxnId = tx;
      }
      controller.enqueue(encoder.encode(chunkText));

      cursor = lastIndex;

      // If we received fewer than the chunk size, we're at the tail.
      // Emit the last chunk and close on the next pull.
      if (data.length < STREAM_CHUNK_ROWS) {
        done = true;
      }
    },
  });

  return new NextResponse(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      'X-Node-Schema': schemaB64,
      'X-Node-Row-Count': String(ds.rowCount),
      // Initial transaction id from the dataset pointer; the actual
      // tx of the rows on the wire is updated as we stream and
      // surfaces on the last row's metadata if the kernel cares.
      'X-Node-Transaction-Id': ds.currentTransactionId ?? lastTxnId,
    },
  });
}
