import { NextResponse, NextRequest } from 'next/server';

export async function GET(req: NextRequest) {
  // --- Logs de Depuración ---
  console.log('--- DEBUG: Iniciando app/api/integrations/notion/auth/route.ts ---');
  console.log('DEBUG: Timestamp:', new Date().toISOString());

  const CLIENT_ID = process.env.NEXT_PUBLIC_NOTION_CLIENT_ID;
  const REDIRECT_URI = process.env.NEXT_PUBLIC_NOTION_REDIRECT_URI;

  console.log('DEBUG: Valor de NEXT_PUBLIC_NOTION_CLIENT_ID (leído):', CLIENT_ID ? 'Configurado' : 'FALTA');
  console.log('DEBUG: Valor de NEXT_PUBLIC_NOTION_REDIRECT_URI (leído desde ENV):', REDIRECT_URI); // Muestra el valor de la ENV

  const SCOPES = 'read_user,read_content,update_content,insert_content';

  if (!CLIENT_ID || !REDIRECT_URI) {
    console.error('ERROR: Falta el valor del ID de cliente o la URI de redirección.');
    console.error('Asegúrate de que NEXT_PUBLIC_NOTION_CLIENT_ID y NEXT_PUBLIC_NOTION_REDIRECT_URI estén definidos en tu .env.local/variables de entorno de producción y el servidor haya sido reiniciado.');
    return NextResponse.json(
      { 
        error: 'Notion API credentials not configured.',
        details: 'Missing CLIENT_ID or REDIRECT_URI. Please check your environment variables.'
      },
      { status: 500 }
    );
  }

  const encodedRedirectUri = encodeURIComponent(REDIRECT_URI);
  
  // LOG CRÍTICO: La URL de redirección EXACTA que se enviará a Notion en la fase de autorización
  console.log('DEBUG: REDIRECT_URI codificada enviada a Notion (AUTH):', encodedRedirectUri);
  console.log('DEBUG: REDIRECT_URI DECODIFICADA enviada a Notion (AUTH):', decodeURIComponent(encodedRedirectUri)); // Para fácil comparación

  const notionAuthUrl = `https://api.notion.com/v1/oauth/authorize?client_id=${CLIENT_ID}&response_type=code&owner=user&redirect_uri=${encodedRedirectUri}&scope=${SCOPES}`;

  console.log('DEBUG: URL completa de Redirección a Notion (AUTH):', notionAuthUrl);
  console.log('--- DEBUG: Finalizando app/api/integrations/notion/auth/route.ts ---');

  return NextResponse.redirect(notionAuthUrl);
}