// ═══════════════════════════════════════════════════════════════════
// app/api/omni-search/route.ts — Unified workspace search
//
// GET /api/omni-search?userId=xxx&q=term&limit=8
//
// Searches across:
//   - object_types (name ILIKE)
//   - objects (name ILIKE, cross-type, with type name/color)
//   - project_files (name ILIKE, excludes trashed)
//
// Returns: { objectTypes[], objects[], files[] }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('userId');
  const q = searchParams.get('q')?.trim();
  const limit = Math.min(parseInt(searchParams.get('limit') || '8', 10), 20);

  if (!userId || !q || q.length < 2) {
    return NextResponse.json({ objectTypes: [], objects: [], files: [] });
  }

  const pattern = `%${q}%`;

  try {
    // Run all 3 queries in parallel
    const [typesRes, objectsRes, filesRes] = await Promise.all([
      // 1. Object types
      supabaseAdmin
        .from('object_types')
        .select('id, name, plural_name, color, icon, status')
        .eq('created_by', userId)
        .neq('status', 'archived')
        .ilike('name', pattern)
        .order('name')
        .limit(limit),

      // 2. Objects (with type info via join)
      supabaseAdmin
        .from('objects')
        .select('id, name, object_type_id, properties, object_types!inner(name, color, icon)')
        .eq('user_id', userId)
        .neq('status', 'archived')
        .ilike('name', pattern)
        .order('name')
        .limit(limit),

      // 3. Project files
      supabaseAdmin
        .from('project_files')
        .select('id, name, type, project_id, parent_id, metadata, url')
        .eq('created_by', userId)
        .eq('trash_status', 'active')
        .ilike('name', pattern)
        .order('name')
        .limit(limit),
    ]);

    // Map object types
    const objectTypes = (typesRes.data || []).map((t: any) => ({
      id: t.id,
      name: t.name,
      pluralName: t.plural_name,
      color: t.color || '#2d72d2',
      icon: t.icon,
      status: t.status,
    }));

    // Map objects with type name/color/icon from join
    const objects = (objectsRes.data || []).map((o: any) => {
      const ot = o.object_types;
      return {
        id: o.id,
        name: o.name,
        objectTypeId: o.object_type_id,
        objectTypeName: ot?.name || '',
        objectTypeColor: ot?.color || '#2d72d2',
        objectTypeIcon: ot?.icon || 'cube',
      };
    });

    // Map files
    const files = (filesRes.data || []).map((f: any) => ({
      id: f.id,
      name: f.name,
      type: f.type,
      projectId: f.project_id,
      parentId: f.parent_id,
      url: f.url,
      metadata: f.metadata || null,
    }));

    return NextResponse.json({ objectTypes, objects, files });
  } catch (err: any) {
    console.error('[OmniSearch API] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
