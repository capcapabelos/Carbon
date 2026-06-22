// app/api/projects/media-set/route.ts
//
// POST /api/projects/media-set
//   · application/json → create an EMPTY, fully-configured media set from the
//     "Create media set" wizard (schema + transaction + retention config; no
//     items yet). Body: { projectId, parentId?, name?, schemaType?,
//     schemaLabel?, primaryFormat?, additionalFormats?, transactionPolicy?,
//     retention? }.
//   · multipart/form-data → create a media set from files uploaded in
//     Project & Files. Fields: projectId, parentId?, name?, schemaLabel?,
//     multimodal?, file (repeated — one per media item).
//   → 201 { file: <project_files row>, datasetId }
//
// Both create the same DELIBERATE, browse-visible artifact. The create +
// rollback flow lives in lib/projects/fileBackedDatasetUpload.

import { NextRequest } from 'next/server';
import { handleFileBackedDatasetUpload, handleMediaSetCreate } from '@/lib/projects/fileBackedDatasetUpload';

export async function POST(request: NextRequest) {
  const contentType = request.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return handleMediaSetCreate(request);
  }
  return handleFileBackedDatasetUpload(request, 'media_set');
}
