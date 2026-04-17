// app/api/projects/upload/route.ts
/**
 * File Upload API — upload files to a project folder
 *
 * POST /api/projects/upload (multipart/form-data)
 *   Fields: userId, projectId, parentId (optional), file (File)
 *   → Uploads to Supabase Storage bucket "project-files"
 *   → Creates a project_files record
 *   → Returns { file: { id, name, ... }, url: publicUrl }
 */

import { NextRequest, NextResponse } from 'next/server';
// Storage admin operations (createBucket / listBuckets) require the
// service role — Storage policies are managed separately. We keep the
// admin client for those, and use supabaseRLS for project_files writes
// so RLS enforces tenant isolation at the DB layer.
import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const BUCKET = 'project-files';

export async function POST(request: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const formData = await request.formData();

    const projectId = formData.get('projectId') as string;
    const parentId = (formData.get('parentId') as string) || null;
    const file = formData.get('file') as File;

    if (!projectId || !file) {
      return NextResponse.json(
        { error: 'projectId and file are required' },
        { status: 400 }
      );
    }

    // ── Ensure bucket exists (create if not) ──
    const { data: buckets } = await supabaseAdmin.storage.listBuckets();
    const bucketExists = buckets?.some(b => b.name === BUCKET);
    if (!bucketExists) {
      await supabaseAdmin.storage.createBucket(BUCKET, { public: false });
    }

    // ── Upload to Supabase Storage ──
    const fileName = file.name;
    const fileExt = fileName.split('.').pop() || '';
    const storagePath = `${userId}/${projectId}/${parentId || 'root'}/${Date.now()}-${fileName}`;

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const { data: uploadData, error: uploadError } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(storagePath, buffer, {
        contentType: file.type || 'application/octet-stream',
        upsert: false,
      });

    if (uploadError) {
      console.error('[Upload] Storage error:', uploadError);
      return NextResponse.json(
        { error: `Storage upload failed: ${uploadError.message}` },
        { status: 500 }
      );
    }

    // ── Get public/signed URL ──
    const { data: urlData } = supabaseAdmin.storage
      .from(BUCKET)
      .getPublicUrl(storagePath);

    const publicUrl = urlData?.publicUrl || '';

    // ── Create project_files record (RLS-scoped: WITH CHECK enforces user_id = session) ──
    const { data: fileRecord, error: dbError } = await supabaseRLS
      .from('project_files')
      .insert({
        project_id: projectId,
        workspace_id: workspaceId,
        created_by: userId,
        parent_id: parentId || null,
        name: fileName,
        type: 'file',
        size_bytes: file.size,
        mime_type: file.type || '',
        url: publicUrl,
        metadata: {
          storage_path: storagePath,
          original_name: fileName,
          extension: fileExt,
        },
      })
      .select()
      .single();

    if (dbError) {
      console.error('[Upload] DB error:', dbError);
      // Try to clean up the uploaded file
      await supabaseAdmin.storage.from(BUCKET).remove([storagePath]);
      return NextResponse.json(
        { error: `Database record failed: ${dbError.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({ file: fileRecord, url: publicUrl }, { status: 201 });
  } catch (err: any) {
    console.error('[Upload] Unexpected error:', err);
    return NextResponse.json(
      { error: err.message || 'Upload failed' },
      { status: 500 }
    );
  }
}
