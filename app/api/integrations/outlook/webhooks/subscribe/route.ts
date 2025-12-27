import { NextResponse } from 'next/server';
import { createOutlookSubscriptions } from '@/lib/integrations/outlook/subscriptionService';

/**
 * Endpoint para disparar la creación de suscripciones de forma manual o automática.
 * Este handler utiliza la lógica centralizada del servicio para asegurar consistencia.
 */
export async function POST(request: Request) {
    try {
        // 1. Extraer el userId del cuerpo de la petición
        const body = await request.json();
        const { userId } = body;

        if (!userId) {
            return NextResponse.json(
                { message: 'El campo userId es obligatorio en el cuerpo de la petición.' },
                { status: 400 }
            );
        }

        console.info(`[SUBSCRIBE] Petición recibida para el usuario: ${userId}`);

        // 2. Ejecutar la lógica de suscripción (Llamada al Servicio)
        // El servicio ya maneja el entorno (prod/dev) y los tokens individuales.
        const results = await createOutlookSubscriptions(userId);

        // 3. Evaluar el resultado global
        if (results.success > 0) {
            return NextResponse.json({
                message: `Proceso completado: ${results.success} recursos suscritos con éxito.`,
                results
            }, { status: 201 });
        } else {
            return NextResponse.json({
                message: 'No se pudo crear ninguna suscripción en Microsoft Graph.',
                errors: results.failed > 0 ? 'Revisa los logs del servidor para más detalles.' : 'Ninguno.'
            }, { status: 500 });
        }

    } catch (error: any) {
        console.error('[SUBSCRIBE ERROR]:', error.message);
        return NextResponse.json({ 
            error: 'Fallo interno al procesar la suscripción.', 
            details: error.message 
        }, { status: 500 });
    }
}

/**
 * SEGURIDAD: Solo permitimos POST para creación de recursos.
 */
export async function GET() { return NextResponse.json({ message: 'Método no permitido. Use POST.' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Método no permitido.' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Método no permitido.' }, { status: 405 }); }