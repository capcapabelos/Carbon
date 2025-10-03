import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
// Eliminamos la importación de SHOPIFY_API_VERSION de aquí, ya que el cliente GraphQL la lee de process.env.
// import { SHOPIFY_API_VERSION } from '@/lib/shopify/config'; 

// Importamos el cliente GraphQL que creamos
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient';

// Consulta GraphQL simple para obtener información de la tienda.
// Esto verifica que el token de acceso sea válido y esté activo.
const SHOP_QUERY = `
  query getShopInfo {
    shop {
      name
      url
      myshopifyDomain
    }
  }
`;

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    // 1. Obtener el token y el dominio de la tienda del usuario desde Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, shop_domain')
      .eq('user_id', userId)
      .eq('service_type', 'shopify')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Shopify connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Shopify connection found for this user." }, { status: 200 });
    }

    const { access_token, shop_domain } = connectionData;

    if (!access_token || !shop_domain) {
      return NextResponse.json({ status: "error", message: "Shopify access token or domain is missing in DB." }, { status: 200 });
    }

    // 2. Inicializar el cliente GraphQL
    const gqlClient = getShopifyGqlClient(shop_domain, access_token);

    // 3. Realizar la consulta GraphQL
    const gqlResponse = await gqlClient(SHOP_QUERY, {});
    
    // Si la llamada fue exitosa, extraemos los datos
    const shopData = gqlResponse.data.shop;

    // 4. Devolver la respuesta de éxito
    return NextResponse.json({ 
      status: "success", 
      message: `Shopify connection active for the store: ${shopData.name}.`,
      shop_name: shopData.name,
      shop_url: shopData.url
    }, { status: 200 });

  } catch (e: any) {
    // 5. Manejo centralizado de errores (incluyendo errores de token/GraphQL)
    
    const errorMessage = e.message || 'Unknown error';
    console.error(`Error checking Shopify connection for user ${userId}:`, errorMessage);

    // 🌟 MEJORA: Detectamos errores de autenticación (401 o mensaje de "Unauthorized")
    // El cliente GraphQL adjunta el código de estado HTTP 401 al mensaje de error si falla.
    if (errorMessage.includes('GraphQL HTTP Error 401') || errorMessage.includes('Unauthorized')) {
        // Marcamos la conexión como expirada en la base de datos y eliminamos el token
        await supabase
             .from('api_connections')
             .update({ 
                 connection_status: 'expired', 
                 error: `Token inválido o expirado. ${errorMessage.substring(0, 100)}...`, 
                 access_token: null, // Invalidamos el token en la DB
                 updated_at: new Date().toISOString(),
             })
             .eq('user_id', userId)
             .eq('service_type', 'shopify');

         return NextResponse.json({ 
             status: "error", 
             message: `Error verifying Shopify: The token is invalid or expired. Please reconnect your Shopify store.`,
             reconnect_required: true, // Añadimos un indicador claro para el frontend
         }, { status: 200 });
    }

    // Manejo de errores inesperados
    return NextResponse.json({ status: "error", message: `Unexpected error verifying Shopify: ${errorMessage}.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}