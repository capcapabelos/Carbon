import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import { executeToolDirectly } from '@/lib/ai/executor/toolExecutor';

// Configuración de Resiliencia
const MAX_RETRIES = 3;
const INITIAL_WAIT = 1000; // 1 segundo

/**
 * Función utilitaria para esperar (sleep)
 */
const wait = (ms: number) => new Promise(res => setTimeout(res, ms));

export async function POST(req: Request) {
    try {
        const { workflowId } = await req.json();

        if (!workflowId) {
            return NextResponse.json({ error: "ID de workflow requerido" }, { status: 400 });
        }

        workerLogger.info({ workflowId }, "🚀 Iniciando ejecución resiliente de workflow...");

        // 1. Obtener el workflow
        const { data: workflow, error: fetchError } = await supabaseAdmin
            .from('proposed_workflows')
            .select('*')
            .eq('id', workflowId)
            .single();

        if (fetchError || !workflow) {
            return NextResponse.json({ error: "Workflow no encontrado" }, { status: 404 });
        }

        // 2. Bloqueo de seguridad
        await supabaseAdmin
            .from('proposed_workflows')
            .update({ status: 'processing' })
            .eq('id', workflowId);

        const results = [];
        const steps = workflow.steps || [];
        let globalFailure = false;

        // 3. Ejecución Secuencial con Reintentos
        for (const step of steps) {
            let attempt = 0;
            let stepSuccess = false;
            let lastResult = null;

            workerLogger.info({ tool: step.technical_action }, `🛠️ Preparando paso técnico...`);

            while (attempt < MAX_RETRIES && !stepSuccess) {
                attempt++;
                try {
                    // Si no es el primer intento, esperamos un tiempo exponencial
                    if (attempt > 1) {
                        const waitTime = INITIAL_WAIT * Math.pow(2, attempt - 2);
                        workerLogger.warn({ tool: step.technical_action, attempt }, `⏳ Reintentando en ${waitTime}ms...`);
                        await wait(waitTime);
                    }

                    // EJECUCIÓN REAL
                    const result = await executeToolDirectly(
                        step.technical_action,
                        step.params,
                        workflow.user_id
                    );

                    lastResult = result;

                    if (result.status === 'success') {
                        stepSuccess = true;
                        workerLogger.info({ tool: step.technical_action }, `✅ Paso completado con éxito.`);
                    } else {
                        workerLogger.warn({ tool: step.technical_action, attempt }, `⚠️ Intento fallido: ${result.message}`);
                    }

                } catch (err: any) {
                    workerLogger.error({ tool: step.technical_action, attempt, error: err.message }, `🔥 Error de red/sistema en intento`);
                    lastResult = { status: 'error', message: err.message };
                }
            }

            // Registrar resultado del paso tras agotar intentos
            results.push({
                action: step.technical_action,
                status: stepSuccess ? 'success' : 'error',
                detail: lastResult?.data || lastResult?.message,
                attempts: attempt,
                timestamp: new Date().toISOString()
            });

            if (!stepSuccess) {
                globalFailure = true;
                workerLogger.error({ tool: step.technical_action }, `❌ Paso fallido definitivamente tras ${MAX_RETRIES} intentos.`);
                break; // Cortamos la cadena si un eslabón se rompe tras los reintentos
            }
        }

        // 4. Actualización final
        const finalStatus = globalFailure ? 'failed' : 'completed';
        const { error: updateError } = await supabaseAdmin
            .from('proposed_workflows')
            .update({ 
                status: finalStatus,
                metadata: { 
                    ...workflow.metadata,
                    execution_results: results,
                    executed_at: new Date().toISOString(),
                    success: !globalFailure,
                    total_attempts: results.reduce((acc, curr) => acc + curr.attempts, 0)
                }
            })
            .eq('id', workflowId);

        if (updateError) throw updateError;

        return NextResponse.json({ 
            success: !globalFailure, 
            status: finalStatus,
            steps_processed: results.length 
        });

    } catch (error: any) {
        workerLogger.error({ error: error.message }, "❌ Error crítico en ruta de ejecución");
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}