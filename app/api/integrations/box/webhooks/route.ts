// app/api/integrations/box/webhooks/route.ts

import { NextResponse } from 'next/server';
import { createHmac } from 'crypto';
import { getBoxPollingQueue, PollingJobData } from '@/lib/queues/polling-definitions';
import supabaseAdmin from '@/lib/db/client';

/**
 * Valida la firma del webhook de Box para asegurar que la petición es legítima.
 */
function validateBoxSignature(body: string, headers: Headers): boolean {
  const signatureKey = process.env.BOX_WEBHOOK_PRIMARY_KEY;
  if (!signatureKey) return false;

  const signaturePath = headers.get('box-signature-primary');
  const timeStamp = headers.get('box-delivery-timestamp');

  if (!signaturePath || !timeStamp) return false;

  // El HMAC de Box se construye con el cuerpo de la petición + timestamp
  const hmac = createHmac('sha256', signatureKey);
  hmac.update(body);
  hmac.update(timeStamp);
  
  const generatedSignature = hmac.digest('base64');
  return generatedSignature === signaturePath;
}

export async function POST(req: Request) {
  try {
    // 1. Obtener el cuerpo como texto plano para la validación de firma
    const rawBody = await req.text();
    
    // 2. Validar firma (Blindaje)
    if (!validateBoxSignature(rawBody, req.headers)) {
      console.error('🛑 Box Webhook: Firma inválida detectada.');
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    const body = JSON.parse(rawBody);
    const boxFileId = body.source?.id;
    const boxUserId = body.created_by?.id;
    const trigger = body.trigger;

    // 3. Mapear usuario de Box con usuario de Storely
    const { data: connection } = await supabaseAdmin
      .from('api_connections')
      .select('user_id, id')
      .eq('service_type', 'box')
      .filter('metadata->>box_user_id', 'eq', boxUserId)
      .single();

    if (!connection) {
      return NextResponse.json({ message: 'Connection not found' }, { status: 404 });
    }

    // 4. Inyectar Job en BullMQ usando tus definiciones
    const boxQueue = getBoxPollingQueue();

    const jobData: PollingJobData = {
      userId: connection.user_id,
      connectionId: connection.id,
      jobType: 'incremental_poll',
      tableConfig: {
        tableName: 'Webhook_Update',
        strategy: 'timestamp',
        customQuery: boxFileId, // Enviamos el ID del archivo para descarga inmediata
      }
    };

    await boxQueue.add(`box-webhook-${trigger}`, jobData, {
      priority: 1, // Máxima prioridad para aprendizaje en tiempo real
      jobId: `webhook:${boxFileId}:${Date.now()}`,
      removeOnComplete: true,
    });

    console.log(`✅ [Box Webhook] Job encolado: ${trigger} para archivo ${boxFileId}`);

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (error) {
    console.error('❌ Error procesando Webhook de Box:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}