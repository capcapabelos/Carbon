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
import { getAllQueues } from '@/lib/queues/definitions';
import { apiLogger } from '@/lib/logger';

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
function isAuthenticated(req: NextRequest): boolean {
  const authHeader = req.headers.get('authorization');
  const adminKey = process.env.ADMIN_API_KEY;

  if (!adminKey) {
    apiLogger.warn('ADMIN_API_KEY no está configurada, acceso a Bull Board restringido');
    return false;
  }

  return authHeader === `Bearer ${adminKey}`;
}

// --- Tipado de Parámetros para Rutas Catch-All Opcionales ---

/**
 * Define el tipo correcto para los parámetros de ruta en [[...path]]
 * En una ruta catch-all opcional, 'path' puede ser string[] o undefined.
 */
interface RouteParams {
  params: {
    // 💡 SOLUCIÓN: Usar 'string[] | undefined' es el tipo correcto
    // para rutas Next.js App Router con [[...path]].
    path: string[] | undefined; 
  };
}

// --- Handlers de Ruta ---

/**
 * GET handler - Sirve la interfaz de usuario de Bull Board (o datos simulados)
 */
export async function GET(
  req: NextRequest,
  { params }: RouteParams // 💡 Uso del tipo corregido
) {
  try {
    // 1. Verificar autenticación
    if (!isAuthenticated(req)) {
      return NextResponse.json(
        { error: 'No autorizado' },
        { status: 401 }
      );
    }

    // 2. Inicializar Bull Board
    initializeBullBoard();

    // 3. Procesar los segmentos de la ruta
    const path = params.path ? params.path.join('/') : '';
    const fullPath = `/api/admin/queues${path ? `/${path}` : ''}`;

    apiLogger.debug({ path: fullPath }, 'Solicitud a Bull Board');

    // Nota: Dado que Bull Board usa un adaptador Express, devolver directamente
    // los datos aquí es una solución simplificada para Next.js Route Handlers.
    // Para la UI completa, se requiere una configuración de proxy o un servidor Express separado.
    return NextResponse.json({
      message: 'Endpoint de Bull Board (datos simulados/proxy)',
      note: 'Para la funcionalidad completa de la UI, considere el proxy o el componente React de Bull Board',
      queues: getAllQueues().map((q) => q.name),
      endpoint: fullPath,
    });
  } catch (error) {
    apiLogger.error({ error }, 'Error en el endpoint de Bull Board (GET)');
    return NextResponse.json(
      { error: 'Error interno del servidor' },
      { status: 500 }
    );
  }
}

/**
 * POST handler - Maneja las acciones de Bull Board
 */
export async function POST(
  req: NextRequest,
  { params }: RouteParams // 💡 Uso del tipo corregido
) {
  try {
    // 1. Verificar autenticación
    if (!isAuthenticated(req)) {
      return NextResponse.json(
        { error: 'No autorizado' },
        { status: 401 }
      );
    }

    // 2. Manejar la acción (simulado)
    const body = await req.json();
    
    // Aquí es donde se integrarían las acciones reales de Bull Board
    apiLogger.info({ action: body.action, path: params.path?.join('/') }, 'Acción de Bull Board recibida');

    return NextResponse.json({ success: true, action: body.action });
  } catch (error) {
    apiLogger.error({ error }, 'Error al manejar la acción de Bull Board (POST)');
    return NextResponse.json(
      { error: 'Error interno del servidor' },
      { status: 500 }
    );
  }
}