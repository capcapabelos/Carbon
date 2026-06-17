// app/api/projects/media-set/append/route.ts
//
// POST /api/projects/media-set/append  (multipart/form-data)
//   fields: datasetId, file (repeated)
//   → 200 { datasetId, added }
//
// Adds files to an EXISTING file-backed dataset (media set OR unstructured
// dataset — the manifest shape is shared, mirroring the byte endpoint at
// media-set/item which both kinds already use). The "Import" action of the
// unstructured-dataset detail view reopens the upload modal and posts here.

import { NextRequest } from 'next/server';
import { handleFileBackedDatasetAppend } from '@/lib/projects/fileBackedDatasetUpload';

export async function POST(request: NextRequest) {
  return handleFileBackedDatasetAppend(request);
}
