/**
 * Workflow Execution Worker (The Actuator 2.5 - Resilient Edition)
 * Se encarga de la ejecución secuencial, resiliente y CONSCIENTE DEL CONTEXTO.
 * Soporta: Re-entry logic (Checkpoints), Smart Data Resolution y Exponential Backoff.
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import { executeToolDirectly } from '@/lib/ai/executor/toolExecutor';

const MAX_RETRIES_PER_STEP = 3;
const INITIAL_BACKOFF = 2000;

interface WorkflowExecutionData {
  workflowId: string;
  userId: string;
}

const wait = (ms: number) => new Promise(res => setTimeout(res, ms));

/**
 * HELPER: Resolvedor de Variables Dinámicas (SMART TRAVERSAL)
 * Sustituye placeholders como {{step_0.output.id}} manejando Arrays y Objetos anidados.
 */
function resolveDynamicParams(params: any, executionContext: any[]) {
    const resolved = { ...params };

    Object.keys(resolved).forEach(key => {
        const value = resolved[key];
        
        if (typeof value === 'string' && value.startsWith('{{') && value.includes('.output.')) {
            try {
                const cleaned = value.replace(/{{|}}/g, ''); 
                const parts = cleaned.split('.output.'); 
                
                if (parts.length === 2) {
                    const stepIndexStr = parts[0].replace('step_', '');
                    const outputKey = parts[1]; 
                    const stepIndex = parseInt(stepIndexStr);

                    const stepLog = executionContext[stepIndex];
                    const sourceOutput = stepLog?.detail;
                    
                    if (sourceOutput) {
                        let extractedValue = undefined;

                        // 1. Intento Directo
                        if (sourceOutput[outputKey] !== undefined) {
                            extractedValue = sourceOutput[outputKey];
                        } 
                        // 2. Intento Inteligente (Listas de Shopify, etc)
                        else {
                            const listKeys = ['products', 'orders', 'items', 'data', 'results'];
                            const foundListKey = listKeys.find(k => Array.isArray(sourceOutput[k]) && sourceOutput[k].length > 0);

                            if (foundListKey) {
                                extractedValue = sourceOutput[foundListKey][0][outputKey];
                                workerLogger.info(`🧠 [SMART RESOLVER] Extrayendo '${outputKey}' del primer elemento de '${foundListKey}'`);
                            } 
                            // 3. Intento: Array Raíz
                            else if (Array.isArray(sourceOutput) && sourceOutput.length > 0) {
                                extractedValue = sourceOutput[0][outputKey];
                                workerLogger.info(`🧠 [SMART RESOLVER] Extrayendo '${outputKey}' del primer elemento del Array raíz`);
                            }
                        }

                        if (extractedValue !== undefined) {
                            resolved[key] = extractedValue;
                        } else {
                            workerLogger.warn(`⚠️ Variable no resuelta: ${value} en paso ${stepIndex}.`);
                        }
                    }
                }
            } catch (e) {
                workerLogger.error({ error: e, value }, "Error resolviendo variable dinámica");
            }
        }
    });

    return resolved;
}

/**
 * PROCESADOR PRINCIPAL DEL WORKFLOW
 */
