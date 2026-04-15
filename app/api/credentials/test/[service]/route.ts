// app/api/credentials/test/[service]/route.ts
// Ruta dinámica para testear credenciales de cualquier servicio
// Ejemplo: POST /api/credentials/test/github

import { NextRequest, NextResponse } from 'next/server';
import { testCredentials, hasTester, getAvailableServices } from '@/lib/nodes/credentials/testers';
import { requirePermission } from '@/lib/graphs/auth';

interface RouteParams {
  params: Promise<{
    service: string;
  }>;
}

// ============================================================================
// POST: Testear credenciales de un servicio específico
// ============================================================================

export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { service } = await params;
    
    // Verificar si el servicio tiene tester
    if (!hasTester(service)) {
      return NextResponse.json(
        { 
          success: false, 
          error: `Testing not implemented for service: ${service}`,
          availableServices: getAvailableServices(),
        },
        { status: 400 }
      );
    }

    const body = await req.json();
    const { credentialType, credentials } = body;

    if (!credentialType || !credentials) {
      return NextResponse.json(
        { success: false, error: 'credentialType and credentials are required' },
        { status: 400 }
      );
    }

    // Testear credenciales
    const result = await testCredentials(service, credentialType, credentials);

    return NextResponse.json(result);

  } catch (error: any) {
    console.error('[Credentials Test] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}

// ============================================================================
// GET: Info sobre el tester del servicio
// ============================================================================

export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    const { service } = await params;
    
    if (!hasTester(service)) {
      return NextResponse.json(
        { 
          success: false, 
          error: `No tester available for service: ${service}`,
          availableServices: getAvailableServices(),
        },
        { status: 404 }
      );
    }

    // Devolver info del tester (sin ejecutar)
    return NextResponse.json({
      success: true,
      data: {
        service,
        available: true,
      },
    });

  } catch (error: any) {
    console.error('[Credentials Test] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}