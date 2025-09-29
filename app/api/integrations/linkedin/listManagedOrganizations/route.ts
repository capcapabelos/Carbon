// app/api/integrations/linkedin/listManagedOrganizations/route.ts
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

    // Get the list of organizations the user can manage
    // The LinkedIn Graph API has a specific endpoint for this,
    // which returns the organizations the user has access to.
    const organizationsResponse = await axios.get(
      `https://api.linkedin.com/v2/organizationalEntityAcls`,
      {
        headers: {
          'Authorization': `Bearer ${linkedInAccessToken}`,
          'X-Restli-Protocol-Version': '2.0.0',
          'LinkedIn-Version': LINKEDIN_API_VERSION,
        },
        params: {
            q: 'roleAssignee', // Query by the user who has the role
            oauth2_access_token: linkedInAccessToken, // Sometimes it's necessary to pass the token here too for certain endpoints
        }
      }
    );

    const acls = organizationsResponse.data.elements; // Contains the URNs of organizations and roles

    if (acls.length === 0) {
        return NextResponse.json({ status: "success", message: "No LinkedIn organizations managed by this user were found.", organizations: [] }, { status: 200 });
    }

    const organizationUrns = acls.map((acl: any) => acl.organizationalTarget); // Extracts the URNs

    // Now, to get the details (name, etc.) of each organization,
    // we need to make a second call to the organizations API by ID.
    // LinkedIn has a batch endpoint, or we can iterate (simpler for fewer organizations).
    const organizationDetailsPromises = organizationUrns.map((orgUrn: string) => {
        const orgId = orgUrn.split(':').pop(); // Extract the numeric ID from the URN
        if (!orgId) return null; // Skip if the URN does not have an expected format
        return axios.get(
            `https://api.linkedin.com/v2/organizations/${orgId}`,
            {
                headers: {
                    'Authorization': `Bearer ${linkedInAccessToken}`,
                    'X-Restli-Protocol-Version': '2.0.0',
                    'LinkedIn-Version': LINKEDIN_API_VERSION,
                },
                params: {
                    fields: 'id,localizedName,vanityName,organizationalPageUrl,followerCount'
                }
            }
        ).then(res => ({
            id: res.data.id,
            urn: `urn:li:organization:${res.data.id}`,
            name: res.data.localizedName,
            vanityName: res.data.vanityName || null,
            pageUrl: res.data.organizationalPageUrl || null,
            followerCount: res.data.followerCount || 0,
        })).catch(err => {
            console.error(`Error fetching details for organization ${orgUrn}:`, err.message || err.response?.data);
            return null; // Return null for organizations that failed
        });
    });

    const organizations = (await Promise.all(organizationDetailsPromises)).filter(Boolean); // Filter nulls

    console.log(`Managed LinkedIn organizations for user ${userId} listed successfully. Count: ${organizations.length}`);

    return NextResponse.json({
      status: "success",
      message: `Managed LinkedIn Company Pages listed successfully.`,
      organizations: organizations,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error listing LinkedIn organizations for user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Unexpected error: ${e.message}. Could not list LinkedIn organizations.`;
    if (e.response?.data?.error) {
      errorMessage = `LinkedIn API error: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 'ACCESS_DENIED') {
          errorMessage += ". Insufficient permissions. Ensure you have the 'r_organization_social' scope.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}