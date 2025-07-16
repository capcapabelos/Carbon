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
      return NextResponse.json({ status: "error", message: "No LinkedIn connection found for this user. Por favor, conecta LinkedIn." }, { status: 200 });
    }

    const linkedInAccessToken = connectionData.access_token;

    // Obtener la lista de organizaciones que el usuario puede gestionar
    // La API de LinkedIn Graph tiene un endpoint específico para esto,
    // que devuelve las organizaciones a las que el usuario tiene acceso.
    const organizationsResponse = await axios.get(
      `https://api.linkedin.com/v2/organizationalEntityAcls`,
      {
        headers: {
          'Authorization': `Bearer ${linkedInAccessToken}`,
          'X-Restli-Protocol-Version': '2.0.0',
          'LinkedIn-Version': LINKEDIN_API_VERSION,
        },
        params: {
            q: 'roleAssignee', // Consulta por el usuario que tiene el rol
            oauth2_access_token: linkedInAccessToken, // A veces es necesario pasar el token aquí también para ciertos endpoints
        }
      }
    );

    const acls = organizationsResponse.data.elements; // Contiene los URNs de las organizaciones y roles

    if (acls.length === 0) {
        return NextResponse.json({ status: "success", message: "No se encontraron organizaciones de LinkedIn gestionadas por este usuario.", organizations: [] }, { status: 200 });
    }

    const organizationUrns = acls.map((acl: any) => acl.organizationalTarget); // Extrae los URNs

    // Ahora, para obtener los detalles (nombre, etc.) de cada organización,
    // necesitamos hacer una segunda llamada a la API de organizaciones por ID.
    // LinkedIn tiene un endpoint batch, o podemos iterar (más simple para menos orgs).
    const organizationDetailsPromises = organizationUrns.map((orgUrn: string) => {
        const orgId = orgUrn.split(':').pop(); // Extraer el ID numérico del URN
        if (!orgId) return null; // Saltar si el URN no tiene un formato esperado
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
            return null; // Devolver null para organizaciones que fallaron
        });
    });

    const organizations = (await Promise.all(organizationDetailsPromises)).filter(Boolean); // Filtrar nulos

    console.log(`Organizaciones LinkedIn gestionadas para el usuario ${userId} listadas exitosamente. Cantidad: ${organizations.length}`);

    return NextResponse.json({
      status: "success",
      message: `Páginas de empresa de LinkedIn gestionadas listadas exitosamente.`,
      organizations: organizations,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al listar organizaciones LinkedIn para user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Error inesperado: ${e.message}. No se pudieron listar las organizaciones LinkedIn.`;
    if (e.response?.data?.error) {
      errorMessage = `Error de la API de LinkedIn: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 'ACCESS_DENIED') {
          errorMessage += ". Permisos insuficientes. Asegúrate de tener el scope 'r_organization_social'.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}