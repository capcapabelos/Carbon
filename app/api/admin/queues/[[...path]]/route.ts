// app/api/admin/queues/[[...path]]/route.ts
/**
 * Bull Board - Queue Monitoring Dashboard
 * Proporciona una interfaz web para monitorear colas, trabajos y métricas.
 * Acceso en: /api/admin/queues
 */

import { NextRequest, NextResponse } from 'next/server';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { getAllQueues } from '@/lib/queues/definitions'; // Asegúrate de que esta ruta sea correcta
import { apiLogger } from '@/lib/logger'; // Asegúrate de que esta ruta sea correcta

// --- Configuración de Bull Board ---
const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/api/admin/queues');

let bullBoard: ReturnType<typeof createBullBoard> | null = null;

function initializeBullBoard() {
  if (!bullBoard) {
    const queues = getAllQueues();

    bullBoard = createBullBoard({
      queues: queues.map((queue) => new BullMQAdapter(queue)),
      serverAdapter: serverAdapter,
    });

    apiLogger.info(
      { queueCount: queues.length },
      'Bull Board inicializado'
    );
  }

  return bullBoard;
}

// --- Middleware de Autenticación ---
/**
 * Authentication middleware
 * TODO: Implement proper authentication (e.g., check admin role)
 */
function isAuthenticated(req: NextRequest): boolean {
  // Para desarrollo, puedes permitir temporalmente todas las solicitudes
  // En producción, implementa la autenticación adecuada
  const authHeader = req.headers.get('authorization');
  const adminKey = process.env.ADMIN_API_KEY;

  if (!adminKey) {
    apiLogger.warn('ADMIN_API_KEY no está configurada, acceso a Bull Board restringido');
    return false;
  }

  return authHeader === `Bearer ${adminKey}`;
}

// --- Handlers de Ruta con Corrección de Tipado en Línea ---

/**
 * GET handler - Sirve la interfaz de usuario de Bull Board (o datos simulados)
 */
export async function GET(
  req: NextRequest,
  // ✅ SOLUCIÓN FINAL: Definición del tipo en línea para el segundo argumento
  // { params } es el contexto, y para [[...path]], 'path' es 'string[] | undefined'.
  { params }: { params: { path: string[] | undefined } } 
) {
  try {
    // 1. Verificar autenticación
    if (!isAuthenticated(req)) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // 2. Inicializar Bull Board
    initializeBullBoard();

    // 3. Procesar los segmentos de la ruta
    const path = params.path ? params.path.join('/') : '';
    const fullPath = `/api/admin/queues${path ? `/${path}` : ''}`;

    apiLogger.debug({ path: fullPath }, 'Solicitud a Bull Board');

    // Nota: Devolvemos datos simulados/proxy ya que el adaptador Express de Bull Board
    // requiere configuración adicional dentro de Next.js Route Handlers.
    return NextResponse.json({
      message: 'Bull Board endpoint (datos simulados/proxy)',
      note: 'For full UI functionality, consider a proxy setup or Bull Board React components',
      queues: getAllQueues().map((q) => q.name),
      endpoint: fullPath,
    });
  } catch (error) {
    apiLogger.error({ error }, 'Error en el endpoint de Bull Board (GET)');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * POST handler - Maneja las acciones de Bull Board
 */
export async function POST(
  req: NextRequest,
  // ✅ SOLUCIÓN FINAL: Definición del tipo en línea
  { params }: { params: { path: string[] | undefined } }
) {
  try {
    // 1. Verificar autenticación
    if (!isAuthenticated(req)) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // 2. Manejar la acción (simulado)
    const body = await req.json();
    
    apiLogger.info({ action: body.action, path: params.path?.join('/') }, 'Acción de Bull Board recibida');

    // Bull Board actions would typically be processed here

    return NextResponse.json({ success: true, action: body.action });
  } catch (error) {
    apiLogger.error({ error }, 'Error al manejar la acción de Bull Board (POST)');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}