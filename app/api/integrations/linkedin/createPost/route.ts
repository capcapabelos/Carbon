// app/api/integrations/linkedin/createPost/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import axios from 'axios';

const LINKEDIN_API_VERSION = '202405'; // Use the latest version of the LinkedIn API

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  // ⭐ SURGICAL CORRECTION: Change 'const' to 'let' for share_url
  let { text_content, visibility = "PUBLIC", target_urn, share_url, image_url, image_base64 } = await req.json();

  if (!text_content && !share_url && !image_url && !image_base64) {
    return NextResponse.json({ status: "error", message: "'text_content', 'share_url', 'image_url', or 'image_base64' is required to create a post." }, { status: 400 });
  }
  if ((share_url && image_url) || (share_url && image_base64) || (image_url && image_base64)) {
      return NextResponse.json({ status: "error", message: "Provide only one type of media content (URL, image, or video)." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token')
      .eq('user_id', userId)
      .eq('service_type', 'linkedin')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`LinkedIn connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No LinkedIn connection found for this user. Please connect LinkedIn." }, { status: 200 });
    }

    const linkedInAccessToken = connectionData.access_token;

    let authorUrn: string;
    if (target_urn) {
      authorUrn = target_urn; // Use the provided URN (personal or organization)
    } else {
      // If target_urn is not provided, try to get the URN of the connected user's personal profile
      const profileResponse = await axios.get(
        `https://api.linkedin.com/v2/me`,
        {
          headers: {
            'Authorization': `Bearer ${linkedInAccessToken}`,
            'X-Restli-Protocol-Version': '2.0.0',
            'LinkedIn-Version': LINKEDIN_API_VERSION,
          },
        }
      );
      authorUrn = `urn:li:person:${profileResponse.data.id}`;
      console.log(`No target_urn provided, defaulting to personal profile: ${authorUrn}`);
    }

    let assetUrn: string | undefined; // For images/videos uploaded to LinkedIn

    // Upload image if Base64 or URL is provided
    if (image_base64 || image_url) {
        let uploadUrl: string;
        let uploadHeaders: any = {
            'Authorization': `Bearer ${linkedInAccessToken}`,
            'X-Restli-Protocol-Version': '2.0.0',
            'LinkedIn-Version': LINKEDIN_API_VERSION,
        };

        // 1. Request an upload URL
        const registerUploadResponse = await axios.post(
            `https://api.linkedin.com/v2/assets?action=registerUpload`,
            {
                registerUploadRequest: {
                    owner: authorUrn,
                    recipes: ['urn:li:digitalmediaRecipe:feedshare-image'], // For images
                    serviceRelationships: [
                        {
                            relationshipType: 'OWNER',
                            identifier: 'urn:li:userGeneratedContent',
                        },
                    ],
                    // Puede especificar los tipos de medios si sabes el formato exacto
                    // digtialMediaAsset: {
                    //   mediaType: 'image/jpeg'
                    // }
                },
            },
            { headers: uploadHeaders }
        );

        uploadUrl = registerUploadResponse.data.value.uploadMechanism['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest'].uploadUrl;
        assetUrn = registerUploadResponse.data.value.asset; // Este es el URN del activo que usaremos en el post

        // 2. Upload the actual content (Base64 or remote URL)
        if (image_base64) {
            console.log(`Uploading Base64 image to LinkedIn for asset: ${assetUrn}`);
            const base64WithoutPrefix = image_base64.split(',')[1];
            if (!base64WithoutPrefix) {
                throw new Error("Invalid image_base64 format: prefix missing after split.");
            }
            const buffer = Buffer.from(base64WithoutPrefix, 'base64');
            
            await axios.put(uploadUrl, buffer, {
                headers: {
                    'Content-Type': 'application/octet-stream', // LinkedIn expects this for direct Base64
                    'Authorization': `Bearer ${linkedInAccessToken}`,
                    'X-Restli-Protocol-Version': '2.0.0',
                    'LinkedIn-Version': LINKEDIN_API_VERSION,
                },
                maxBodyLength: Infinity, // Important for large files
            });
            console.log(`Base64 image successfully uploaded to LinkedIn.`);

        } else if (image_url) {
            console.log(`Uploading image from remote URL to LinkedIn for asset: ${assetUrn}`);
            // LinkedIn does not have a direct mechanism for "importing from URL" in the same step.
            // The `assets` API is for uploading the binary *content*.
            // If `image_url` is the case, you should download the image first and then upload it as base64,
            // Or, if it is a share_url, use `share_url` instead of `image_url`.
            // If you really want to upload the image from a URL:
            // You would need to download it with Axios: `const imgBuffer = await axios.get(image_url, { responseType: 'arraybuffer' });`
            // and then use `axios.put(uploadUrl, imgBuffer.data, ...);`
            // For now, we will assume image_url will be used in share_content if there is no base64.
            share_url = image_url; // Re-assign to use as share_url in the post
            assetUrn = undefined; // No asset uploaded in this case
        }
    }

    const postPayload: any = {
      author: authorUrn,
      lifecycleState: 'PUBLISHED',
      specificContent: {
        'com.linkedin.ugc.ShareContent': {
          shareCommentary: {
            text: text_content,
          },
          shareMediaCategory: 'NONE', // Default, if no media
        },
      },
      visibility: {
        'com.linkedin.ugc.MemberNetworkVisibility': visibility,
      },
    };

    if (share_url) {
      postPayload.specificContent['com.linkedin.ugc.ShareContent'].shareMediaCategory = 'ARTICLE';
      postPayload.specificContent['com.linkedin.ugc.ShareContent'].media = [
        {
          status: 'READY',
          originalUrl: share_url,
        },
      ];
    } else if (assetUrn) {
      // If an image was uploaded, link the asset
      postPayload.specificContent['com.linkedin.ugc.ShareContent'].shareMediaCategory = 'IMAGE';
      postPayload.specificContent['com.linkedin.ugc.ShareContent'].media = [
        {
          status: 'READY',
          media: assetUrn, // Reference to the URN of the uploaded asset
        },
      ];
    }

    const postResponse = await axios.post(
      `https://api.linkedin.com/v2/ugcPosts`, // Endpoint to create User-Generated Content
      postPayload,
      {
        headers: {
          'Authorization': `Bearer ${linkedInAccessToken}`,
          'X-Restli-Protocol-Version': '2.0.0',
          'LinkedIn-Version': LINKEDIN_API_VERSION,
          'Content-Type': 'application/json',
        },
      }
    );

    const postId = postResponse.data.id; // LinkedIn returns the full URN here
    console.log(`LinkedIn post created successfully for user ${userId}. ID: ${postId}`);

    return NextResponse.json({
      status: "success",
      message: `LinkedIn post created successfully! Post ID: ${postId}.`,
      linkedin_post_id: postId,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error creating LinkedIn post for user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Unexpected error: ${e.message}. Could not create the LinkedIn post.`;
    if (e.response?.data?.error) {
      errorMessage = `LinkedIn API error: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 'ACCESS_DENIED') {
          errorMessage += ". Insufficient permissions. Ensure you have the 'w_member_social' or 'w_organization_social' scopes.";
      } else if (e.response.data.error.code === 'INVALID_ARGUMENT') {
          errorMessage += ". Invalid argument (e.g., target URN is not valid or incorrect format).";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}