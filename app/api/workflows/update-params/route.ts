import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';

/**
 * LÓGICA DE VALIDACIÓN DETERMINISTA (Mejorada)
 */
function checkCompletion(steps: any[]) {
    if (!steps || steps.length === 0) return false;

    for (const step of steps) {
        // 1. Las tareas manuales siempre se consideran "listas" o configuradas,
        // ya que dependen del humano en tiempo de ejecución, no de parámetros previos.
        if (step.technical_action === 'manual_task_fallback') {
            continue; 
        }

        const toolDef = allAvailableTools.find(t => t.function.name === step.technical_action);
        
        // 2. Seguridad: Si hay una tool que NO es manual y NO está en el catálogo,
        // algo va mal (alucinación o error de código). Bloqueamos el workflow.
        if (!toolDef) {
            console.warn(`Tool desconocida detectada: ${step.technical_action}`);
            return false; 
        }

        const requiredFields = toolDef.function.parameters.required || [];
        
        for (const field of requiredFields) {
            const value = step.params?.[field];
            
            // 3. Validación estricta: No vacío, no null, no placeholders sin resolver
            const isInvalid = !value || 
                              (typeof value === 'string' && (
                                  value.includes("{{REQUIRES_INPUT}}") || 
                                  value.includes("{{MISSING}}")
                              ));

            if (isInvalid) {
                return false;
            }
        }
    }
    return true;
}

export async function POST(req: Request) {
    try {
        const { workflowId, steps, userId } = await req.json();

        if (!workflowId || !steps || !userId) {
            return NextResponse.json({ error: "Datos insuficientes" }, { status: 400 });
        }

        // workerLogger.info({ workflowId, userId }, "🔄 Sincronizando workflow...");

        // 1. Validar completitud
        const isFullyConfigured = checkCompletion(steps);
        
        // Si está todo listo, pasa a 'pending' (listo para cola). Si no, 'needs_configuration'.
        const newGlobalStatus = isFullyConfigured ? 'pending' : 'needs_configuration';

        // 2. Persistencia
        const { error: updateError } = await supabaseAdmin
            .from('proposed_workflows')
            .update({ 
                steps: steps, 
                status: newGlobalStatus,
                metadata: {
                    last_configured_at: new Date().toISOString(),
                    is_ready_for_execution: isFullyConfigured,
                    step_count: steps.length
                }
            })
            .eq('id', workflowId)
            .eq('user_id', userId);

        if (updateError) throw updateError;

        return NextResponse.json({ 
            success: true, 
            status: newGlobalStatus,
            isReady: isFullyConfigured 
        });

    } catch (error: any) {
        workerLogger.error({ error: error.message }, "❌ Error en update-params");
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}