// app/api/admin/queues/[[...path]]/route.ts
/**
 * Bull Board - Queue Monitoring Dashboard
 * Provides a web UI for monitoring queues, jobs, and metrics
 * Access at: /api/admin/queues
 */

import { NextRequest, NextResponse } from 'next/server';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { getAllQueues } from '@/lib/queues/definitions';
import { apiLogger } from '@/lib/logger';

// --- Corrección Aplicada: Definición del Contexto de Ruta ---

/**
 * Define la estructura del objeto de contexto para rutas dinámicas.
 * Requerido para rutas catch-all como [[...path]].
 */
interface RouteContext {
  params: {
    // La clave 'path' debe coincidir con el nombre de la ruta dinámica
    path?: string[]; 
  };
}

// -------------------------------------------------------------

// Create Express adapter for Bull Board
const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/api/admin/queues');

// Initialize Bull Board with all queues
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
      'Bull Board initialized'
    );
  }
  
  return bullBoard;
}

/**
 * Authentication middleware
 * TODO: Implement proper authentication (e.g., check admin role)
 */
function isAuthenticated(req: NextRequest): boolean {
  // For development, you can temporarily allow all requests
  // In production, implement proper authentication
  const authHeader = req.headers.get('authorization');
  const adminKey = process.env.ADMIN_API_KEY;

  if (!adminKey) {
    apiLogger.warn('ADMIN_API_KEY not set, Bull Board access restricted');
    return false;
  }

  return authHeader === `Bearer ${adminKey}`;
}

/**
 * GET handler - Serve Bull Board UI
 */
export async function GET(
  req: NextRequest,
  context: RouteContext // <--- CORRECCIÓN: Uso de la interfaz explícita
) {
  try {
    // Check authentication
    if (!isAuthenticated(req)) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // Initialize Bull Board
    initializeBullBoard();

    // Get the path segments
    // Accedemos a los parámetros a través del objeto context
    const path = context.params.path ? context.params.path.join('/') : '';
    const fullPath = `/api/admin/queues${path ? `/${path}` : ''}`;

    apiLogger.debug({ path: fullPath }, 'Bull Board request');

    // Note: Bull Board with Express adapter needs special handling in Next.js
    // This is a simplified version. For full functionality, consider:
    // 1. Running Bull Board on a separate Express server
    // 2. Using a Next.js API route proxy
    // 3. Using Bull Board's React components directly

    return NextResponse.json({
      message: 'Bull Board endpoint',
      note: 'For full UI functionality, run Bull Board on a separate port',
      queues: getAllQueues().map((q) => q.name),
      endpoint: '/api/admin/queues',
    });
  } catch (error) {
    apiLogger.error({ error }, 'Error in Bull Board endpoint');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * POST handler - Handle Bull Board actions
 */
export async function POST(req: NextRequest) {
  try {
    // Check authentication
    if (!isAuthenticated(req)) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const body = await req.json();
    apiLogger.info({ action: body.action }, 'Bull Board action');

    // Handle specific actions
    // Bull Board actions would be processed here

    return NextResponse.json({ success: true });
  } catch (error) {
    apiLogger.error({ error }, 'Error handling Bull Board action');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}