// app/api/integrations/facebook/createPagePost/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import axios from 'axios';
import FormData from 'form-data'; // To handle image uploads if applicable

const FACEBOOK_GRAPH_API_VERSION = 'v19.0';

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { page_id, message, link_url, image_url, video_url, image_base64 } = await req.json();

  if (!page_id || typeof page_id !== 'string' || page_id.trim() === '') {
    return NextResponse.json({ status: "error", message: "The Facebook Page ID is required to create a post." }, { status: 400 });
  }
  if (!message && !link_url && !image_url && !video_url && !image_base64) {
    return NextResponse.json({ status: "error", message: "'message', 'link_url', 'image_url', 'video_url', or 'image_base64' is required to create a post." }, { status: 400 });
  }
  // Validation to avoid conflicts in post type
  if ((image_url && video_url) || (image_url && image_base64) || (video_url && image_base64)) {
      return NextResponse.json({ status: "error", message: "Provide only one type of media (Image URL, Video URL, or Image Base64)." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token') // The user token to get page tokens
      .eq('user_id', userId)
      .eq('service_type', 'facebook')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Facebook connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Facebook connection found for this user. Please connect Facebook." }, { status: 200 });
    }

    const userAccessToken = connectionData.access_token;

    // 1. Get the page access token (page_access_token)
    // This page token is necessary to perform actions on behalf of the page.
    // The user token might not have direct publication permissions on the page.
    const pageAccessTokenResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${page_id}`,
      {
        params: {
          fields: 'access_token',
          access_token: userAccessToken, // We use the user token to get the page token
        },
      }
    );

    const pageAccessToken = pageAccessTokenResponse.data.access_token;

    if (!pageAccessToken) {
        return NextResponse.json({ status: "error", message: "Could not get the access token for the Facebook page. Ensure you have 'pages_show_list' and 'pages_manage_posts' permissions." }, { status: 200 });
    }

    let postUrl: string = `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${page_id}/feed`; // Default for text or link posts
    let postParams: any = {
      message: message,
      access_token: pageAccessToken,
    };

    if (link_url) {
      postParams.link = link_url;
    }

    // Handling images (URL or Base64) and videos
    if (image_base64) {
        // Upload Base64 image first, then publish it
        console.log(`Uploading Base64 image for Facebook Page ${page_id}...`);
        const base64WithoutPrefix = image_base64.split(',')[1];
        if (!base64WithoutPrefix) {
            throw new Error("Invalid image_base64 format: prefix missing after split.");
        }

        const buffer = Buffer.from(base64WithoutPrefix, 'base64');
        const formData = new FormData();
        formData.append('source', buffer, { filename: 'image.png', contentType: 'image/png' });
        formData.append('access_token', pageAccessToken);
        if (message) formData.append('message', message);

        const uploadPhotoResponse = await axios.post(
            `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${page_id}/photos`,
            formData,
            {
                headers: {
                    ...formData.getHeaders(),
                },
            }
        );
        postParams.attached_media = [{ media_fbid: uploadPhotoResponse.data.id }]; // Attach the uploaded photo
        postUrl = `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${page_id}/feed`; // Publish to the page feed
    } else if (image_url) {
      postUrl = `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${page_id}/photos`; // Endpoint for photos
      postParams.url = image_url;
      if (message) postParams.caption = message; // For photos, the message is 'caption'
    } else if (video_url) {
      postUrl = `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${page_id}/videos`; // Endpoint for videos
      postParams.file_url = video_url;
      if (message) postParams.description = message; // For videos, the message is 'description'
    }

    const postResponse = await axios.post(postUrl, postParams);

    const postId = postResponse.data.id;
    console.log(`Facebook post created successfully on page ${page_id} for user ${userId}. ID: ${postId}`);

    return NextResponse.json({
      status: "success",
      message: `Facebook post created successfully! Post ID: ${postId}.`,
      facebook_post_id: postId,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error creating Facebook post for user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Unexpected error: ${e.message}. Could not create the Facebook post.`;
    if (e.response?.data?.error) {
      errorMessage = `Facebook API error: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 200) {
          errorMessage += ". Insufficient permissions. Ensure the Facebook account and page have all required permissions (pages_manage_posts).";
      } else if (e.response.data.error.code === 100) {
          errorMessage += ". Invalid data (e.g., image/video URL not valid or not accessible).";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}