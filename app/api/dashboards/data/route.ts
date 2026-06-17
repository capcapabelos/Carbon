// app/api/dashboards/data/route.ts — v2.0 (workspace migration)
/**
 * Unified Data Source API for Dashboard Builder
 *
 * Single endpoint that fans out to existing tables/APIs:
 *   GET /api/dashboards/data?source=<type>[&params]
 *
 * v2.0: Clerk Organizations + RLS
 *   - Replaces `?userId=` with `requirePermission('view')` driven by the
 *     Clerk session JWT.
 *   - Tenant-scoped tables (datasets, objects, object_types, link_types,
 *     object_links, user_projects, project_files) now go through
 *     `supabaseRLS`. App-level `.eq('user_id', userId)` /
 *     `.eq('created_by', userId)` filters are gone — RLS enforces tenancy.
 *   - `supabaseAdmin` is dropped here: every table this route touches has
 *     workspace-aware RLS active, and there is no cross-tenant FK
 *     resolution to do.
 *
 * Sources:
 *   dataset       → Supabase: datasets table
 *   object_type   → Supabase: object_types + object_type_properties
 *   objects       → Supabase: objects (filtered by objectTypeId)
 *   link_type     → Supabase: link_types + join object_types for names
 *   object_links  → Supabase: object_links (filtered by objectId)
 *   knowledge     → Supabase: user_projects + project_files (twin folders)
 *   twin_graph    → Neo4j stats via existing model/twin logic
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { enrichDatasetsWithOrphanFlag } from '@/lib/datasets/orphan-rebirth';
import { KEEP_NON_INTERMEDIATE_DATASETS_OR } from '@/lib/datasets/intermediate';

// ============================================================================
// GET
// ============================================================================

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  const { searchParams } = new URL(request.url);
  const source = searchParams.get('source');

  if (!source) {
    return NextResponse.json({ error: 'source required (dataset|object_type|objects|link_type|object_links|knowledge|twin_graph)' }, { status: 400 });
  }

  try {
    switch (source) {
      // ──────────────────────────────────────────────────────────────────
      // DATASETS
      // ──────────────────────────────────────────────────────────────────
      case 'dataset': {
        const limit = parseInt(searchParams.get('limit') || '200', 10);
        // Mirror /api/datasets exactly. The Datasets tab is the proven
        // source of truth for "what datasets does this user/workspace see";
        // this endpoint must agree with it or the picker desyncs. That now
        // INCLUDES hiding intermediates (P-c): a dashboard is a downstream
        // consumer, and intermediates are utility-only (see
        // lib/datasets/intermediate.ts — the utility-only invariant). We
        // still surface every STATUS ('archived' / 'orphaned') — hiding
        // rows by status was the historical cause of empty pickers, and the
        // panel renders the OrphanIndicator for non-active rows.
        const { data, error } = await supabaseRLS
          .from('datasets')
          .select('*')
          .or(KEEP_NON_INTERMEDIATE_DATASETS_OR)
          .order('updated_at', { ascending: false })
          .limit(limit);

        if (error) {
          console.error('[dashboards/data] dataset SELECT failed:', error.message);
          throw error;
        }
        const items = data || [];
        console.log(`[dashboards/data] dataset list → ${items.length} rows for user ${userId}`);
        // Read-time orphan enrichment — overwrites status='orphaned' when
        // the credential is dead, so DataSourcePanel / DashboardBuilder
        // light up the OrphanIndicator without any frontend changes.
        await enrichDatasetsWithOrphanFlag(userId, items as any);
        return NextResponse.json({ items });
      }

      // ──────────────────────────────────────────────────────────────────
      // OBJECT TYPES
      // ──────────────────────────────────────────────────────────────────
      // Object types are enriched with their backing dataset's schema
      // (`dataset_schema`). Dashboards expose that schema — not the twin's
      // Cypher projection — as the source of truth for widget field binding.
      case 'object_type': {
        const { data, error } = await supabaseRLS
          .from('object_types')
          .select('id, name, plural_name, description, icon, color, dataset_id, dataset_name, record_count, property_count, status, primary_key_column, title_column')
          .eq('status', 'active')
          .order('name');

        if (error) throw error;
        const items = data || [];

        const datasetIds = Array.from(new Set(items.map(ot => ot.dataset_id).filter(Boolean))) as string[];
        let schemaById = new Map<string, { schema: any[]; status: string | null }>();
        if (datasetIds.length > 0) {
          // Narrow SELECT — only columns we actually consume. See the
          // comment on `case 'dataset'` above for why we avoid optional
          // columns like storage_backend / content_type here.
          const { data: backing } = await supabaseRLS
            .from('datasets')
            .select('id, schema, status')
            .in('id', datasetIds);
          for (const d of (backing || [])) {
            schemaById.set(d.id, {
              schema: d.schema || [],
              status: d.status,
            });
          }
        }

        // Batch-fetch ontology properties for every type in one round-trip.
        // The dashboard side wants the *semantic* schema (display names,
        // roles assigned in Model Manager) on top of the raw dataset
        // schema — that's what makes a widget bound to an object_type
        // feel ontologically aware vs raw-dataset.
        const typeIds = items.map(ot => ot.id);
        const propsByTypeId = new Map<string, Array<{
          column_name: string; display_name: string | null; data_type: string | null; role: string | null;
        }>>();
        if (typeIds.length > 0) {
          const { data: propRows } = await supabaseRLS
            .from('object_type_properties')
            .select('object_type_id, column_name, display_name, data_type, role, sort_order')
            .in('object_type_id', typeIds)
            .eq('enabled', true)
            .order('sort_order');
          for (const p of (propRows || [])) {
            const list = propsByTypeId.get(p.object_type_id) || [];
            list.push({
              column_name: p.column_name,
              display_name: p.display_name,
              data_type: p.data_type,
              role: p.role,
            });
            propsByTypeId.set(p.object_type_id, list);
          }
        }

        const enriched = items.map(ot => {
          const ds = ot.dataset_id ? schemaById.get(ot.dataset_id) : null;
          return {
            ...ot,
            dataset_schema: ds?.schema || [],
            dataset_status: ds?.status || null,
            properties: propsByTypeId.get(ot.id) || [],
          };
        });

        return NextResponse.json({ items: enriched });
      }

      // ──────────────────────────────────────────────────────────────────
      // OBJECTS (needs objectTypeId)
      // ──────────────────────────────────────────────────────────────────
      case 'objects': {
        const objectTypeId = searchParams.get('objectTypeId');
        if (!objectTypeId) {
          return NextResponse.json({ error: 'objectTypeId required for objects source' }, { status: 400 });
        }
        const limit = parseInt(searchParams.get('limit') || '100', 10);
        const { data, error } = await supabaseRLS
          .from('objects')
          .select('id, name, primary_key, properties, status, created_at')
          .eq('object_type_id', objectTypeId)
          .eq('status', 'active')
          .order('name')
          .limit(limit);

        if (error) throw error;
        return NextResponse.json({ items: data || [] });
      }

      // ──────────────────────────────────────────────────────────────────
      // LINK TYPES (with joined source/target type names)
      // ──────────────────────────────────────────────────────────────────
      case 'link_type': {
        const { data: links, error } = await supabaseRLS
          .from('link_types')
          .select('id, name, display_name, description, source_type_id, target_type_id, cardinality, status')
          .eq('status', 'active')
          .order('name');

        if (error) throw error;

        // Resolve type names
        const typeIds = new Set<string>();
        (links || []).forEach(lt => { typeIds.add(lt.source_type_id); typeIds.add(lt.target_type_id); });
        const idArr = Array.from(typeIds).filter(Boolean);

        let typeMap: Record<string, string> = {};
        if (idArr.length > 0) {
          const { data: types } = await supabaseRLS
            .from('object_types')
            .select('id, name')
            .in('id', idArr);
          (types || []).forEach(t => { typeMap[t.id] = t.name; });
        }

        const items = (links || []).map(lt => ({
          ...lt,
          source_type_name: typeMap[lt.source_type_id] || null,
          target_type_name: typeMap[lt.target_type_id] || null,
        }));

        return NextResponse.json({ items });
      }

      // ──────────────────────────────────────────────────────────────────
      // OBJECT LINKS (needs objectId)
      // ──────────────────────────────────────────────────────────────────
      case 'object_links': {
        const objectId = searchParams.get('objectId');
        if (!objectId) {
          return NextResponse.json({ error: 'objectId required for object_links source' }, { status: 400 });
        }
        const { data, error } = await supabaseRLS
          .from('object_links')
          .select('id, link_type_id, source_object_id, target_object_id, properties, confidence, created_at')
          .or(`source_object_id.eq.${objectId},target_object_id.eq.${objectId}`)
          .limit(200);

        if (error) throw error;
        return NextResponse.json({ items: data || [] });
      }

      // ──────────────────────────────────────────────────────────────────
      // KNOWLEDGE (Twin project folders)
      // ──────────────────────────────────────────────────────────────────
      case 'knowledge': {
        const parentId = searchParams.get('parentId');

        // Find the twin project
        const { data: projects } = await supabaseRLS
          .from('user_projects')
          .select('id, name')
          .ilike('name', '%Digital Twin%')
          .limit(1);

        const twinProject = projects?.[0];
        if (!twinProject) {
          return NextResponse.json({ items: [] });
        }

        // List folders/files — include metadata for snippet content + graph_label
        let query = supabaseRLS
          .from('project_files')
          .select('id, name, type, parent_id, size_bytes, auto_managed, metadata, graph_node_id, graph_label, sort_order, pinned, created_at, updated_at')
          .eq('project_id', twinProject.id)
          .neq('trash_status', 'trashed')
          .order('sort_order', { ascending: true })
          .order('type', { ascending: true })
          .order('name');

        if (parentId) {
          query = query.eq('parent_id', parentId);
        } else {
          query = query.is('parent_id', null);
        }

        const { data, error } = await query.limit(200);
        if (error) throw error;

        // Count children for folders
        const folders = (data || []).filter(f => f.type === 'folder');
        const folderIds = folders.map(f => f.id);
        let childCounts: Record<string, number> = {};
        if (folderIds.length > 0) {
          const { data: children } = await supabaseRLS
            .from('project_files')
            .select('parent_id')
            .in('parent_id', folderIds)
            .neq('trash_status', 'trashed');
          (children || []).forEach(c => {
            childCounts[c.parent_id] = (childCounts[c.parent_id] || 0) + 1;
          });
        }

        const items = (data || []).map(f => ({
          ...f,
          children_count: childCounts[f.id] || 0,
        }));

        return NextResponse.json({ items });
      }

      // ──────────────────────────────────────────────────────────────────
      // KNOWLEDGE TREE — folders with nested snippets (for sidebar tree view)
      // ──────────────────────────────────────────────────────────────────
      case 'knowledge_tree': {
        const { data: projects } = await supabaseRLS
          .from('user_projects')
          .select('id, name')
          .ilike('name', '%Digital Twin%')
          .limit(1);

        const twinProject = projects?.[0];
        if (!twinProject) {
          return NextResponse.json({ folders: [] });
        }

        // Get all folders
        const { data: allFolders } = await supabaseRLS
          .from('project_files')
          .select('id, name, type, parent_id, metadata, graph_node_id, graph_label, sort_order')
          .eq('project_id', twinProject.id)
          .eq('type', 'folder')
          .eq('auto_managed', true)
          .neq('trash_status', 'trashed')
          .order('sort_order')
          .order('name');

        // Get all snippets
        const { data: allSnippets } = await supabaseRLS
          .from('project_files')
          .select('id, name, type, parent_id, metadata, graph_node_id, graph_label, sort_order, pinned')
          .eq('project_id', twinProject.id)
          .eq('type', 'knowledge')
          .eq('auto_managed', true)
          .neq('trash_status', 'trashed')
          .order('sort_order')
          .order('name');

        // Build tree: group snippets by parent_id
        const snippetsByParent = new Map<string, any[]>();
        for (const s of (allSnippets || [])) {
          const pid = s.parent_id || '__root__';
          if (!snippetsByParent.has(pid)) snippetsByParent.set(pid, []);
          snippetsByParent.get(pid)!.push({
            id: s.id,
            name: s.name,
            type: s.type,
            category: s.metadata?.category || 'overview',
            description: s.metadata?.description || '',
            tags: s.metadata?.tags || [],
            graphNodeId: s.graph_node_id,
            graphLabel: s.graph_label,
            pinned: s.pinned,
            hasContent: !!(s.metadata?.content && s.metadata.content.length > 0),
          });
        }

        const folders = (allFolders || []).map(f => ({
          id: f.id,
          name: f.name,
          graphNodeId: f.graph_node_id,
          graphLabel: f.graph_label,
          purpose: f.metadata?.purpose || '',
          snippets: snippetsByParent.get(f.id) || [],
          snippetCount: (snippetsByParent.get(f.id) || []).length,
        }));

        return NextResponse.json({ folders, projectId: twinProject.id });
      }

      // ──────────────────────────────────────────────────────────────────
      // KNOWLEDGE PREVIEW — single snippet content for preview rendering
      // ──────────────────────────────────────────────────────────────────
      case 'knowledge_preview': {
        const snippetId = searchParams.get('id');
        if (!snippetId) {
          return NextResponse.json({ error: 'id required' }, { status: 400 });
        }

        const { data: snippet, error: sErr } = await supabaseRLS
          .from('project_files')
          .select('id, name, type, parent_id, metadata, graph_node_id, graph_label')
          .eq('id', snippetId)
          .maybeSingle();

        if (sErr || !snippet) {
          return NextResponse.json({ error: 'Snippet not found' }, { status: 404 });
        }

        return NextResponse.json({
          id: snippet.id,
          name: snippet.name,
          type: snippet.type,
          graphLabel: snippet.graph_label,
          graphNodeId: snippet.graph_node_id,
          description: snippet.metadata?.description || '',
          category: snippet.metadata?.category || 'overview',
          tags: snippet.metadata?.tags || [],
          focusEntities: snippet.metadata?.focusEntities || [],
          relatedEntities: snippet.metadata?.relatedEntities || [],
          suggestedPrompt: snippet.metadata?.suggestedPrompt || '',
          content: snippet.metadata?.content || [],
          healthScore: snippet.metadata?.healthScore,
          riskCategory: snippet.metadata?.riskCategory,
        });
      }

      // ──────────────────────────────────────────────────────────────────
      // TWIN GRAPH (Neo4j stats — aggregated)
      // ──────────────────────────────────────────────────────────────────
      case 'twin_graph': {
        // Proxy to existing twin API for stats
        // In production this calls Neo4j directly; here we aggregate from
        // the twin endpoint
        try {
          const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000';
          const resp = await fetch(`${baseUrl}/api/model/twin?scope=stats`, {
            headers: { 'Content-Type': 'application/json' },
          });
          if (resp.ok) {
            const twinData = await resp.json();
            return NextResponse.json({ stats: twinData.stats || twinData });
          }
        } catch {
          // Fallback: return empty stats
        }
        return NextResponse.json({ stats: { nodeCount: 0, edgeCount: 0, labelCount: 0 } });
      }

      // ──────────────────────────────────────────────────────────────────
      // PREVIEW — actual row data for table preview
      // Params: &id=<sourceId>&type=<dataset|objects|object_type>
      // ──────────────────────────────────────────────────────────────────
      case 'preview': {
        const id = searchParams.get('id');
        const previewType = searchParams.get('type') || 'dataset';
        const limit = Math.min(parseInt(searchParams.get('limit') || '50', 10), 200);

        if (!id) {
          return NextResponse.json({ error: 'id required for preview' }, { status: 400 });
        }

        // ── Dataset preview: query the dynamic table behind the dataset ──
        if (previewType === 'dataset') {
          // 1. Get dataset metadata to find storage_path / table name
          const { data: ds, error: dsErr } = await supabaseRLS
            .from('datasets')
            .select('id, name, storage_path, storage_backend, schema')
            .eq('id', id)
            .maybeSingle();

          if (dsErr || !ds) {
            return NextResponse.json({ rows: [], columns: [], error: 'Dataset not found' });
          }

          // The dataset rows are stored in a dynamic table named by storage_path
          // or in the convention: ds_<dataset_id_without_hyphens>
          const tableName = ds.storage_path || `ds_${ds.id.replace(/-/g, '')}`;

          try {
            // Try to query the dynamic dataset table
            const { data: rows, error: rowErr } = await supabaseRLS
              .from(tableName)
              .select('*')
              .limit(limit);

            if (rowErr) {
              // Fallback: try RPC or return schema-only
              return NextResponse.json({
                rows: [],
                columns: (ds.schema || []).map((c: any) => c.name || c.column_name),
                error: `Table ${tableName} not queryable: ${rowErr.message}`,
              });
            }

            const columns = rows && rows.length > 0
              ? Object.keys(rows[0])
              : (ds.schema || []).map((c: any) => c.name || c.column_name);

            return NextResponse.json({ rows: rows || [], columns });
          } catch (e: any) {
            return NextResponse.json({ rows: [], columns: (ds.schema || []).map((c: any) => c.name || c.column_name), error: e.message });
          }
        }

        // ── Objects preview: return actual object records with properties ──
        if (previewType === 'objects' || previewType === 'object_type') {
          // For object_type, id = the object_type_id — fetch its objects
          const objectTypeId = previewType === 'object_type' ? id : null;
          const objectId = previewType === 'objects' ? id : null;

          if (objectTypeId) {
            // Get properties schema first
            const { data: propDefs } = await supabaseRLS
              .from('object_type_properties')
              .select('column_name, display_name, data_type')
              .eq('object_type_id', objectTypeId)
              .eq('enabled', true)
              .order('sort_order');

            const columns = (propDefs || []).map((p: any) => p.display_name || p.column_name);
            const colKeys = (propDefs || []).map((p: any) => p.column_name);

            // Fetch actual objects
            const { data: objs, error: objErr } = await supabaseRLS
              .from('objects')
              .select('id, name, primary_key, properties')
              .eq('object_type_id', objectTypeId)
              .eq('status', 'active')
              .order('name')
              .limit(limit);

            if (objErr) {
              return NextResponse.json({ rows: [], columns, error: objErr.message });
            }

            // Flatten properties into row format
            const rows = (objs || []).map((o: any) => {
              const row: Record<string, any> = { _name: o.name, _pk: o.primary_key };
              colKeys.forEach((k: string) => { row[k] = o.properties?.[k] ?? null; });
              return row;
            });

            return NextResponse.json({ rows, columns: ['Name', 'Primary Key', ...columns] });
          }

          if (objectId) {
            // Single object — return its properties as a single-row table
            const { data: obj } = await supabaseRLS
              .from('objects')
              .select('id, name, primary_key, properties')
              .eq('id', objectId)
              .maybeSingle();

            if (!obj) return NextResponse.json({ rows: [], columns: [] });

            const props = obj.properties || {};
            const columns = ['Name', 'Primary Key', ...Object.keys(props)];
            const row: Record<string, any> = { Name: obj.name, 'Primary Key': obj.primary_key, ...props };
            return NextResponse.json({ rows: [row], columns });
          }

          return NextResponse.json({ rows: [], columns: [] });
        }

        return NextResponse.json({ rows: [], columns: [], error: `Preview not supported for type: ${previewType}` });
      }

      // ──────────────────────────────────────────────────────────────────
      // DASHBOARDS — all dashboard files across user's projects
      // ──────────────────────────────────────────────────────────────────
      case 'dashboards': {
        const { data, error } = await supabaseRLS
          .from('project_files')
          .select('id, project_id, name, type, metadata, pinned, created_at, updated_at')
          .eq('type', 'dashboard')
          .neq('trash_status', 'trashed')
          .order('updated_at', { ascending: false })
          .limit(100);

        if (error) throw error;
        return NextResponse.json({ items: data || [] });
      }

      default:
        return NextResponse.json({ error: `Unknown source: ${source}` }, { status: 400 });
    }
  } catch (err: any) {
    console.error('[dashboards/data] Error:', err);
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 });
  }
}
