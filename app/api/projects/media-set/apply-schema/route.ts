// app/api/projects/media-set/apply-schema/route.ts
//
// POST /api/projects/media-set/apply-schema  Body: { datasetId }
//   → 200 { columnCount, rowCount, skipped }   schema inferred + materialised
//   → 422 { error:'unsupported', message }      no file can be tabularized
//
// "Apply a schema" for the unstructured-dataset detail view: turns the raw
// file collection into a table when the files are CSV/TSV/Excel/JSON, and
// rejects collections of non-tabularizable files (images, PDFs…) honestly.

import { NextRequest } from 'next/server';
import { handleApplyDatasetSchema } from '@/lib/projects/applyDatasetSchema';

export async function POST(request: NextRequest) {
  return handleApplyDatasetSchema(request);
}
