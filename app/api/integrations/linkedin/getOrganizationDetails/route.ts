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
  const organizationUrn = searchParams.get('organization_urn'); // Espera un URN completo

  if (!organizationUrn || typeof organizationUrn !== 'string' || !organizationUrn.startsWith('urn:li:organization:')) {
    return NextResponse.json({ status: "error", message: "El URN de la organización de LinkedIn es obligatorio y debe tener el formato 'urn:li:organization:ID'." }, { status: 400 });
  }

  // Extraer el ID numérico si es necesario para el endpoint, aunque el URN completo se puede usar a veces.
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
      return NextResponse.json({ status: "error", message: "No LinkedIn connection found for this user. Por favor, conecta LinkedIn." }, { status: 200 });
    }

    const linkedInAccessToken = connectionData.access_token;

    // Obtener detalles de la organización
    const orgResponse = await axios.get(
      `https://api.linkedin.com/v2/organizations/${organizationId}`, // Usamos el ID numérico para este endpoint
      {
        headers: {
          'Authorization': `Bearer ${linkedInAccessToken}`,
          'X-Restli-Protocol-Version': '2.0.0',
          'LinkedIn-Version': LINKEDIN_API_VERSION,
        },
        params: {
            fields: 'id,localizedName,vanityName,organizationalPageUrl,followerCount' // Campos comunes
        }
      }
    );

    const orgData = orgResponse.data;

    console.log(`Detalles de la organización LinkedIn ${organizationUrn} obtenidos exitosamente para usuario ${userId}.`);

    return NextResponse.json({
      status: "success",
      message: `Detalles de la organización de LinkedIn (URN: ${organizationUrn}) obtenidos exitosamente.`,
      organization: {
        id: orgData.id,
        urn: `urn:li:organization:${orgData.id}`, // Re-construimos el URN
        name: orgData.localizedName,
        vanityName: orgData.vanityName || null, // Nombre de URL personalizada (ej: linkedin.com/company/vanityName)
        pageUrl: orgData.organizationalPageUrl || null,
        followerCount: orgData.followerCount || 0,
      },
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al obtener detalles de organización LinkedIn para user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Error inesperado: ${e.message}. No se pudieron obtener los detalles de la organización LinkedIn.`;
    if (e.response?.data?.error) {
      errorMessage = `Error de la API de LinkedIn: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 'ACCESS_DENIED') {
          errorMessage += ". Permisos insuficientes. Asegúrate de tener el scope 'r_organization_social'.";
      } else if (e.response.data.error.status === 404) {
          errorMessage += ". Organización no encontrada o ID incorrecto.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}