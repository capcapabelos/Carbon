import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { getWorkflowExecutionQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';

export async function POST(req: Request) {
    try {
        const { workflowId, userId } = await req.json();

        if (!workflowId || !userId) {
            return NextResponse.json({ error: "Datos requeridos faltantes" }, { status: 400 });
        }

        // 1. Validar existencia y estado previo
        const { data: workflow } = await supabaseAdmin
            .from('proposed_workflows')
            .select('status')
            .eq('id', workflowId)
            .single();

        if (workflow?.status === 'processing') {
            return NextResponse.json({ error: "El workflow ya está en ejecución" }, { status: 409 });
        }

        // 2. Marcado preventivo en DB
        await supabaseAdmin
            .from('proposed_workflows')
            .update({ status: 'processing' })
            .eq('id', workflowId);

        // 3. Delegar al Worker vía BullMQ
        const executionQueue = getWorkflowExecutionQueue();
        await executionQueue.add(
            `execute-${workflowId}`,
            { workflowId, userId },
            { 
                removeOnComplete: true,
                attempts: 1 // Los reintentos se manejan a nivel de paso, no de workflow completo
            }
        );

        workerLogger.info({ workflowId }, "📥 Workflow enviado a la cola de ejecución asíncrona.");

        return NextResponse.json({ 
            success: true, 
            message: "Ejecución iniciada correctamente" 
        });

    } catch (error: any) {
        workerLogger.error({ error: error.message }, "❌ Error al encolar ejecución");
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}