async function processWorkflowExecution(job: Job<WorkflowExecutionData>): Promise<void> {
  const { workflowId, userId } = job.data;

  try {
    workerLogger.info({ workflowId }, "🚀 [EXECUTION] Iniciando proceso asíncrono...");

    // 1. Obtener estado actual del workflow (Check de seguridad y re-entrada)
    const { data: workflow, error: fetchError } = await supabaseAdmin
      .from('proposed_workflows')
      .select('*')
      .eq('id', workflowId)
      .single();

    if (fetchError || !workflow) {
      workerLogger.error({ workflowId }, "❌ Workflow no encontrado.");
      return;
    }

    const steps = workflow.steps || [];
    
    // --- LÓGICA DE RE-ENTRADA (CHECKPOINTS) ---
    // Cargamos lo que ya se hizo para saltar pasos exitosos pero mantener su contexto
    const executionResults: any[] = workflow.metadata?.execution_results || []; 
    const startIndex = executionResults.length; 

    if (startIndex > 0 && startIndex < steps.length) {
      workerLogger.info({ workflowId, startIndex }, `🔄 Reanudando workflow desde el paso ${startIndex + 1}`);
    } else if (startIndex >= steps.length && workflow.status === 'completed') {
      workerLogger.info({ workflowId }, "✅ El workflow ya estaba completado. Saltando.");
      return;
    }

    let globalFailure = false;

    // 2. Bucle de Ejecución
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      
      // SALTO DE PASOS: Si ya existe un éxito para este índice, no lo repetimos
      if (i < startIndex && executionResults[i]?.status === 'success') {
        workerLogger.info({ workflowId, stepIndex: i }, `⏭️ Saltando paso ${i + 1} (Ya completado con éxito)`);
        continue; 
      }

      let attempt = 0;
      let stepSuccess = false;
      let lastResult: any = null;

      // RESOLUCIÓN DE DEPENDENCIAS
      const activeParams = resolveDynamicParams(step.params, executionResults);

      workerLogger.info({ 
          workflowId, 
          stepIndex: i, 
          action: step.technical_action 
      }, `🛠️ Ejecutando paso ${i + 1}/${steps.length}`);

      // RETRY LOOP (Con Exponential Backoff por paso)
      while (attempt < MAX_RETRIES_PER_STEP && !stepSuccess) {
        attempt++;
        try {
          if (attempt > 1) {
            const delay = INITIAL_BACKOFF * Math.pow(2, attempt - 2);
            await wait(delay);
            workerLogger.info({ workflowId, attempt }, "🔄 Reintentando paso...");
          }

          const result = await executeToolDirectly(step.technical_action, activeParams, userId);
          const res = result as any;

          if (res && (res.success === true || res.status === 'success')) {
              lastResult = { status: 'success', data: res.data || res };
              stepSuccess = true;
          } else {
              const errorMsg = res?.error || res?.message || "Error desconocido en tool";
              throw new Error(errorMsg);
          }
        } catch (err: any) {
          lastResult = { status: 'error', message: err.message };
          workerLogger.error({ workflowId, step: i, err: err.message }, "Fallo en intento");
        }
      }

      // REGISTRO DE RESULTADO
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

      // --- PERSISTENCIA PARCIAL (CHECKPOINT CRÍTICO) ---
      // Guardamos tras cada paso para proteger el progreso contra timeouts de Vercel
      await supabaseAdmin
        .from('proposed_workflows')
        .update({ 
          metadata: { 
            ...workflow.metadata, 
            current_step_index: i,
            execution_results: executionResults 
          } 
        })
        .eq('id', workflowId);

      if (!stepSuccess) {
        globalFailure = true;
        workerLogger.error({ workflowId, step: step.technical_action }, "❌ Cadena rota. Abortando flujo.");
        break; 
      }
    }

    // 3. Finalización del Workflow
    const finalStatus = globalFailure ? 'failed' : 'completed';
    
    await supabaseAdmin
      .from('proposed_workflows')
      .update({ 
        status: finalStatus,
        metadata: { 
          ...workflow.metadata, 
          execution_results: executionResults,
          executed_at: new Date().toISOString(),
          success: !globalFailure,
          completion_rate: `${executionResults.filter(r => r?.status === 'success').length}/${steps.length}`
        } 
      })
      .eq('id', workflowId);

    workerLogger.info({ workflowId, finalStatus }, `✅ Proceso de workflow terminado.`);

  } catch (error: any) {
    workerLogger.error({ workflowId, error: error.message }, "❌ CRITICAL WORKER FAILURE");
    // Al lanzar el error, BullMQ reintentará el Job. 
    // Gracias a startIndex, el nuevo intento retomará desde el último checkpoint.
    throw error;
  }
}

/**
 * WORKER SETUP
 */
export function startWorkflowExecutionWorker(): Worker {
  return new Worker(
    QUEUE_NAMES.WORKFLOW_EXECUTION,
    processWorkflowExecution,
    {
      connection: getRedisConnection(),
      concurrency: 10,
      limiter: {
        max: 50,
        duration: 1000 
      }
    }
  );
}

export default startWorkflowExecutionWorker;