import { NextResponse } from 'next/server';
import { listObjectTypes, getObjectTypeWithProperties } from '@/lib/ontology/queries';
import supabaseAdmin from '@/lib/db/client';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const workspaceId = searchParams.get('workspaceId');
    const search = searchParams.get('search') ?? undefined;

    if (!workspaceId) {
      return NextResponse.json({ error: 'workspaceId is required' }, { status: 400 });
    }

    // 1. Fetch the raw object types
    const page = await listObjectTypes(supabaseAdmin, { workspaceId, search, limit: 200 });

    // 2. Enrich each object type with its properties so the frontend adapter works
    const enrichedObjectTypes = await Promise.all(
      page.objectTypes.map(async (ot) => {
        const properties = await getObjectTypeWithProperties(supabaseAdmin, ot.id);
        return {
          ...ot,
          properties, 
        };
      })
    );

    return NextResponse.json({ 
      objectTypes: enrichedObjectTypes, 
      hasMore: page.hasMore 
    });
  } catch (error: any) {
    console.error('Failed to list object types:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
