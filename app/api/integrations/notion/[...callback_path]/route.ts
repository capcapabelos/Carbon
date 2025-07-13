// app/api/integrations/notion/[...callback_path]/route.ts
import { NextRequest, NextResponse } from 'next/server';
// ✅ AÑADE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

export async function GET(req: NextRequest) {
  console.log('--- Iniciando app/api/integrations/notion/[...callback_path]/route.ts ---');
  console.log('Timestamp:', new Date().toISOString());

  const { searchParams, pathname } = new URL(req.url);
  console.log('Ruta completa recibida:', pathname); // Ver qué ruta se está matcheando
  const code = searchParams.get('code');
  const error = searchParams.get('error');
  const state = searchParams.get('state'); // <--- user_id viene en el 'state'

  console.log('Parámetros recibidos: code:', code, 'error:', error, 'state:', state);

  const CLIENT_ID = process.env.NEXT_PUBLIC_NOTION_CLIENT_ID;
  const CLIENT_SECRET = process.env.NOTION_CLIENT_SECRET;
  const REDIRECT_URI = process.env.NEXT_PUBLIC_NOTION_REDIRECT_URI; // La URI registrada en Notion

  if (!CLIENT_ID || !CLIENT_SECRET || !REDIRECT_URI) {
    console.error('Faltan credenciales de Notion en el entorno para el callback.');
    // Redirige a una página de error si faltan ENV vars críticas
    return NextResponse.redirect(new URL('/dashboard/integrations?status=error&message=Server configuration error for Notion callback', req.url));
  }

  // --- Manejo de errores iniciales de Notion ---
  if (error) {
    console.error('Error de autorización de Notion:', error);
    // Si hay un error, intenta actualizar el estado de la conexión a 'error'
    if (state) { // 'state' es el userId
      try {
        await supabaseAdmin
          .from('api_connections')
          .upsert(
            {
              user_id: state,
              service_type: 'notion',
              connection_status: 'error',
              error: `OAuth error from Notion: ${error}`,
              updated_at: new Date().toISOString(),
              created_at: new Date().toISOString(), // Para nuevas inserciones si no existe
            },
            {
              onConflict: 'user_id,service_type',
            }
          );
      } catch (dbError) {
        console.error('Failed to save error to database during Notion callback (initial error):', dbError);
      }
    }
    return NextResponse.redirect(new URL(`/dashboard/integrations?status=error&message=${encodeURIComponent(error)}&tab=connections`, req.url));
  }

  // IMPORTANTE: Asegúrate de que este `if (!code)` siga siendo válido.
  if (!code) {
    console.error('Código de autorización de Notion no encontrado en el callback. Revisar URL y configuración.');
    return NextResponse.redirect(new URL('/dashboard/integrations?status=error&message=Missing Notion authorization code in callback', req.url));
  }

  // --- Verificación de estado (state) ---
  if (!state) {
    console.error('ERROR: State (userId) missing from Notion callback.');
    return NextResponse.redirect(new URL('/dashboard/integrations?status=error&message=Missing user ID in Notion callback state', req.url));
  }
  const userId = state; // Asignamos el userId desde el state

  try {
    const response = await fetch('https://api.notion.com/v1/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`
      },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code: code,
        redirect_uri: REDIRECT_URI // Asegúrate de que esta sea la URI *registrada* en Notion
      })
    });

    const data = await response.json();

    if (!response.ok) {
      console.error('Error al intercambiar código por token con Notion:', data);
      const errorMessage = data.error_description || data.error || 'Unknown Notion API error during token exchange';
      // Si hay un error, intenta actualizar el estado de la conexión a 'error'
      try {
        await supabaseAdmin
          .from('api_connections')
          .upsert(
            {
              user_id: userId,
              service_type: 'notion',
              connection_status: 'error',
              error: `Token exchange failed: ${errorMessage}`,
              updated_at: new Date().toISOString(),
              created_at: new Date().toISOString(),
            },
            {
              onConflict: 'user_id,service_type',
            }
          );
      } catch (dbError) {
        console.error('Failed to save error to database during Notion token exchange:', dbError);
      }
      return NextResponse.redirect(new URL(`/dashboard/integrations?status=error&message=${encodeURIComponent(errorMessage)}&tab=connections`, req.url));
    }

    const { access_token, workspace_id, workspace_name, bot_id } = data;

    console.log('Notion Access Token obtenido:', access_token);
    console.log('Notion Workspace ID:', workspace_id);
    console.log('Notion Workspace Name:', workspace_name);
    console.log('Notion Bot ID:', bot_id);
    console.log('Notion State (userId):', userId);
    
    // ✅ CAMBIO CLAVE: Implementación de la lógica para guardar estos tokens en tu DB con Supabase
    await supabaseAdmin
      .from('api_connections')
      .upsert(
        {
          user_id: userId,
          service_type: 'notion',
          connection_status: 'connected',
          access_token: access_token,
          // Notion no siempre devuelve refresh_token o expires_at para integraciones de bot
          refresh_token: null, 
          expires_at: null,
          // Campos adicionales de Notion (asegúrate que existan en tu tabla)
          workspace_id: workspace_id, 
          workspace_name: workspace_name,
          bot_id: bot_id,
          updated_at: new Date().toISOString(),
          created_at: new Date().toISOString(), // Para nuevas inserciones
        },
        {
          onConflict: 'user_id,service_type', // Clave primaria compuesta
        }
      )
      .select(); // Opcional: para obtener el registro insertado/actualizado

    console.log('DEBUG: Datos de conexión de Notion guardados en DB.');
    console.log('--- Finalizando app/api/integrations/notion/[...callback_path]/route.ts con éxito ---');
    return NextResponse.redirect(new URL(`/dashboard/integrations?status=success&message=${encodeURIComponent(`Notion conectado con éxito para ${workspace_name}!`)}&tab=connections`, req.url));

  } catch (error: any) {
    console.error('Error general durante la conexión con Notion (callback):', error);
    const errorMessage = error.message || 'unknown_error';
    // Intenta guardar el error en la base de datos si tenemos el userId
    if (userId) {
      try {
        await supabaseAdmin
          .from('api_connections')
          .upsert(
            {
              user_id: userId,
              service_type: 'notion',
              connection_status: 'error',
              error: errorMessage,
              updated_at: new Date().toISOString(),
              created_at: new Date().toISOString(),
            },
            {
              onConflict: 'user_id,service_type',
            }
          );
      } catch (dbError) {
        console.error('Failed to save error to database during Notion callback (general catch):', dbError);
      }
    }
    return NextResponse.redirect(new URL(`/dashboard/integrations?status=error&message=${encodeURIComponent(errorMessage)}&tab=connections`, req.url));
  }
}

// Métodos no soportados (NO CAMBIAN)
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}