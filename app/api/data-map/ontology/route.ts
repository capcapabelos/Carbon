// app/api/data-map/ontology/route.ts
/**
 * ONTOLOGY API
 *
 * Endpoints for managing the auto-ontology system:
 * - GET: Retrieve full ontology (types, link types, interfaces, pending proposals)
 * - POST: Actions — approve/reject proposals, trigger evolution, update types
 *
 * Used by the Data Map UI to display and manage ontology state.
 */

import { NextResponse } from 'next/server';
import {
  getOntology,
  getPendingProposals,
  approveProposal,
  rejectProposal,
  evolveOntology,
} from '@/lib/reactive/ontology';

// ============================================================================
// GET: Retrieve full ontology state
// ============================================================================

export async function GET(request: Request) {
  try {
    const userId = request.headers.get('X-User-Id');
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const url = new URL(request.url);
    const section = url.searchParams.get('section'); // 'types', 'proposals', 'all'

    if (section === 'proposals') {
      const proposals = await getPendingProposals(userId);
      return NextResponse.json({ success: true, data: { proposals } });
    }

    // Default: full ontology
    const ontology = await getOntology(userId);
    const proposals = await getPendingProposals(userId);

    return NextResponse.json({
      success: true,
      data: {
        ...ontology,
        proposals,
        summary: {
          type_count: ontology.types.length,
          link_type_count: ontology.linkTypes.length,
          interface_count: ontology.interfaces.length,
          pending_proposals: proposals.length,
          recent_evolutions: ontology.evolution.length,
        },
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// POST: Ontology actions
// ============================================================================

export async function POST(request: Request) {
  try {
    const userId = request.headers.get('X-User-Id');
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await request.json();
    const { action } = body;

    switch (action) {
      case 'approve_proposal': {
        const { proposal_id } = body;
        if (!proposal_id) {
          return NextResponse.json({ error: 'proposal_id required' }, { status: 400 });
        }
        const success = await approveProposal(userId, proposal_id);
        return NextResponse.json({
          success,
          message: success ? 'Proposal approved and applied' : 'Failed to apply proposal',
        });
      }

      case 'reject_proposal': {
        const { proposal_id } = body;
        if (!proposal_id) {
          return NextResponse.json({ error: 'proposal_id required' }, { status: 400 });
        }
        const success = await rejectProposal(userId, proposal_id);
        return NextResponse.json({
          success,
          message: success ? 'Proposal rejected' : 'Proposal not found or already resolved',
        });
      }

      case 'evolve': {
        // Manual trigger for ontology evolution
        const result = await evolveOntology(userId);
        return NextResponse.json({
          success: true,
          data: result,
        });
      }

      default:
        return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
    }
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}