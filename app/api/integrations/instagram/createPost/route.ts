// app/api/integrations/instagram/createPost/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import axios from 'axios'; // We will use Axios to simplify HTTP requests
import FormData from 'form-data'; // To handle image uploads

// Constants for the Facebook Graph API (where the Instagram Business API resides)
const FACEBOOK_GRAPH_API_VERSION = 'v19.0'; // Ensure you use the latest stable version

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { facebook_page_id, media_url, caption, is_video = false, image_base64 } = await req.json();

  if (!facebook_page_id || typeof facebook_page_id !== 'string' || facebook_page_id.trim() === '') {
    return NextResponse.json({ status: "error", message: "The Facebook Page ID is required to create an Instagram post." }, { status: 400 });
  }
  if (!media_url && !image_base64) {
    return NextResponse.json({ status: "error", message: "Either 'media_url' or 'image_base64' is required to create an Instagram post." }, { status: 400 });
  }
  if (media_url && image_base64) {
      return NextResponse.json({ status: "error", message: "Provide only 'media_url' OR 'image_base64', not both." }, { status: 400 });
  }
  if (is_video && !media_url) {
      return NextResponse.json({ status: "error", message: "To upload a video, 'media_url' is required (image_base64 is not compatible with videos)." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token') // This is the Facebook token that gives you access to the pages
      .eq('user_id', userId)
      .eq('service_type', 'facebook') // Assumes the Instagram token is obtained through the Facebook connection
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Facebook connection (for Instagram) not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Facebook connection found for this user. Please connect Facebook (include Instagram permissions)." }, { status: 200 });
    }

    const facebookAccessToken = connectionData.access_token;

    // 1. Get the ID of the Instagram Business account linked to the Facebook Page
    const pageDetailsResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${facebook_page_id}`,
      {
        params: {
          fields: 'instagram_business_account',
          access_token: facebookAccessToken,
        },
      }
    );

    const instagramBusinessAccountId = pageDetailsResponse.data.instagram_business_account?.id;

    if (!instagramBusinessAccountId) {
      return NextResponse.json({ status: "error", message: "No Instagram Business account found linked to the provided Facebook Page. Ensure the page is connected to Instagram Business and you have the correct permissions." }, { status: 200 });
    }

    let creationId: string;

    if (image_base64) {
        // Option 1: Upload Base64 image
        console.log(`Uploading Base64 image to Instagram for user ${userId}...`);
        const base64WithoutPrefix = image_base64.split(',')[1];
        if (!base64WithoutPrefix) {
            throw new Error("Invalid image_base64 format: prefix missing after split.");
        }

        const buffer = Buffer.from(base64WithoutPrefix, 'base64');
        const formData = new FormData();
        formData.append('image', buffer, { filename: 'image.png', contentType: 'image/png' }); // Generic type, you can infer it better
        formData.append('access_token', facebookAccessToken);
        if (caption) {
            formData.append('caption', caption);
        }

        const uploadResponse = await axios.post(
            `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${instagramBusinessAccountId}/media`,
            formData,
            {
                headers: {
                    ...formData.getHeaders(),
                },
            }
        );
        creationId = uploadResponse.data.id;
        console.log('Base64 image uploaded, creation_id:', creationId);

    } else {
        // Option 2: Use media_url
        console.log(`Creating media object for Instagram with URL for user ${userId}...`);
        const mediaCreationParams: any = {
            access_token: facebookAccessToken,
            caption: caption,
        };

        if (is_video) {
            mediaCreationParams.video_url = media_url;
            mediaCreationParams.media_type = 'VIDEO';
            mediaCreationParams.is_carousel_item = false; // Only for individual videos
        } else {
            mediaCreationParams.image_url = media_url;
        }

        const mediaCreationResponse = await axios.post(
            `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${instagramBusinessAccountId}/media`,
            mediaCreationParams
        );
        creationId = mediaCreationResponse.data.id;
        console.log('Media object created, creation_id:', creationId);
    }

    if (!creationId) {
      throw new Error("Could not get 'creation_id' for the Instagram post.");
    }

    // 2. Publish the post
    // ⭐ SURGICAL CORRECTION: Change console(...) to console.log(...)
    console.log(`Publishing Instagram post for user ${userId} with creation_id: ${creationId}...`);
    const publishResponse = await axios.post(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${instagramBusinessAccountId}/media_publish`,
      {
        creation_id: creationId,
        access_token: facebookAccessToken,
      }
    );

    const postId = publishResponse.data.id;
    console.log(`Instagram post created successfully for user ${userId}. ID: ${postId}`);

    // Optional: Wait for the post to finish processing (useful for videos)
    if (is_video) {
        console.log("Waiting for the video to finish processing on Instagram...");
        let status = '';
        let retries = 0;
        const maxRetries = 10;
        const delay = 3000; // 3 seconds

        while (status !== 'FINISHED' && status !== 'FAILED' && retries < maxRetries) {
            await new Promise(resolve => setTimeout(resolve, delay));
            const statusResponse = await axios.get(
                `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${creationId}`,
                {
                    params: {
                        fields: 'status_code',
                        access_token: facebookAccessToken,
                    },
                }
            );
            status = statusResponse.data.status_code;
            console.log(`Video processing status: ${status}`);
            retries++;
        }

        if (status === 'FAILED') {
            console.warn(`Warning: Video processing on Instagram failed.`);
            return NextResponse.json({ status: "warning", message: `Post created, but video processing on Instagram failed. Post ID: ${postId}.` }, { status: 200 });
        }
    }


    return NextResponse.json({
      status: "success",
      message: `Instagram post created successfully! Post ID: ${postId}.`,
      instagram_post_id: postId,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error creating Instagram post for user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Unexpected error: ${e.message}. Could not create the Instagram post.`;
    if (e.response?.data?.error) {
      errorMessage = `Instagram/Facebook API error: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 100 && e.response.data.error.error_subcode === 33) {
          errorMessage += ". The media URL might be invalid or not publicly accessible, or the format is incorrect.";
      } else if (e.response.data.error.code === 200) {
          errorMessage += ". Insufficient permissions. Ensure the Facebook account and page have all required permissions (pages_manage_posts, instagram_content_publish, etc.).";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}