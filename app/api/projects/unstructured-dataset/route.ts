// app/api/projects/unstructured-dataset/route.ts
//
// POST /api/projects/unstructured-dataset  (multipart/form-data)
//   fields: projectId, parentId?, name?, file (repeated)
//   → 201 { file: <project_files row>, datasetId }
//
// Creates a DELIBERATE, browse-visible unstructured dataset (the `th` glyph in
// intermediate grey) from files uploaded in Project & Files — the second
// destination of the "Upload files" flow, alongside the media set. Structurally
// identical to a media set; the shared create + rollback flow lives in
// lib/projects/fileBackedDatasetUpload.

import { NextRequest } from 'next/server';
import { handleFileBackedDatasetUpload } from '@/lib/projects/fileBackedDatasetUpload';

export async function POST(request: NextRequest) {
  return handleFileBackedDatasetUpload(request, 'unstructured_dataset');
}
