// app/api/integrations/notion/getPageContent/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { Client as NotionClient } from '@notionhq/client';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const page_id = searchParams.get('page_id');

  if (!page_id || typeof page_id !== 'string' || page_id.trim() === '') {
    return NextResponse.json({ status: "error", message: "The page ID is required." }, { status: 400 });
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

    const blocksResponse = await notion.blocks.children.list({
      block_id: page_id,
      page_size: 100, // Adjust as needed for very long pages
    });

    let pageContent = "";
    // Iterate over blocks and extract text. This can be complex if Notion uses many block types.
    // A basic text extraction is done here.
    for (const block of blocksResponse.results) {
        if ('type' in block) {
            switch (block.type) {
                case 'paragraph':
                case 'heading_1':
                case 'heading_2':
                case 'heading_3':
                case 'bulleted_list_item':
                case 'numbered_list_item':
                case 'to_do':
                case 'callout':
                case 'quote':
                case 'toggle':
                case 'code':
                case 'image': // For images, we could return the URL if available
                case 'link_preview': // For links, we could return the URL
                    if ((block as any)[block.type].rich_text) {
                        pageContent += (block as any)[block.type].rich_text.map((rt: any) => rt.plain_text).join('') + '\n';
                    } else if (block.type === 'code' && (block as any).code.text) {
                        pageContent += `\`\`\`\n${(block as any).code.text.map((rt: any) => rt.plain_text).join('')}\n\`\`\`\n`;
                    }
                    break;
                // You can add more cases for other block types if needed
                default:
                    // console.log(`Unhandled block type for content extraction: ${block.type}`);
                    break;
            }
        }
    }

    if (!pageContent) {
        pageContent = "No significant text content was found on this page, or the format is not supported for direct extraction.";
    }

    console.log(`Notion content for page ${page_id} successfully retrieved.`);

    return NextResponse.json({
      status: "success",
      message: "Notion page content successfully retrieved.",
      page_id: page_id,
      content: pageContent,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error retrieving Notion page content (ID: ${page_id}) for user ${userId}:`, e.message);
    let errorMessage = `Unexpected error: ${e.message}. Could not retrieve Notion page content.`;
    if (e.code === 'object_not_found') {
        errorMessage = `Error retrieving Notion page content: Page with ID "${page_id}" was not found or you do not have access.`
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}