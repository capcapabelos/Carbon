// app/api/projects/media-set/route.ts
//
// POST /api/projects/media-set  (multipart/form-data)
//   fields: projectId, parentId?, name?, schemaLabel?, multimodal?,
//           file (repeated — one per media item)
//   → 201 { file: <project_files row>, datasetId }
//
// Creates a DELIBERATE, browse-visible media set from files uploaded in
// Project & Files. The whole create + rollback flow (shared with the
// unstructured-dataset upload) lives in lib/projects/fileBackedDatasetUpload.

import { NextRequest } from 'next/server';
import { handleFileBackedDatasetUpload } from '@/lib/projects/fileBackedDatasetUpload';

export async function POST(request: NextRequest) {
  return handleFileBackedDatasetUpload(request, 'media_set');
}
