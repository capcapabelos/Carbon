// app/api/model/lens/route.ts
// ═══════════════════════════════════════════════════════════════════
// Graph Lens API — Live Projections for the Canvas
// ═══════════════════════════════════════════════════════════════════
//
// GET  /api/model/lens?userId=xxx             → List all lenses
// GET  /api/model/lens?userId=xxx&lensId=xxx  → Project a specific lens (live)
//
// POST /api/model/lens { userId, action, ... }
//   create    → Create a new lens
//   project   → Project a lens (full live snapshot)
//   quick     → Create + project in one call (canvas primary entry)
//   update    → Update lens config (depth, focus, filters)
//   delete    → Delete a lens
//   suggest   → Get AI-free lens recommendations
//   refresh   → Alias for project (semantic clarity for canvas)
//   evolve    → Change depth of existing lens + re-project
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import {
  createLens,
  projectLens,
  updateLens,
  deleteLens,
  listLenses,
  quickLens,
  suggestLenses,
  patchLens,
  diffLens,
  saveLensSnapshot,
  suggestExpansion,
  getLensScope,
  type LensDepth,
  type LensPatchOp,
} from '@/lib/neo4j/graph-lens';

// ── GET: List lenses or project one ──
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');
  const lensId = searchParams.get('lensId');

  if (!userId) {
    return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  }

  try {
    if (lensId) {
      // Project a specific lens
      const projection = await projectLens(userId, lensId);
      return NextResponse.json(projection);
    }

    // List all lenses
    const lenses = await listLenses(userId);
    return NextResponse.json({ lenses, count: lenses.length });
  } catch (err: any) {
    console.error('[lens] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ── POST: Actions ──
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { userId, action } = body;

    if (!userId) {
      return NextResponse.json({ error: 'userId is required' }, { status: 400 });
    }

    switch (action) {

      // ════════════════════════════════════════════════════════════
      // CREATE — New lens from config
      // ════════════════════════════════════════════════════════════

      case 'create': {
        const { name, focusTypeIds, depth, purpose, canvasId, filters } = body;

        if (!name || !focusTypeIds?.length) {
          return NextResponse.json(
            { error: 'name and focusTypeIds[] are required' },
            { status: 400 },
          );
        }

        const validDepths: LensDepth[] = ['focused', 'connected', 'ecosystem'];
        if (depth && !validDepths.includes(depth)) {
          return NextResponse.json(
            { error: `Invalid depth. Valid: ${validDepths.join(', ')}` },
            { status: 400 },
          );
        }

        const lensId = await createLens({
          userId,
          name,
          focusTypeIds,
          depth: depth || 'connected',
          purpose,
          canvasId,
          filters,
        });

        return NextResponse.json({
          success: true,
          lensId,
          message: `Lens "${name}" created with ${focusTypeIds.length} focus type(s) at ${depth || 'connected'} depth`,
        });
      }

      // ════════════════════════════════════════════════════════════
      // PROJECT — Live projection from twin
      // ════════════════════════════════════════════════════════════

      case 'project':
      case 'refresh': {
        const { lensId } = body;
        if (!lensId) {
          return NextResponse.json({ error: 'lensId is required' }, { status: 400 });
        }
        const projection = await projectLens(userId, lensId);
        return NextResponse.json(projection);
      }

      // ════════════════════════════════════════════════════════════
      // QUICK — Create + Project in one shot (canvas primary UX)
      // ════════════════════════════════════════════════════════════

      case 'quick': {
        const { focusTypeId, depth, purpose } = body;
        if (!focusTypeId) {
          return NextResponse.json(
            { error: 'focusTypeId is required' },
            { status: 400 },
          );
        }
        const result = await quickLens(userId, focusTypeId, depth || 'connected', purpose);
        return NextResponse.json(result);
      }

      // ════════════════════════════════════════════════════════════
      // UPDATE — Modify lens config
      // ════════════════════════════════════════════════════════════

      case 'update': {
        const { lensId, name, depth, purpose, addFocusTypeIds, removeFocusTypeIds, filters } = body;
        if (!lensId) {
          return NextResponse.json({ error: 'lensId is required' }, { status: 400 });
        }
        await updateLens(userId, lensId, {
          name, depth, purpose,
          addFocusTypeIds, removeFocusTypeIds, filters,
        });
        return NextResponse.json({ success: true, message: 'Lens updated' });
      }

      // ════════════════════════════════════════════════════════════
      // EVOLVE — Change depth + re-project (zoom in/out UX)
      // ════════════════════════════════════════════════════════════

      case 'evolve': {
        const { lensId, depth } = body;
        if (!lensId || !depth) {
          return NextResponse.json(
            { error: 'lensId and depth are required' },
            { status: 400 },
          );
        }
        await updateLens(userId, lensId, { depth });
        const projection = await projectLens(userId, lensId);
        return NextResponse.json(projection);
      }

      // ════════════════════════════════════════════════════════════
      // DELETE — Remove a lens
      // ════════════════════════════════════════════════════════════

      case 'delete': {
        const { lensId } = body;
        if (!lensId) {
          return NextResponse.json({ error: 'lensId is required' }, { status: 400 });
        }
        const deleted = await deleteLens(userId, lensId);
        return NextResponse.json({
          success: deleted,
          message: deleted ? 'Lens deleted' : 'Lens not found',
        });
      }

      // ════════════════════════════════════════════════════════════
      // SUGGEST — AI-free lens recommendations from graph topology
      // ════════════════════════════════════════════════════════════

      case 'suggest': {
        const suggestions = await suggestLenses(userId);
        return NextResponse.json({ suggestions, count: suggestions.length });
      }

      // ════════════════════════════════════════════════════════════
      // PATCH — Granular operations (Dock primary call)
      // ════════════════════════════════════════════════════════════

      case 'patch': {
        const { lensId, patches } = body;
        if (!lensId || !patches?.length) {
          return NextResponse.json(
            { error: 'lensId and patches[] are required' },
            { status: 400 },
          );
        }
        const projection = await patchLens(userId, lensId, patches as LensPatchOp[]);
        // Save snapshot after patching for future diffs
        await saveLensSnapshot(userId, lensId).catch(() => {});
        return NextResponse.json(projection);
      }

      // ════════════════════════════════════════════════════════════
      // DIFF — What changed since last projection?
      // ════════════════════════════════════════════════════════════

      case 'diff': {
        const { lensId } = body;
        if (!lensId) {
          return NextResponse.json({ error: 'lensId is required' }, { status: 400 });
        }
        const diff = await diffLens(userId, lensId);
        return NextResponse.json(diff);
      }

      // ════════════════════════════════════════════════════════════
      // EXPAND — Suggest types to add to this lens
      // ════════════════════════════════════════════════════════════

      case 'expand': {
        const { lensId } = body;
        if (!lensId) {
          return NextResponse.json({ error: 'lensId is required' }, { status: 400 });
        }
        const suggestions = await suggestExpansion(userId, lensId);
        return NextResponse.json({ suggestions, count: suggestions.length });
      }

      // ════════════════════════════════════════════════════════════
      // SCOPE — Lightweight: just the types in this lens
      // ════════════════════════════════════════════════════════════

      case 'scope': {
        const { lensId } = body;
        if (!lensId) {
          return NextResponse.json({ error: 'lensId is required' }, { status: 400 });
        }
        const scope = await getLensScope(userId, lensId);
        return NextResponse.json(scope);
      }

      // ════════════════════════════════════════════════════════════

      default:
        return NextResponse.json({
          error: `Unknown action: ${action}`,
          validActions: [
            'create', 'project', 'quick', 'update', 'evolve',
            'delete', 'suggest', 'refresh', 'patch', 'diff',
            'expand', 'scope',
          ],
        }, { status: 400 });
    }
  } catch (err: any) {
    console.error('[lens] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}