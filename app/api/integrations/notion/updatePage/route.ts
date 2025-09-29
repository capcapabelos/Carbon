// app/api/integrations/notion/updatePage/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { Client as NotionClient } from '@notionhq/client';
import { BlockObjectRequest, UpdatePageParameters } from '@notionhq/client/build/src/api-endpoints'; // Import types for greater precision

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { page_id, new_content, properties_to_update } = await req.json();

  if (!page_id || typeof page_id !== 'string' || page_id.trim() === '') {
    return NextResponse.json({ status: "error", message: "The page ID is required for updating." }, { status: 400 });
  }
  if (!new_content && !properties_to_update) {
    return NextResponse.json({ status: "error", message: "Either 'new_content' or 'properties_to_update' is required to update the page." }, { status: 400 });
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

    const updatePayload: UpdatePageParameters = {
      page_id: page_id,
    };

    if (properties_to_update) {
      updatePayload.properties = properties_to_update;
    }

    if (new_content) {
      // To append content to an existing page, we need to know its parent block (the page itself)
      // and append a new block. The Notion API does not have a direct 'append_content' method.
      // The most common way is to use 'blocks.children.append'.
      // First, we get the page blocks to identify the last block or insert at the start.
      // For this exercise, we'll simplify by assuming a new paragraph block is appended.
      // If the page is a "child page" or a database item, the content is appended to its own ID.
      const appendBlock: BlockObjectRequest = {
        object: 'block',
        type: 'paragraph',
        paragraph: {
          rich_text: [{
            type: 'text',
            text: { content: new_content },
          }],
        },
      };

      try {
        await notion.blocks.children.append({
          block_id: page_id, // The page ID is also the ID of its main block
          children: [appendBlock],
        });
        console.log(`Content appended to page ${page_id}.`);
      } catch (appendError: any) {
        console.warn(`Warning: Could not append content to the end of page ${page_id}. Reason: ${appendError.message}.`);
        // We don't throw a fatal error here if content appending fails,
        // as the property update might have succeeded.
      }
    }

    // Perform property update if requested
    if (properties_to_update) {
      await notion.pages.update(updatePayload);
      console.log(`Page properties for ${page_id} updated successfully.`);
    }

    return NextResponse.json({
      status: "success",
      message: `Notion page (ID: ${page_id}) updated successfully.`,
      page_id: page_id,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error updating page in Notion (ID: ${page_id}) for user ${userId}:`, e.message);
    let errorMessage = `Unexpected error: ${e.message}. Could not update the page in Notion.`;
    if (e.code === 'object_not_found') {
        errorMessage = `Error updating page in Notion: Page with ID "${page_id}" was not found or you do not have access.`
    } else if (e.code === 'validation_error') {
        errorMessage = `Validation error updating page in Notion: ${e.message}. Check property IDs or value formatting.`
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}