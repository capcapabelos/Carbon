// app/api/data-map/route.ts
/**
 * Data Map API — Fetches data_signals grouped by source_table for visualization.
 * Returns nodes (source groups) and their signals for the canvas map.
 * 
 * Auth: Uses X-User-Id header (same pattern as canvas-workflows).
 */

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function GET(request: Request) {
  try {
    const userId = request.headers.get('X-User-Id');
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized — missing X-User-Id header' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const limit = parseInt(searchParams.get('limit') || '500', 10);

    // 1. Fetch signals
    const { data: groups, error: groupError } = await supabaseAdmin
      .from('data_signals')
      .select('source_table, category, status, richness_score, created_at, updated_at, summary, source_id, metadata, entities, extraction_confidence')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (groupError) {
      console.error('[DataMap] Error fetching signals:', groupError);
      return NextResponse.json({ error: groupError.message }, { status: 500 });
    }

    // 2. Aggregate by source_table
    const sourceMap = new Map<string, {
      source_table: string;
      category: string;
      signal_count: number;
      avg_richness: number;
      statuses: Record<string, number>;
      last_updated: string;
      signals: Array<{
        source_id: string;
        summary: string | null;
        richness_score: number;
        category: string;
        status: string;
        extraction_confidence: number | null;
        created_at: string;
        entities: any;
        metadata: any;
      }>;
    }>();

    for (const row of (groups || [])) {
      const key = row.source_table;
      if (!sourceMap.has(key)) {
        sourceMap.set(key, {
          source_table: key,
          category: row.category,
          signal_count: 0,
          avg_richness: 0,
          statuses: {},
          last_updated: row.updated_at,
          signals: [],
        });
      }

      const group = sourceMap.get(key)!;
      group.signal_count++;
      group.avg_richness += row.richness_score || 0;
      group.statuses[row.status] = (group.statuses[row.status] || 0) + 1;

      if (row.updated_at > group.last_updated) {
        group.last_updated = row.updated_at;
      }

      group.signals.push({
        source_id: row.source_id,
        summary: row.summary,
        richness_score: row.richness_score,
        category: row.category,
        status: row.status,
        extraction_confidence: row.extraction_confidence,
        created_at: row.created_at,
        entities: row.entities,
        metadata: row.metadata,
      });
    }

    // 3. Finalize averages
    const nodes = Array.from(sourceMap.values()).map(group => ({
      ...group,
      avg_richness: Math.round((group.avg_richness / group.signal_count) * 10) / 10,
    }));

    // 4. Detect connections (shared entities between source_tables)
    const connections: Array<{ from: string; to: string; shared_entity: string; count: number }> = [];
    const entityIndex = new Map<string, Set<string>>();

    for (const node of nodes) {
      for (const signal of node.signals) {
        const ents = signal.entities || {};
        for (const [type, values] of Object.entries(ents)) {
          if (Array.isArray(values)) {
            for (const val of values) {
              const entityKey = `${type}:${val}`;
              if (!entityIndex.has(entityKey)) entityIndex.set(entityKey, new Set());
              entityIndex.get(entityKey)!.add(node.source_table);
            }
          }
        }
      }
    }

    for (const [entityKey, tables] of entityIndex.entries()) {
      if (tables.size >= 2) {
        const tableArr = Array.from(tables);
        for (let i = 0; i < tableArr.length; i++) {
          for (let j = i + 1; j < tableArr.length; j++) {
            const existing = connections.find(
              c => (c.from === tableArr[i] && c.to === tableArr[j]) ||
                   (c.from === tableArr[j] && c.to === tableArr[i])
            );
            if (existing) {
              existing.count++;
            } else {
              connections.push({
                from: tableArr[i],
                to: tableArr[j],
                shared_entity: entityKey,
                count: 1,
              });
            }
          }
        }
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        nodes,
        connections,
        total_signals: groups?.length || 0,
        total_sources: nodes.length,
      },
    });
  } catch (error: any) {
    console.error('[DataMap] Unexpected error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}