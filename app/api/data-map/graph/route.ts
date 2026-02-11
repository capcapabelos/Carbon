// app/api/data-map/graph/route.ts
/**
 * Graph API v2.0 — Full Knowledge Graph + Ontology
 *
 * Returns the user's complete knowledge graph:
 * - Objects with properties and tags
 * - Links between objects
 * - Active patterns (inferences)
 * - Proposed actions
 * - Full ontology (types, link types, interfaces)
 * - Pending ontology proposals
 *
 * This is the primary data source for the Data Map canvas UI.
 *
 * v2.0 CHANGES:
 * - Added ontology data (types, link types, interfaces)
 * - Added pending ontology proposals
 * - Added proposed_actions from Reasoner
 * - Added graph health stats
 * - Fixed column names (relationship, not relationship_type)
 * - Added property_value column (was 'value')
 * - Uses is_current flag for temporal consistency
 */

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function GET(request: Request) {
  try {
    const userId = request.headers.get('X-User-Id');
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const objectLimit = parseInt(searchParams.get('objects') || '500', 10);
    const linkLimit = parseInt(searchParams.get('links') || '1000', 10);
    const includeOntology = searchParams.get('ontology') !== 'false'; // default true

    // ── Parallel fetch: graph data ──
    const [objRes, linkRes, patRes, actRes] = await Promise.allSettled([
      // Objects
      supabaseAdmin
        .from('objects')
        .select('id, type_id, name, description, category, confidence, source_count, created_at, updated_at')
        .eq('user_id', userId)
        .eq('is_current', true)
        .order('updated_at', { ascending: false })
        .limit(objectLimit),

      // Links (column is 'relationship', not 'relationship_type')
      supabaseAdmin
        .from('object_links')
        .select('id, source_object_id, target_object_id, relationship, strength')
        .eq('user_id', userId)
        .eq('is_current', true)
        .limit(linkLimit),

      // Active patterns (from Reasoner inferences)
      supabaseAdmin
        .from('patterns')
        .select('id, pattern_type, title, description, confidence, priority, status, involves_object_ids, metadata, created_at, expires_at')
        .eq('user_id', userId)
        .in('status', ['new', 'acknowledged'])
        .order('priority', { ascending: true })
        .limit(100),

      // Proposed actions (from Reasoner propositions)
      supabaseAdmin
        .from('proposed_actions')
        .select('id, action, rationale, execution_type, execution_details, priority, impact, involves_object_ids, status, created_at, expires_at')
        .eq('user_id', userId)
        .in('status', ['proposed'])
        .order('created_at', { ascending: false })
        .limit(50),
    ]);

    const objects = objRes.status === 'fulfilled' ? (objRes.value.data || []) : [];
    const links = linkRes.status === 'fulfilled' ? (linkRes.value.data || []) : [];
    const patterns = patRes.status === 'fulfilled' ? (patRes.value.data || []) : [];
    const actions = actRes.status === 'fulfilled' ? (actRes.value.data || []) : [];

    // ── Enrich objects with properties + tags ──
    const ids = objects.map((o: any) => o.id).slice(0, 300);

    const [prRes, tgRes] = ids.length > 0
      ? await Promise.allSettled([
          supabaseAdmin
            .from('object_properties')
            .select('object_id, property_name, property_value, confidence')
            .in('object_id', ids)
            .eq('is_current', true),
          supabaseAdmin
            .from('object_tags')
            .select('object_id, tag, category')
            .in('object_id', ids),
        ])
      : [
          { status: 'fulfilled' as const, value: { data: [] } },
          { status: 'fulfilled' as const, value: { data: [] } },
        ];

    const props = prRes.status === 'fulfilled' ? ((prRes.value as any).data || []) : [];
    const tags = tgRes.status === 'fulfilled' ? ((tgRes.value as any).data || []) : [];

    // Build property map: object_id → { prop_name: prop_value }
    const propMap = new Map<string, Record<string, any>>();
    for (const p of props) {
      if (!propMap.has(p.object_id)) propMap.set(p.object_id, {});
      propMap.get(p.object_id)![p.property_name] = p.property_value;
    }

    // Build tag map: object_id → [tag1, tag2, ...]
    const tagMap = new Map<string, Array<{ tag: string; category: string }>>();
    for (const t of tags) {
      if (!tagMap.has(t.object_id)) tagMap.set(t.object_id, []);
      tagMap.get(t.object_id)!.push({ tag: t.tag, category: t.category });
    }

    // Enrich objects
    const enrichedObjects = objects.map((o: any) => ({
      ...o,
      properties: propMap.get(o.id) || {},
      tags: tagMap.get(o.id) || [],
    }));

    // Enrich links with names
    const nameMap = new Map(objects.map((o: any) => [o.id, o.name]));
    const enrichedLinks = links.map((l: any) => ({
      ...l,
      source_name: nameMap.get(l.source_object_id) || null,
      target_name: nameMap.get(l.target_object_id) || null,
    }));

    // ── Ontology data (Phase 4) ──
    let ontology = null;
    if (includeOntology) {
      const [typesRes, linkTypesRes, interfacesRes, proposalsRes] = await Promise.allSettled([
        supabaseAdmin
          .from('ontology_types')
          .select('id, display_name, description, icon, color, expected_properties, typical_relationships, instance_count, avg_property_count, avg_link_count, discovery_confidence, parent_type_id, implements_interfaces, is_system, action_types')
          .or(`user_id.eq.${userId},user_id.eq._system`)
          .eq('is_active', true)
          .order('instance_count', { ascending: false }),

        supabaseAdmin
          .from('ontology_link_types')
          .select('id, display_name, description, source_type_id, target_type_id, cardinality, inverse_name, instance_count, discovery_confidence, is_system')
          .or(`user_id.eq.${userId},user_id.eq._system`)
          .eq('is_active', true),

        supabaseAdmin
          .from('ontology_interfaces')
          .select('id, display_name, description, required_properties, implementing_types, is_system')
          .or(`user_id.eq.${userId},user_id.eq._system`)
          .eq('is_active', true),

        supabaseAdmin
          .from('ontology_proposals')
          .select('id, proposal_type, target_type_id, secondary_type_id, proposed_changes, evidence, confidence, impact, auto_applicable, created_at, expires_at')
          .eq('user_id', userId)
          .eq('status', 'pending')
          .order('confidence', { ascending: false }),
      ]);

      ontology = {
        types: typesRes.status === 'fulfilled' ? (typesRes.value.data || []) : [],
        link_types: linkTypesRes.status === 'fulfilled' ? (linkTypesRes.value.data || []) : [],
        interfaces: interfacesRes.status === 'fulfilled' ? (interfacesRes.value.data || []) : [],
        proposals: proposalsRes.status === 'fulfilled' ? (proposalsRes.value.data || []) : [],
      };
    }

    // ── Graph health stats ──
    const typeDistribution: Record<string, number> = {};
    for (const o of objects) {
      const t = (o as any).type_id || 'untyped';
      typeDistribution[t] = (typeDistribution[t] || 0) + 1;
    }

    const health = {
      total_objects: objects.length,
      total_links: links.length,
      total_patterns: patterns.length,
      pending_actions: actions.length,
      untyped_objects: typeDistribution['untyped'] || 0,
      type_distribution: typeDistribution,
      pending_ontology_proposals: ontology?.proposals?.length || 0,
    };

    return NextResponse.json({
      success: true,
      data: {
        objects: enrichedObjects,
        links: enrichedLinks,
        patterns,
        actions,
        ontology,
        health,
      },
    });
  } catch (e: any) {
    console.error('[Graph API] Error:', e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}