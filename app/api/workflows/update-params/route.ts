import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';

/**
 * LÓGICA DE VALIDACIÓN DETERMINISTA POST-CONFIGURACIÓN
 * Verifica paso a paso si los parámetros requeridos por la herramienta 
 * están presentes y no son placeholders.
 */
function checkCompletion(steps: any[]) {
    for (const step of steps) {
        const toolDef = allAvailableTools.find(t => t.function.name === step.technical_action);
        if (!toolDef) continue;

        const requiredFields = toolDef.function.parameters.required || [];
        for (const field of requiredFields) {
            const value = step.params?.[field];
            // No es válido si está vacío, es nulo o contiene el placeholder de la IA {{...}}
            if (!value || (typeof value === 'string' && value.includes("{{"))) {
                return false;
            }
        }
    }
    return true;
}

export async function POST(req: Request) {
    try {
        // Ahora recibimos stepsData (el mapa de pasos del modal)
        const { workflowId, stepsData, userId } = await req.json();

        if (!workflowId || !stepsData || !userId) {
            return NextResponse.json({ error: "Faltan datos críticos: workflowId, stepsData o userId" }, { status: 400 });
        }

        // 1. Obtener el workflow actual desde Supabase
        const { data: workflow, error: fetchError } = await supabaseAdmin
            .from('proposed_workflows')
            .select('*')
            .eq('id', workflowId)
            .single();

        if (fetchError || !workflow) throw new Error("Workflow no encontrado en la base de datos");

        // 2. Procesar la actualización masiva de pasos
        const updatedSteps = workflow.steps.map((step: any, index: number) => {
            const stepKey = `step_${index}`;
            const incomingParams = stepsData[stepKey];

            // Si este paso no viene en el stepsData, lo dejamos como estaba
            if (!incomingParams) return step;

            // Fusionamos los parámetros existentes con los nuevos (soporta Base64, IDs, etc.)
            const mergedParams = {
                ...step.params,
                ...incomingParams
            };

            // Marcamos este paso individual como listo inicialmente
            // La función checkCompletion hará la validación final y real
            return {
                ...step,
                params: mergedParams,
                status: 'ready',
                missing_params: [] // Limpiamos la lista de faltantes para este paso
            };
        });

        // 3. Validación Global
        // Comprobamos si, tras el merge, el workflow completo es ejecutable
        const isFullyConfigured = checkCompletion(updatedSteps);
        const newGlobalStatus = isFullyConfigured ? 'pending' : 'needs_configuration';

        // 4. Persistir los cambios
        const { error: updateError } = await supabaseAdmin
            .from('proposed_workflows')
            .update({ 
                steps: updatedSteps, 
                status: newGlobalStatus,
                metadata: {
                    ...workflow.metadata,
                    last_configured_at: new Date().toISOString(),
                    is_ready_for_execution: isFullyConfigured
                }
            })
            .eq('id', workflowId)
            .eq('user_id', userId); // Refuerzo de seguridad por userId

        if (updateError) throw updateError;

        workerLogger.info({ workflowId, userId, isFullyConfigured }, "✅ Workflow actualizado masivamente.");

        return NextResponse.json({ 
            success: true, 
            status: newGlobalStatus,
            isReady: isFullyConfigured 
        });

    } catch (error: any) {
        workerLogger.error({ error: error.message }, "❌ Error en update-params-bulk");
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}