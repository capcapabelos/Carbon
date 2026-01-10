/**
 * Workflow Execution Worker (Intelligent Narrative Edition)
 * Se encarga de la ejecución secuencial con NARRATIVA GENERATIVA POR IA.
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import { executeToolDirectly } from '@/lib/ai/executor/toolExecutor';
import { GoogleGenerativeAI } from "@google/generative-ai";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const narrativeModel = genAI.getGenerativeModel({ model: "gemini-2.0-flash" });

const STREAM_TERMINATOR = "|||WORKFLOW_FINISHED|||";
const MAX_RETRIES_PER_STEP = 3;
const INITIAL_BACKOFF = 2000;

interface WorkflowExecutionData {
    workflowId: string;
    userId: string;
    logChannel?: string;
}

const wait = (ms: number) => new Promise(res => setTimeout(res, ms));

/**
 * 🧠 MOTOR DE NARRATIVA BAJO DEMANDA
 * Genera feedback en lenguaje natural para cientos de herramientas sin hard-code.
 */
async function generateStepNarrative(
    action: string, 
    params: any, 
    result?: any, 
    isError: boolean = false
): Promise<string> {
    const prompt = `
    Eres Ciro, asistente de IA de élite. Narra en una frase corta y profesional lo que haces.
    CONTEXTO TÉCNICO:
    - Acción: ${action}
    - Parámetros: ${JSON.stringify(params)}
    ${result ? `- Resultado: ${JSON.stringify(result)}` : ''}
    ${isError ? '- Estado: Error en la ejecución.' : ''}

    REGLAS:
    - Usa primera persona ("Estoy...", "He logrado...").
    - Máximo 18 palabras.
    - Usa un emoji pertinente.
    - Menciona un dato real de los parámetros o resultados (nombres, IDs, montos) para dar credibilidad.
    - Idioma: Español.
    `;

    try {
        const genResult = await narrativeModel.generateContent(prompt);
        return genResult.response.text().trim();
    } catch (e) {
        return result ? `✅ He completado la acción ${action}.` : `⚙️ Ejecutando ${action}...`;
    }
}

function resolveDynamicParams(params: any, executionContext: any[]) {
    const resolved = { ...params };
    Object.keys(resolved).forEach(key => {
        const value = resolved[key];
        if (typeof value === 'string' && value.startsWith('{{') && value.includes('.output.')) {
            try {
                const cleaned = value.replace(/{{|}}/g, ''); 
                const parts = cleaned.split('.output.'); 
                if (parts.length === 2) {
                    const stepIndex = parseInt(parts[0].replace('step_', ''));
                    const outputKey = parts[1]; 
                    const sourceOutput = executionContext[stepIndex]?.detail;
                    if (sourceOutput) {
                        let extracted = sourceOutput[outputKey];
                        if (extracted === undefined) {
                            console.log(`⚠️ Advertencia: No se pudo encontrar ${outputKey} en el paso previo.`);
    console.log(`Estructura disponible:`, JSON.stringify(sourceOutput).substring(0, 200));
                            const listKeys = ['products', 'orders', 'items', 'data', 'results'];
                            const foundKey = listKeys.find(k => Array.isArray(sourceOutput[k]) && sourceOutput[k][0]);
                            extracted = foundKey ? sourceOutput[foundKey][0][outputKey] : sourceOutput[0]?.[outputKey];
                        }
                        if (extracted !== undefined) resolved[key] = extracted;
                    }
                }
            } catch (e) { workerLogger.error({ error: e }, "Error resolviendo variable"); }
        }
    });
    return resolved;
}

