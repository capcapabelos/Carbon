// app/api/integrations/notion/search/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { Client as NotionClient } from '@notionhq/client';
import { SearchParameters } from '@notionhq/client/build/src/api-endpoints';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const query = searchParams.get('query');
  // Ensure filter_property is a string or null for later use
  const filter_property = searchParams.get('filter_property'); 

  if (!query || typeof query !== 'string' || query.trim() === '') {
    return NextResponse.json({ status: "error", message: "The search query is required." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token')
      .eq('user_id', userId)
      .eq('service_type', 'notion')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Notion connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Notion connection found for this user. Please connect Notion." }, { status: 200 });
    }

    const notion = new NotionClient({
      auth: connectionData.access_token,
    });

    const searchPayload: SearchParameters = {
      query: query,
      sort: {
        direction: 'descending',
        timestamp: 'last_edited_time',
      },
    };

    // ⭐ SURGICAL CORRECTION: Only apply the filter if filter_property is 'page' or 'database'
    if (filter_property === 'page' || filter_property === 'database') {
      searchPayload.filter = {
        property: 'object', // We already fixed this to 'object'
        value: filter_property, // The value will be 'page' or 'database'
      };
    }
    // If filter_property is null (not sent by the LLM) or 'all', the filter is not added,
    // and the Notion search will search all object types by default.

    const response = await notion.search(searchPayload);

    const results = response.results.map((item: any) => ({
      id: item.id,
      title: item.object === 'page'
             ? item.properties?.title?.title?.[0]?.plain_text || item.properties?.title?.title?.[0]?.text?.content // Improved to correctly capture the title
             : item.object === 'database'
               ? item.title?.[0]?.plain_text // Database title
               : `[${item.object} sin título]`, // Fallback
      object_type: item.object,
      url: item.url,
      last_edited_time: item.last_edited_time,
    }));

    console.log(`Notion search for "${query}" (type: ${filter_property || 'all'}) successful. Found ${results.length} results.`);

    return NextResponse.json({
      status: "success",
      message: `Search completed in Notion. ${results.length} results found.`,
      results,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error searching Notion for user ${userId}:`, e.message);
    let errorMessage = `Unexpected error: ${e.message}. Could not perform the Notion search.`;
    if (e.code === 'unauthorized' || e.code === 'access_token_not_found') {
        errorMessage = `Authentication error with Notion. Please ensure your connection is active and you have search permissions.`;
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}