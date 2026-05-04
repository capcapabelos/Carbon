// lib/datasets/resolveDatasetId.ts
//
// Resolve a "dataset-shaped" id to a concrete `datasets.id`. Pickers
// across the app (FileBrowserModal, search, etc.) hand over a
// `project_files.id` rather than the underlying `datasets.id`, and
// some legacy paths embed the id in `project_files.metadata`. This
// helper walks every fallback the codebase has accumulated:
//
//   1. The id IS already a datasets.id.
//   2. The id is a project_files.id whose metadata.{datasetId,dataset_id,
//      dataset_name} or source_id (or matching name) points at one.
//   3. The id matches a datasets.file_id (1:1 satellite).
//   4. The id matches a datasets.credential_id (rare legacy path).
//
// Uses the admin client on purpose: FK resolution may need to read
// across rows the caller's RLS scope wouldn't normally see. Tenancy
// is enforced by the *write* path that consumes the resolved id.
//
// Two near-identical inline copies exist in:
//   - app/api/model/route.ts
//   - app/api/model/objects/route.ts
// New call sites should import from here. Those two can be migrated
// over later if anyone wants the cleanup.

import supabaseAdmin from '@/lib/db/client';

export async function resolveDatasetId(
  rawId: string | null | undefined,
): Promise<string | null> {
  if (!rawId) return null;

  {
    const { data } = await supabaseAdmin
      .from('datasets')
      .select('id')
      .eq('id', rawId)
      .maybeSingle();
    if (data) return data.id;
  }

  {
    const { data: pf } = await supabaseAdmin
      .from('project_files')
      .select('id, name, source_id, metadata')
      .eq('id', rawId)
      .maybeSingle();
    if (pf) {
      const meta = pf.metadata as Record<string, any> | null;
      const embeddedId = meta?.datasetId || meta?.dataset_id;
      if (embeddedId) {
        const { data } = await supabaseAdmin
          .from('datasets')
          .select('id')
          .eq('id', embeddedId)
          .maybeSingle();
        if (data) return data.id;
      }
      if (meta?.dataset_name) {
        const { data } = await supabaseAdmin
          .from('datasets')
          .select('id')
          .eq('name', meta.dataset_name)
          .limit(1)
          .maybeSingle();
        if (data) return data.id;
      }
      {
        const { data } = await supabaseAdmin
          .from('datasets')
          .select('id')
          .eq('name', pf.name)
          .limit(1)
          .maybeSingle();
        if (data) return data.id;
      }
      if (pf.source_id) {
        const { data } = await supabaseAdmin
          .from('datasets')
          .select('id')
          .eq('id', pf.source_id)
          .maybeSingle();
        if (data) return data.id;
      }
      if (pf.source_id) {
        const { data } = await supabaseAdmin
          .from('datasets')
          .select('id')
          .eq('credential_id', pf.source_id)
          .eq('name', pf.name)
          .limit(1)
          .maybeSingle();
        if (data) return data.id;
      }
    }
  }

  {
    const { data } = await supabaseAdmin
      .from('datasets')
      .select('id')
      .eq('file_id', rawId)
      .limit(1)
      .maybeSingle();
    if (data) return data.id;
  }

  {
    const { data } = await supabaseAdmin
      .from('datasets')
      .select('id')
      .eq('credential_id', rawId)
      .limit(1)
      .maybeSingle();
    if (data) return data.id;
  }

  return null;
}
