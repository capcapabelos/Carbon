// app/api/raw_data/route.ts
/**
 * Raw Data API — reads from data_signals table
 *
 * The data_signals table is the central data store that ALL ingestion paths
 * write to. This route reads from it for the DatasetDetailView.
 *
 * WHO WRITES TO data_signals:
 *
 * ┌─────────────────────────────────────────────────────────────────────┐
 * │ DB SERVICES (postgresql, mysql, oracle, supabase, sqlserver, etc.) │
 * │                                                                    │
 * │  base-polling-worker.handleFullSync()                              │
 * │    → generateTableProfile() → markdown document                    │
 * │    → workerDb.batchUpsertDataSignals()                             │
 * │    source_id pattern: {service}:{userId}:profile:{tableName}       │
 * │    source_table: {service}_profile_{tableName}                     │
 * │                                                                    │
 * │  base-polling-worker.handleIncrementalSync()                       │
 * │    → workerDb.upsertDataSignal() (same source_id, updated content) │
 * ├────────────────────────────────────────────────────────────────────┤
 * │ OAUTH / WEBHOOK SERVICES (gmail, slack, shopify, meta, etc.)       │
 * │                                                                    │
 * │  data-ingestion-worker                                             │
 * │    → Full path (communication): spam check + Gemini extraction     │
 * │    → Light path (structured): entity extraction only               │
 * │    → supabaseAdmin.from('data_signals').upsert()                   │
 * │    source_id: varies by source                                     │
 * ├────────────────────────────────────────────────────────────────────┤
 * │ BOX / NOTION / DRIVE                                               │
 * │                                                                    │
 * │  PUT /api/integrations/{service}/{endpoint}                        │
 * │    → Downloads content → supabaseAdmin.from('data_signals').upsert │
 * │    source_id: box_file_{fileId}, notion_page_{pageId}, etc.        │
 * ├────────────────────────────────────────────────────────────────────┤
 * │ API TOKEN SERVICES (cloudflare, hubspot, figma)                    │
 * │                                                                    │
 * │  {service}-polling worker (auto-discovery on connect)              │
 * │    → Probes API → generates markdown → data_signals                │
 * │    source_id: {service}:{userId}:profile:{resource}                │
 * └────────────────────────────────────────────────────────────────────┘
 *
 * AFTER data_signals, the pipeline-worker reads signals with status='indexed'
 * and runs them through the Reasoner (reason()) which:
 *   → Creates entities/links in the knowledge graph
 *   → Generates inferences (patterns table)
 *   → Creates proposed_actions
 *   → Emits real-time events via Redis Pub/Sub
 *   → Updates signal status to 'processed'
 *
 * This API reads raw_content REGARDLESS of status (indexed or processed)
 * because the raw data is always preserved.
 *
 * ENDPOINTS:
 *   GET /api/raw_data?userId=X&sourceId=Y              → exact match
 *   GET /api/raw_data?userId=X&service=Z&table=W       → DB profile lookup
 *   GET /api/raw_data?userId=X&sourceTable=T            → all signals for a source_table
 *   GET /api/raw_data?userId=X                          → latest 50 signals
 */

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const userId = sp.get('userId');

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  const sourceId = sp.get('sourceId');
  const service = sp.get('service');
  const table = sp.get('table');
  const sourceTable = sp.get('sourceTable');
  const name = sp.get('name'); // Name-based search for non-DB sources

  let query = supabaseAdmin
    .from('data_signals')
    .select('source_id, source_table, raw_content, summary, category, richness_score, entities, metadata, status, created_at, updated_at')
    .eq('user_id', userId);

  if (sourceId) {
    // Exact source_id match
    query = query.eq('source_id', sourceId);
  } else if (service && table) {
    // DB profile lookup: {service}:{userId}:profile:{table}
    query = query.eq('source_id', `${service}:${userId}:profile:${table}`);
  } else if (name) {
    // Name-based search for Box/Notion/Drive files
    // Searches source_id ILIKE '%name%' — catches patterns like:
    //   box_file_{id} (where filename is in raw_content or metadata)
    //   notion_page_{id}
    //   drive_file_{id}
    //   {service}:{userId}:profile:{name}
    query = query.or(
      `source_id.ilike.%${name}%,metadata->>file_name.ilike.%${name}%,metadata->>table_name.ilike.%${name}%`
    ).order('updated_at', { ascending: false }).limit(5);
  } else if (sourceTable) {
    // All signals for a source_table
    query = query.eq('source_table', sourceTable).order('updated_at', { ascending: false }).limit(50);
  } else {
    // Latest signals for the user
    query = query.order('updated_at', { ascending: false }).limit(50);
  }

  const { data, error } = await query;

  if (error) {
    console.error('[Raw Data API] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    signals: data || [],
    count: data?.length || 0,
  });
}