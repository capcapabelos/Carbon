// app/api/integrations/notion/[...callback_path]/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function GET(req: NextRequest) {
  console.log('--- Iniciando app/api/integrations/notion/[...callback_path]/route.ts ---');
  console.log('Timestamp:', new Date().toISOString());

  const { searchParams, pathname } = new URL(req.url);
  console.log('Ruta completa recibida:', pathname); // Ver qué ruta se está matcheando
  const code = searchParams.get('code');
  const error = searchParams.get('error');
  const state = searchParams.get('state'); // <--- Sigue extrayendo el state

  console.log('Parámetros recibidos: code:', code, 'error:', error, 'state:', state);

  if (error) {
    console.error('Error de autorización de Notion:', error);
    return NextResponse.redirect(new URL('/dashboard/integrations?status=error&message=Notion connection failed (Error from Notion)', req.url));
  }

  // IMPORTANTE: Asegúrate de que este `if (!code)` siga siendo válido.
  // Si el `code` es el que realmente falta por alguna razón, este log te ayudará.
  if (!code) {
    console.error('Código de autorización de Notion no encontrado en el callback. Revisar URL y configuración.');
    return NextResponse.redirect(new URL('/dashboard/integrations?status=error&message=Missing Notion authorization code in callback', req.url));
  }

  const CLIENT_ID = process.env.NEXT_PUBLIC_NOTION_CLIENT_ID;
  const CLIENT_SECRET = process.env.NOTION_CLIENT_SECRET;
  // La REDIRECT_URI debe seguir apuntando a la URI que Notion espera redirigir,
  // que es http://localhost:3000/api/integraciones/notion/callback (la base sin [...path])
  const REDIRECT_URI = process.env.NEXT_PUBLIC_NOTION_REDIRECT_URI;

  if (!CLIENT_ID || !CLIENT_SECRET || !REDIRECT_URI) {
    console.error('Faltan credenciales de Notion en el entorno para el callback.');
    return NextResponse.redirect(new URL('/dashboard/integrations?status=error&message=Server configuration error for Notion callback', req.url));
  }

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
      return NextResponse.redirect(new URL(`/dashboard/integrations?status=error&message=${encodeURIComponent(data.error_description || 'Unknown Notion API error during token exchange')}`, req.url));
    }

    const { access_token, workspace_id, workspace_name, bot_id } = data;

    console.log('Notion Access Token obtenido:', access_token);
    console.log('Notion Workspace ID:', workspace_id);
    console.log('Notion Workspace Name:', workspace_name);
    console.log('Notion Bot ID:', bot_id);
    console.log('Notion State (recibido):', state);

    // TODO: Implementar la lógica para guardar estos tokens en tu DB

    console.log('--- Finalizando app/api/integrations/notion/[...callback_path]/route.ts con éxito ---');
    return NextResponse.redirect(new URL(`/dashboard/integrations?status=success&message=${encodeURIComponent(`Notion conectado con éxito para ${workspace_name}!`)}`, req.url));

  } catch (error: any) {
    console.error('Error general durante la conexión con Notion (callback):', error);
    return NextResponse.redirect(new URL('/dashboard/integrations?status=error&message=Internal server error during Notion connection callback', req.url));
  }
}