// app/api/canvas-workflows/capabilities/route.ts
// ═══════════════════════════════════════════════════════════════
// Capability Organism API
// ═══════════════════════════════════════════════════════════════
//
// POST /api/canvas-workflows/capabilities          → Index all capabilities (deploy-time)
// GET  /api/canvas-workflow/capabilities          → Get capability stats
// GET  /api/canvas-workflow/capabilities?discover=intent  → AI discovery query
// GET  /api/canvas-workflow/capabilities?domain=name      → Actions by domain
//
// ═══════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import {
  indexCapabilities,
  discoverCapabilities,
  getActionsByDomain,
  getCapabilityStats,
} from '@/lib/neo4j/capability-indexer';

// ── POST: Index all capabilities ──
export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const result = await indexCapabilities();
    return NextResponse.json({
      ok: true,
      message: `Capability Organism indexed: ${result.domains} domains, ${result.nodes} nodes, ${result.actions} actions`,
      ...result,
    });
  } catch (err: any) {
    console.error('❌ Capability indexing failed:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ── GET: Stats, Discovery, or Domain query ──
export async function GET(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const discover = searchParams.get('discover');
  const domain = searchParams.get('domain');
  const sideEffect = searchParams.get('sideEffect');
  const type = searchParams.get('type') as 'action' | 'trigger' | null;

  try {
    // Discovery mode — AI sends an intent, gets relevant actions
    if (discover) {
      const result = await discoverCapabilities(discover);
      return NextResponse.json({
        ok: true,
        intent: discover,
        matchedDomains: result.domains.length,
        matchedActions: result.actions.length,
        ...result,
      });
    }

    // Domain drill-down — get all actions in a domain
    if (domain) {
      const actions = await getActionsByDomain(domain, {
        sideEffect: sideEffect || undefined,
        type: type || undefined,
      });
      return NextResponse.json({
        ok: true,
        domain,
        count: actions.length,
        actions,
      });
    }

    // Default: stats
    const stats = await getCapabilityStats();
    return NextResponse.json({ ok: true, ...stats });
  } catch (err: any) {
    console.error('❌ Capability query failed:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}