// app/api/data-map/graph/route.ts
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function GET(request: Request) {
  try {
    const userId = request.headers.get('X-User-Id');
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const [objRes, linkRes, patRes] = await Promise.allSettled([
      supabaseAdmin.from('objects').select('id, type_id, name, description, category, confidence, source_count, created_at, updated_at').eq('user_id', userId).order('updated_at', { ascending: false }).limit(500),
      supabaseAdmin.from('object_links').select('id, source_object_id, target_object_id, relationship_type, strength').eq('user_id', userId).limit(1000),
      supabaseAdmin.from('patterns').select('id, type, subtype, description, confidence, severity, status, metadata, created_at').eq('user_id', userId).in('status', ['new', 'acknowledged']).limit(100),
    ]);

    const objects = objRes.status === 'fulfilled' ? (objRes.value.data || []) : [];
    const links = linkRes.status === 'fulfilled' ? (linkRes.value.data || []) : [];
    const patterns = patRes.status === 'fulfilled' ? (patRes.value.data || []) : [];

    const ids = objects.map((o: any) => o.id).slice(0, 200);
    const [prRes, tgRes] = ids.length > 0 ? await Promise.allSettled([
      supabaseAdmin.from('object_properties').select('object_id, property_name, value').in('object_id', ids),
      supabaseAdmin.from('object_tags').select('object_id, tag').in('object_id', ids),
    ]) : [{ status: 'fulfilled', value: { data: [] } }, { status: 'fulfilled', value: { data: [] } }] as any;

    const props = prRes.status === 'fulfilled' ? ((prRes.value as any).data || []) : [];
    const tags = tgRes.status === 'fulfilled' ? ((tgRes.value as any).data || []) : [];

    const pm = new Map<string, Record<string, any>>();
    props.forEach((p: any) => { if (!pm.has(p.object_id)) pm.set(p.object_id, {}); pm.get(p.object_id)![p.property_name] = p.value; });
    const tm = new Map<string, string[]>();
    tags.forEach((t: any) => { if (!tm.has(t.object_id)) tm.set(t.object_id, []); tm.get(t.object_id)!.push(t.tag); });

    const enriched = objects.map((o: any) => ({ ...o, properties: pm.get(o.id) || {}, tags: tm.get(o.id) || [] }));
    const nm = new Map(objects.map((o: any) => [o.id, o.name]));
    const eLinks = links.map((l: any) => ({ ...l, source_name: nm.get(l.source_object_id), target_name: nm.get(l.target_object_id) }));

    return NextResponse.json({ success: true, data: { objects: enriched, links: eLinks, patterns } });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}