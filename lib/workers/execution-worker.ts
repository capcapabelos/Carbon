/**
 * Workflow Execution Worker (The Actuator 2.4 - Context Aware Edition)
 * Se encarga de la ejecución secuencial, resiliente y CONSCIENTE DEL CONTEXTO.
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
 * HELPER: Resolvedor de Variables Dinámicas
 * Sustituye placeholders como {{step_0.output.id}} por el valor real.
 */
function resolveDynamicParams(params: any, executionContext: any[]) {
    const resolved = { ...params };

    Object.keys(resolved).forEach(key => {
        const value = resolved[key];
        // Si el valor es un string y parece una variable de contexto {{...}}
        if (typeof value === 'string' && value.startsWith('{{') && value.includes('.output.')) {
            try {
                const cleaned = value.replace(/{{|}}/g, ''); // step_0.output.file_url
                const parts = cleaned.split('.output.'); // ['step_0', 'file_url']
                
                if (parts.length === 2) {
                    const stepIndexStr = parts[0].replace('step_', ''); // '0'
                    const outputKey = parts[1]; // 'file_url'
                    const stepIndex = parseInt(stepIndexStr);

                    // Buscamos en el historial de ejecución
                    const sourceOutput = executionContext[stepIndex]?.detail;
                    
                    if (sourceOutput && sourceOutput[outputKey]) {
                        resolved[key] = sourceOutput[outputKey];
                    } else {
                        workerLogger.warn(`⚠️ Variable no resuelta: ${value}. Usando valor original.`);
                    }
                }
            } catch (e) {
                workerLogger.error({ error: e, value }, "Error resolviendo variable dinámica");
            }
        }
    });

    return resolved;
}

async function processWorkflowExecution(job: Job<WorkflowExecutionData>): Promise<void> {
  const { workflowId, userId } = job.data;

  try {
    workerLogger.info({ workflowId }, "🚀 [EXECUTION] Iniciando proceso asíncrono...");

    // 1. Obtener el workflow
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
    const executionResults: any[] = []; // Memoria de ejecución
    let globalFailure = false;

    // 2. Bucle de Ejecución
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      let attempt = 0;
      let stepSuccess = false;
      let lastResult: any = null;

      // --- A. RESOLUCIÓN DE DEPENDENCIAS ---
      const activeParams = resolveDynamicParams(step.params, executionResults);

      workerLogger.info({ 
          workflowId, 
          stepIndex: i, 
          action: step.technical_action 
      }, `🛠️ Ejecutando paso ${i + 1}/${steps.length}`);

      // --- B. RETRY LOOP (Con Exponential Backoff) ---
      
      while (attempt < MAX_RETRIES_PER_STEP && !stepSuccess) {
        attempt++;
        try {
          if (attempt > 1) {
            const delay = INITIAL_BACKOFF * Math.pow(2, attempt - 2);
            await wait(delay);
            workerLogger.info({ workflowId, attempt }, "🔄 Reintentando paso...");
          }

          // Ejecutamos la herramienta
          const result = await executeToolDirectly(
            step.technical_action,
            activeParams,
            userId
          );

          // Estandarización de respuesta (MEJORA DE TIPADO PARA BUILD)
          const res = result as any;
          if (res && (res.success === true || res.status === 'success')) {
              lastResult = { status: 'success', data: res.data || res };
              stepSuccess = true;
          } else {
              // MEJORA: Captura robusta del mensaje de error para lanzar la excepción
              const errorMsg = res?.error || res?.message || "Error desconocido en tool";
              throw new Error(errorMsg);
          }

        } catch (err: any) {
          lastResult = { status: 'error', message: err.message };
          workerLogger.error({ workflowId, step: i, err: err.message }, "Fallo en intento");
        }
      }

      // --- C. REGISTRO DE RESULTADO (MEMORIA) ---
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
      
      executionResults.push(stepLog);

      // --- D. PERSISTENCIA PARCIAL (Feedback en tiempo real para el usuario) ---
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
          completion_rate: `${executionResults.filter(r => r.status === 'success').length}/${steps.length}`
        } 
      })
      .eq('id', workflowId);

    workerLogger.info({ workflowId, finalStatus }, `✅ Proceso de workflow terminado.`);

  } catch (error: any) {
    workerLogger.error({ workflowId, error: error.message }, "❌ CRITICAL WORKER FAILURE");
    await supabaseAdmin
      .from('proposed_workflows')
      .update({ status: 'failed', metadata: { error_critical: error.message } })
      .eq('id', workflowId);
    throw error;
  }
}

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