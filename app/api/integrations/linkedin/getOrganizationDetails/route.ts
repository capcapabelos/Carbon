// app/api/integrations/linkedin/getOrganizationDetails/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import axios from 'axios';

const LINKEDIN_API_VERSION = '202405';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const organizationUrn = searchParams.get('organization_urn'); // Expects a full URN

  if (!organizationUrn || typeof organizationUrn !== 'string' || !organizationUrn.startsWith('urn:li:organization:')) {
    return NextResponse.json({ status: "error", message: "The LinkedIn organization URN is required and must be in the format 'urn:li:organization:ID'." }, { status: 400 });
  }

  // Extract the numeric ID if needed for the endpoint, although the full URN can sometimes be used.
  const organizationId = organizationUrn.split(':').pop();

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

    // Get organization details
    const orgResponse = await axios.get(
      `https://api.linkedin.com/v2/organizations/${organizationId}`, // We use the numeric ID for this endpoint
      {
        headers: {
          'Authorization': `Bearer ${linkedInAccessToken}`,
          'X-Restli-Protocol-Version': '2.0.0',
          'LinkedIn-Version': LINKEDIN_API_VERSION,
        },
        params: {
            fields: 'id,localizedName,vanityName,organizationalPageUrl,followerCount' // Common fields
        }
      }
    );

    const orgData = orgResponse.data;

    console.log(`LinkedIn organization details for ${organizationUrn} successfully retrieved for user ${userId}.`);

    return NextResponse.json({
      status: "success",
      message: `LinkedIn organization details (URN: ${organizationUrn}) successfully retrieved.`,
      organization: {
        id: orgData.id,
        urn: `urn:li:organization:${orgData.id}`, // Reconstruct the URN
        name: orgData.localizedName,
        vanityName: orgData.vanityName || null, // Custom URL name (e.g., linkedin.com/company/vanityName)
        pageUrl: orgData.organizationalPageUrl || null,
        followerCount: orgData.followerCount || 0,
      },
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error retrieving LinkedIn organization details for user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Unexpected error: ${e.message}. Could not retrieve the LinkedIn organization details.`;
    if (e.response?.data?.error) {
      errorMessage = `LinkedIn API error: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 'ACCESS_DENIED') {
          errorMessage += ". Insufficient permissions. Ensure you have the 'r_organization_social' scope.";
      } else if (e.response.data.error.status === 404) {
          errorMessage += ". Organization not found or incorrect ID.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}