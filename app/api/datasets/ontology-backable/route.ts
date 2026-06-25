// app/api/datasets/ontology-backable/route.ts
//
// POST /api/datasets/ontology-backable
// Body: { ids: string[] }   // any mix of datasets.id and project_files.id
//                           // (FileBrowserModal hands over either form)
// → 200 { nonBackable: string[] }
//
// Returns the subset of the given ids (in BOTH their dataset-id and
// file-id forms) that identify a dataset which CANNOT back an object
// type — because it holds at least one column whose type is not a valid
// ontology property type (Map / Array / Binary — the dataset-only
// physical shapes). The ontology layer can't persist those as
// properties, so such a dataset can't back a type.
//
// Used by FileBrowserModal (blockNonOntologyDatasets) to render those
// datasets non-selectable when picking a backing dataset for an object
// type. Source of truth for the rule is isOntologyAllowed from the
// global base-type catalog, so it never drifts as the catalog evolves.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { requireWorkspace } from '@/lib/graphs/auth';
import { isOntologyAllowed } from '@/lib/types/base-types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SchemaColumn {
  name: string;
  type: string;
}

export async function POST(req: NextRequest) {
  const ctx = await requireWorkspace();
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;

  let body: { ids?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 });
  }

  // Only UUIDs survive — both because non-UUID ids never match a dataset
  // and to keep the values safe to interpolate into the PostgREST `or`
  // filter below.
  const ids = Array.isArray(body.ids)
    ? [...new Set(body.ids.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)))]
    : [];
  if (ids.length === 0) return NextResponse.json({ nonBackable: [] });

  const list = ids.join(',');
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, file_id, schema')
    .eq('workspace_id', workspaceId)
    .or(`id.in.(${list}),file_id.in.(${list})`);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const nonBackable: string[] = [];
  for (const d of data ?? []) {
    const schema = (d.schema ?? []) as SchemaColumn[] | null;
    const blocked = Array.isArray(schema) && schema.some((c) => !isOntologyAllowed(c.type));
    if (blocked) {
      // Emit both identifier forms so the caller can match whichever id
      // it holds for the row (file id in the browse tree, dataset id on
      // some search paths).
      if (d.id) nonBackable.push(d.id);
      if (d.file_id) nonBackable.push(d.file_id);
    }
  }

  return NextResponse.json({ nonBackable });
}
