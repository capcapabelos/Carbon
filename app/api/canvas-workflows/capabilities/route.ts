// app/api/canvas-workflows/capabilities/route.ts
// Capability Organism API — with diagnostic error handling

import { NextRequest, NextResponse } from 'next/server';

// ── POST: Index all capabilities ──
export async function POST(req: NextRequest) {
  const diagnostics: string[] = [];
  
  try {
    // Step 0: Auth — try Clerk, but don't block if middleware isn't configured for this route
    try {
      const { auth } = await import('@clerk/nextjs/server');
      const { userId } = await auth();
      if (userId) {
        diagnostics.push(`✅ Auth OK (${userId.slice(0, 8)}...)`);
      } else {
        diagnostics.push('⚠️ Auth: no userId (proceeding anyway — admin endpoint)');
      }
    } catch (e: any) {
      diagnostics.push(`⚠️ Auth skipped: ${e.message?.slice(0, 80)}`);
    }

    // Step 1: Can we import neo4j?
    let neo4jModule: any;
    try {
      neo4jModule = await import('@/lib/db/neo4j');
      diagnostics.push('✅ neo4j module imported');
    } catch (e: any) {
      diagnostics.push(`❌ neo4j import failed: ${e.message}`);
      return NextResponse.json({ error: 'neo4j import failed', diagnostics, detail: e.message }, { status: 500 });
    }

    // Step 2: Can we connect to Neo4j?
    try {
      const health = await neo4jModule.checkNeo4jHealth();
      diagnostics.push(`✅ Neo4j connected (${health.latencyMs}ms, ${health.serverVersion})`);
    } catch (e: any) {
      diagnostics.push(`❌ Neo4j connection failed: ${e.message}`);
      return NextResponse.json({ error: 'neo4j connection failed', diagnostics, detail: e.message }, { status: 500 });
    }

    // Step 3: Can we import the nodes?
    let allNodes: any[] = [];
    try {
      const nodesModule = await import('@/lib/nodes');
      allNodes = nodesModule.allNodes || nodesModule.appNodes || [];
      diagnostics.push(`✅ Nodes imported: ${allNodes.length} nodes`);
      
      if (allNodes.length === 0) {
        diagnostics.push('⚠️ allNodes is empty — checking appNodes fallback');
        allNodes = nodesModule.appNodes || [];
        diagnostics.push(`   appNodes: ${allNodes.length}`);
      }
      
      // Show first 5 node names
      const sampleNames = allNodes.slice(0, 5).map((n: any) => n?.name || 'unnamed');
      diagnostics.push(`   Sample: ${sampleNames.join(', ')}`);
    } catch (e: any) {
      diagnostics.push(`❌ Nodes import failed: ${e.message}`);
      return NextResponse.json({ error: 'nodes import failed', diagnostics, detail: e.message }, { status: 500 });
    }

    // Step 4: Can we import the indexer?
    let indexerModule: any;
    try {
      indexerModule = await import('@/lib/neo4j/capability-indexer');
      diagnostics.push('✅ Capability indexer imported from lib/neo4j/');
    } catch (e: any) {
      diagnostics.push(`⚠️ lib/neo4j/ import failed: ${e.message}`);
      try {
        indexerModule = await import('@/lib/neo4j/capability-indexer');
        diagnostics.push('✅ Indexer imported from lib/canvas/ fallback');
      } catch (e2: any) {
        diagnostics.push(`❌ Both import paths failed: ${e2.message}`);
        return NextResponse.json({ error: 'indexer import failed', diagnostics, detail: e.message }, { status: 500 });
      }
    }

    // Step 5: Can we parse a single node?
    try {
      const testNode = allNodes[0];
      if (testNode && indexerModule.parseNode) {
        const parsed = indexerModule.parseNode(testNode);
        diagnostics.push(`✅ parseNode works: ${parsed.name} → ${parsed.domain} (${parsed.actions.length} actions)`);
      } else {
        diagnostics.push('⚠️ No test node or parseNode not exported');
      }
    } catch (e: any) {
      diagnostics.push(`❌ parseNode failed: ${e.message}`);
      return NextResponse.json({ error: 'parseNode failed', diagnostics, detail: e.message }, { status: 500 });
    }

    // Step 6: Run the full indexer
    try {
      const result = await indexerModule.indexCapabilities();
      diagnostics.push(`✅ Indexing complete: ${result.domains} domains, ${result.nodes} nodes, ${result.actions} actions (${result.durationMs}ms)`);
      
      return NextResponse.json({ ok: true, diagnostics, ...result });
    } catch (e: any) {
      diagnostics.push(`❌ indexCapabilities failed: ${e.message}`);
      return NextResponse.json({ 
        error: 'indexing failed', 
        diagnostics, 
        detail: e.message,
        stack: e.stack?.split('\n').slice(0, 8),
      }, { status: 500 });
    }

  } catch (e: any) {
    diagnostics.push(`❌ Unexpected error: ${e.message}`);
    return NextResponse.json({ 
      error: 'unexpected', 
      diagnostics, 
      detail: e.message,
      stack: e.stack?.split('\n').slice(0, 8),
    }, { status: 500 });
  }
}

// ── GET: Stats, Discovery, or Domain query ──
export async function GET(req: NextRequest) {
  // Auth optional for this admin/diagnostic endpoint
  try {
    const { auth } = await import('@clerk/nextjs/server');
    await auth();
  } catch { /* proceed without auth */ }

  const { searchParams } = new URL(req.url);
  const discover = searchParams.get('discover');
  const domain = searchParams.get('domain');
  const sideEffect = searchParams.get('sideEffect');
  const type = searchParams.get('type') as 'action' | 'trigger' | null;

  try {
    let indexerModule: any;
    try {
      indexerModule = await import('@/lib/neo4j/capability-indexer');
    } catch {
      indexerModule = await import('@/lib/neo4j/capability-indexer');
    }

    if (discover) {
      const result = await indexerModule.discoverCapabilities(discover);
      return NextResponse.json({ ok: true, intent: discover, ...result });
    }

    if (domain) {
      const actions = await indexerModule.getActionsByDomain(domain, {
        sideEffect: sideEffect || undefined,
        type: type || undefined,
      });
      return NextResponse.json({ ok: true, domain, count: actions.length, actions });
    }

    const stats = await indexerModule.getCapabilityStats();
    return NextResponse.json({ ok: true, ...stats });
  } catch (err: any) {
    return NextResponse.json({ 
      error: err.message, 
      stack: err.stack?.split('\n').slice(0, 5),
    }, { status: 500 });
  }
}