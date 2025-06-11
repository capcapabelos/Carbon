import { NextResponse, NextRequest } from 'next/server';

export async function GET(req: NextRequest) {
  // --- Logs de Depuración ---
  console.log('--- Iniciando app/api/integrations/notion/auth/route.ts ---');
  console.log('Timestamp:', new Date().toISOString());

  // Acceso a variables de entorno (asegúrate de que estén en .env.local con NEXT_PUBLIC_)
  const CLIENT_ID = process.env.NEXT_PUBLIC_NOTION_CLIENT_ID;
  const REDIRECT_URI = process.env.NEXT_PUBLIC_NOTION_REDIRECT_URI;

  console.log('Valor de NEXT_PUBLIC_NOTION_CLIENT_ID (leído):', CLIENT_ID);
  console.log('Valor de NEXT_PUBLIC_NOTION_REDIRECT_URI (leído):', REDIRECT_URI);

  // Estos son los permisos que solicitaste en la configuración de tu integración de Notion.
  // Asegúrate de que coincidan con los que marcaste.
  const SCOPES = 'read_user,read_content,update_content,insert_content';

  // --- Validación de Credenciales ---
  if (!CLIENT_ID || !REDIRECT_URI) {
    console.error('ERROR: Falta el valor del ID de cliente o la URI de redirección.');
    console.error('Asegúrate de que NEXT_PUBLIC_NOTION_CLIENT_ID y NEXT_PUBLIC_NOTION_REDIRECT_URI estén definidos en tu .env.local y el servidor haya sido reiniciado.');
    return NextResponse.json(
      { 
        error: 'Notion API credentials not configured.',
        details: 'Missing CLIENT_ID or REDIRECT_URI. Please check your environment variables.'
      },
      { status: 500 }
    );
  }

  // --- Construcción de la URL de Autorización de Notion ---
  // Es CRÍTICO que la redirect_uri sea codificada para la URL
  const encodedRedirectUri = encodeURIComponent(REDIRECT_URI);

  // Asegúrate de que en esta línea NO se añada un '&state=' al final.
  // La construcción de la URL es PURA, solo con las variables de entorno.
  const notionAuthUrl = `https://api.notion.com/v1/oauth/authorize?client_id=${CLIENT_ID}&response_type=code&owner=user&redirect_uri=${encodedRedirectUri}&scope=${SCOPES}`;

  console.log('URL de Redirección Final a Notion:', notionAuthUrl);
  console.log('--- Finalizando app/api/integrations/notion/auth/route.ts ---');

  // --- Redirección ---
  return NextResponse.redirect(notionAuthUrl);
}