// app/api/credentials/test/route.ts
// API para testear credenciales antes de guardarlas
// 🔥 ACTUALIZADO: Usa el registry de testers para escalabilidad

import { NextRequest, NextResponse } from 'next/server';
import { testCredentials, hasTester, getAvailableServices } from '@/lib/nodes/credentials/testers';
import { requirePermission } from '@/lib/graphs/auth';

// ============================================================================
// POST: Testear credenciales
// ============================================================================

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const body = await req.json();
    const { serviceType, credentialType, credentials } = body;

    if (!serviceType || !credentialType || !credentials) {
      return NextResponse.json(
        { success: false, error: 'serviceType, credentialType and credentials are required' },
        { status: 400 }
      );
    }

    // Verificar si el servicio tiene tester
    if (!hasTester(serviceType)) {
      return NextResponse.json(
        { 
          success: false, 
          error: `Testing not implemented for service: ${serviceType}`,
          availableServices: getAvailableServices(),
        },
        { status: 400 }
      );
    }

    // Testear usando el registry
    const result = await testCredentials(serviceType, credentialType, credentials);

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
// GET: Listar servicios disponibles para test
// ============================================================================

export async function GET() {
  return NextResponse.json({
    success: true,
    data: {
      availableServices: getAvailableServices(),
    },
  });
}