async function processWorkflowExecution(job: Job<WorkflowExecutionData>): Promise<void> {
    const { workflowId, userId, logChannel } = job.data;
    const redis = getRedisConnection();

    const notifyChat = async (message: string) => {
        if (logChannel) {
            await redis.publish(logChannel, message);
            await wait(600); 
        }
    };

    try {
        workerLogger.info({ workflowId }, "🚀 [EXECUTION] Iniciando proceso...");
        
        const { data: workflow, error: fetchError } = await supabaseAdmin
            .from('proposed_workflows')
            .select('*')
            .eq('id', workflowId)
            .single();

        if (fetchError || !workflow) {
            await notifyChat("❌ **Error**: No he podido localizar la configuración del flujo.");
            return;
        }

        const steps = workflow.steps || workflow.metadata?.steps || [];
        const executionResults: any[] = workflow.metadata?.execution_results || []; 
        const startIndex = executionResults.length; 

        if (startIndex === 0) {
            await notifyChat(`🎬 **Iniciando**: "${workflow.title}". Preparando el entorno de ejecución...`);
        }

        for (let i = 0; i < steps.length; i++) {
            const step = steps[i];
            if (i < startIndex && executionResults[i]?.status === 'success') continue; 

            const activeParams = resolveDynamicParams(step.params || step.parameters || {}, executionResults);
            
            // 🟢 MEJORA IA: Narrativa de inicio de paso (Generada al vuelo)
            const startFeedback = await generateStepNarrative(step.technical_action, activeParams);
            await notifyChat(startFeedback);

            let attempt = 0;
            let stepSuccess = false;
            let lastResult: any = null;

            while (attempt < MAX_RETRIES_PER_STEP && !stepSuccess) {
                attempt++;
                try {
                    if (attempt > 1) await wait(INITIAL_BACKOFF * Math.pow(2, attempt - 2));

                    const result = await executeToolDirectly(step.technical_action, activeParams, userId);
                    const res = result as any;

                    if (res && (res.success === true || res.status === 'success')) {
                        lastResult = { status: 'success', data: res.data || res };
                        stepSuccess = true;
                    } else {
                        throw new Error(res?.error || "Fallo en la herramienta.");
                    }
                } catch (err: any) {
                    lastResult = { status: 'error', message: err.message };
                }
            }

            const stepLog = {
                step_index: i,
                step_id: `step_${i}`,
                action: step.technical_action,
                status: stepSuccess ? 'success' : 'error',
                detail: stepSuccess ? lastResult.data : { error: lastResult.message },
                used_params: activeParams,
                attempts: attempt,
                timestamp: new Date().toISOString()
            };
            executionResults[i] = stepLog;

            await supabaseAdmin.from('proposed_workflows').update({ 
                metadata: { ...workflow.metadata, current_step_index: i, execution_results: executionResults } 
            }).eq('id', workflowId);

            if (stepSuccess) {
                // 🟢 MEJORA IA: Narrativa de éxito (Inyectando el resultado real)
                const successFeedback = await generateStepNarrative(step.technical_action, activeParams, lastResult.data);
                await notifyChat(successFeedback);
            } else {
                const errorFeedback = await generateStepNarrative(step.technical_action, activeParams, null, true);
                await notifyChat(`❌ **Detenido**: ${errorFeedback}. Detalle: ${lastResult.message}`);
                break; 
            }
        }

        const finalStatus = executionResults.every(r => r?.status === 'success') ? 'completed' : 'failed';
        await supabaseAdmin.from('proposed_workflows').update({ 
            status: finalStatus,
            metadata: { 
                ...workflow.metadata, 
                execution_results: executionResults,
                executed_at: new Date().toISOString(),
                success: finalStatus === 'completed'
            } 
        }).eq('id', workflowId);

        if (finalStatus === 'completed') {
            await notifyChat("✨ **Misión cumplida**. He finalizado todas las tareas del flujo con éxito.");
        }

    } catch (error: any) {
        workerLogger.error({ error: error.message }, "CRITICAL WORKER FAILURE");
        await notifyChat(`🚨 Error crítico en el núcleo de ejecución: ${error.message}`);
    } finally {
        if (logChannel) await redis.publish(logChannel, STREAM_TERMINATOR);
    }
}

export function startWorkflowExecutionWorker(): Worker {
    return new Worker(QUEUE_NAMES.WORKFLOW_EXECUTION, processWorkflowExecution, {
        connection: getRedisConnection(),
        concurrency: 10,
        limiter: { max: 50, duration: 1000 }
    });
}

export default startWorkflowExecutionWorker;