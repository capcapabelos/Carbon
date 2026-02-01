// app/api/integrations/[service]/disconnect/route.ts
/**
 * Disconnect Genérico para cualquier integración
 * 
 * DELETE /api/integrations/[service]/disconnect
 * 
 * ⚠️ IMPORTANTE: Borra de la tabla correcta según el tipo:
 *    - OAuth services → api_connections
 *    - Credential services → user_credentials
 */

import { NextRequest, NextResponse } from 'next/server';
import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';

// Admin client para operaciones privilegiadas
const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// OAuth services → api_connections
const OAUTH_SERVICES = [
  'shopify', 'calendar', 'outlook', 'facebook', 'gmail', 'drive', 'notion', 'slack',
];

// Credential services → user_credentials
const CREDENTIAL_SERVICES = [
  'oracle', 'mysql', 'postgresql', 'supabase', 'sqlserver', 'dynamodb', 'mongodb', 'redis', 'discord',
];

const ALL_SERVICES = [...OAUTH_SERVICES, ...CREDENTIAL_SERVICES];

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ service: string }> } // Cambio: params es Promise
) {
  try {
    const { service: rawService } = await context.params; // Cambio: usar await
    const service = rawService.toLowerCase();

    // Validar servicio
    if (!ALL_SERVICES.includes(service)) {
      return NextResponse.json(
        { success: false, error: `Service "${service}" not recognized` },
        { status: 400 }
      );
    }

    // 🔐 Obtener usuario autenticado
    const supabase = createRouteHandlerClient({ cookies });
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const isOAuth = OAUTH_SERVICES.includes(service);
    const tableName = isOAuth ? 'api_connections' : 'user_credentials';

    const { error: deleteError } = await supabaseAdmin
      .from(tableName)
      .delete()
      .eq('user_id', user.id)
      .eq('service_type', service);

    if (deleteError) {
      console.error(`[Disconnect] Error deleting ${service} from ${tableName}:`, deleteError);
      return NextResponse.json(
        { success: false, error: 'Failed to disconnect' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: `${service} disconnected successfully`,
    });

  } catch (error: any) {
    console.error('[Disconnect] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

// Compatibilidad POST
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ service: string }> } // Cambio: params es Promise
) {
  return DELETE(request, context);
}

// Bloquear otros métodos
export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}