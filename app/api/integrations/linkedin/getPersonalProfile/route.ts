// app/api/integrations/linkedin/getPersonalProfile/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import axios from 'axios';

const LINKEDIN_API_VERSION = '202405';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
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

    // Obtener el perfil personal del usuario autenticado
    const profileResponse = await axios.get(
      `https://api.linkedin.com/v2/me`, // Endpoint for the personal profile
      {
        headers: {
          'Authorization': `Bearer ${linkedInAccessToken}`,
          'X-Restli-Protocol-Version': '2.0.0',
          'LinkedIn-Version': LINKEDIN_API_VERSION,
        },
        params: {
            fields: 'id,firstName,lastName,profilePicture(displayImage~:playableStreams),vanityName' // Useful profile fields
        }
      }
    );

    const profileData = profileResponse.data;

    let profilePictureUrl = null;
    try {
        // LinkedIn API can return multiple image URLs. We look for the 'original' or the largest one.
        profilePictureUrl = profileData.profilePicture?.['displayImage~']?.elements.find(
            (el: any) => el.data['com.linkedin.digitalmedia.mediaartifact.StillImage'].original || el.data['com.linkedin.digitalmedia.mediaartifact.StillImage'].displayImageReference.vectorImage.rootUrl
        )?.identifiers[0]?.identifier;
    } catch (picError) {
        console.warn("Could not parse LinkedIn profile picture URL:", picError);
    }


    console.log(`LinkedIn personal profile for user ${userId} successfully retrieved.`);

    return NextResponse.json({
      status: "success",
      message: `LinkedIn personal profile information successfully retrieved.`,
      profile: {
        id: profileData.id,
        urn: `urn:li:person:${profileData.id}`, // The profile URN
        firstName: profileData.firstName?.localized?.en_US || profileData.firstName?.preferredLocale?.localizedName,
        lastName: profileData.lastName?.localized?.en_US || profileData.lastName?.preferredLocale?.localizedName,
        fullName: `${profileData.firstName?.localized?.en_US || ''} ${profileData.lastName?.localized?.en_US || ''}`.trim(),
        profilePictureUrl: profilePictureUrl,
        vanityName: profileData.vanityName || null, // Custom profile URL
      },
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error retrieving LinkedIn profile for user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Unexpected error: ${e.message}. Could not retrieve the LinkedIn profile.`;
    if (e.response?.data?.error) {
      errorMessage = `LinkedIn API error: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 'ACCESS_DENIED') {
          errorMessage += ". Insufficient permissions. Ensure you have the 'r_liteprofile' scope.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}