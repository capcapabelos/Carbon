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
      return NextResponse.json({ status: "error", message: "No LinkedIn connection found for this user. Por favor, conecta LinkedIn." }, { status: 200 });
    }

    const linkedInAccessToken = connectionData.access_token;

    // Obtener el perfil personal del usuario autenticado
    const profileResponse = await axios.get(
      `https://api.linkedin.com/v2/me`, // Endpoint para el perfil personal
      {
        headers: {
          'Authorization': `Bearer ${linkedInAccessToken}`,
          'X-Restli-Protocol-Version': '2.0.0',
          'LinkedIn-Version': LINKEDIN_API_VERSION,
        },
        params: {
            fields: 'id,firstName,lastName,profilePicture(displayImage~:playableStreams),vanityName' // Campos de perfil útiles
        }
      }
    );

    const profileData = profileResponse.data;

    let profilePictureUrl = null;
    try {
        // LinkedIn API puede devolver múltiples URLs de imagen. Buscamos la 'original' o la más grande.
        profilePictureUrl = profileData.profilePicture?.['displayImage~']?.elements.find(
            (el: any) => el.data['com.linkedin.digitalmedia.mediaartifact.StillImage'].original || el.data['com.linkedin.digitalmedia.mediaartifact.StillImage'].displayImageReference.vectorImage.rootUrl
        )?.identifiers[0]?.identifier;
    } catch (picError) {
        console.warn("Could not parse LinkedIn profile picture URL:", picError);
    }


    console.log(`Perfil personal de LinkedIn para usuario ${userId} obtenido exitosamente.`);

    return NextResponse.json({
      status: "success",
      message: `Información del perfil personal de LinkedIn obtenida exitosamente.`,
      profile: {
        id: profileData.id,
        urn: `urn:li:person:${profileData.id}`, // El URN del perfil
        firstName: profileData.firstName?.localized?.en_US || profileData.firstName?.preferredLocale?.localizedName,
        lastName: profileData.lastName?.localized?.en_US || profileData.lastName?.preferredLocale?.localizedName,
        fullName: `${profileData.firstName?.localized?.en_US || ''} ${profileData.lastName?.localized?.en_US || ''}`.trim(),
        profilePictureUrl: profilePictureUrl,
        vanityName: profileData.vanityName || null, // URL personalizada del perfil
      },
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al obtener perfil de LinkedIn para user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Error inesperado: ${e.message}. No se pudo obtener el perfil de LinkedIn.`;
    if (e.response?.data?.error) {
      errorMessage = `Error de la API de LinkedIn: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 'ACCESS_DENIED') {
          errorMessage += ". Permisos insuficientes. Asegúrate de tener el scope 'r_liteprofile'.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}