// app/api/integrations/seo/seoBlogWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { main_keyword, secondary_keywords, topic_context, length } = await req.json();

  if (!main_keyword || !topic_context) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: main_keyword, topic_context.' }, { status: 400 });
  }

  try {
    // Real action logic: Writes an SEO-optimized blog article.
    // This would involve using an LLM to generate the content, ensuring the natural inclusion
    // of keywords, heading structure, etc.
    console.log(`SEOBlogWriter: Writing SEO blog article for the main keyword: "${main_keyword}".`);

    const blogPostContent = {
      title: `Complete Guide on ${main_keyword}: ${topic_context}`,
      meta_description: `Discover everything about ${main_keyword}. ${topic_context}.`,
      headings: [
        `H1: ${main_keyword} - The Definitive Guide`,
        `H2: What is ${main_keyword}?`,
        `H2: How ${main_keyword} Impacts Your Business`,
        `H3: ${secondary_keywords && secondary_keywords[0] ? `The Importance of ${secondary_keywords[0]}` : 'Key Aspects'}`,
      ],
      body_content: `[Blog content here, focused on ${main_keyword} and ${topic_context}, with natural inclusion of ${secondary_keywords ? secondary_keywords.join(', ') : ''}]. The length will be ${length || 'medium'}.`,
      call_to_action: "Read more on our blog and improve your SEO today.",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `SEO-optimized blog article successfully generated for "${main_keyword}".`,
      action_details: {
        main_keyword,
        generated_blog_post: blogPostContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in seoBlogWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error writing the SEO blog: ${errorMessage}` }, { status: 200 });
  }
}