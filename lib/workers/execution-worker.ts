/**
 * Workflow Execution Worker (The Actuator 2.5 - Resilient Edition)
 * Se encarga de la ejecución secuencial, resiliente y CONSCIENTE DEL CONTEXTO.
 * Soporta: Re-entry logic (Checkpoints), Smart Data Resolution, Exponential Backoff
 * y COMUNICACIÓN EN TIEMPO REAL (NARRATIVA) con el Stream del Chat.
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
  logChannel?: string; // 🟢 Canal de Redis Pub/Sub para hablar con el stream del chat
}

const wait = (ms: number) => new Promise(res => setTimeout(res, ms));

/**
 * HELPER: Resolvedor de Variables Dinámicas (SMART TRAVERSAL)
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

                        if (sourceOutput[outputKey] !== undefined) {
                            extractedValue = sourceOutput[outputKey];
                        } 
                        else {
                            const listKeys = ['products', 'orders', 'items', 'data', 'results'];
                            const foundListKey = listKeys.find(k => Array.isArray(sourceOutput[k]) && sourceOutput[k].length > 0);

                            if (foundListKey) {
                                extractedValue = sourceOutput[foundListKey][0][outputKey];
                            } 
                            else if (Array.isArray(sourceOutput) && sourceOutput.length > 0) {
                                extractedValue = sourceOutput[0][outputKey];
                            }
                        }

                        if (extractedValue !== undefined) {
                            resolved[key] = extractedValue;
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
  const { workflowId, userId, logChannel } = job.data;
  const redis = getRedisConnection();

  // 🟢 Helper para enviar feedback al chat en tiempo real como string puro
  const notifyChat = async (message: string) => {
    if (logChannel) {
      await redis.publish(logChannel, message);
    }
  };

  try {
    workerLogger.info({ workflowId }, "🚀 [EXECUTION] Iniciando proceso asíncrono...");
    
    // 1. Obtener estado actual del workflow
    const { data: workflow, error: fetchError } = await supabaseAdmin
      .from('proposed_workflows')
      .select('*')
      .eq('id', workflowId)
      .single();

    if (fetchError || !workflow) {
      await notifyChat("❌ Error crítico: No he podido localizar la configuración del flujo en la base de datos.");
      return;
    }

    const steps = workflow.steps || workflow.metadata?.steps || [];
    const executionResults: any[] = workflow.metadata?.execution_results || []; 
    const startIndex = executionResults.length; 

    if (startIndex === 0) {
        await notifyChat("Sincronizando con el orquestador... Preparando motores de ejecución.");
    } else if (startIndex < steps.length) {
        await notifyChat(`🔄 Reanudando el flujo desde el paso ${startIndex + 1}.`);
    }

    let globalFailure = false;

    // 2. Bucle de Ejecución con NARRATIVA DINÁMICA
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      
      if (i < startIndex && executionResults[i]?.status === 'success') {
        continue; 
      }

      let attempt = 0;
      let stepSuccess = false;
      let lastResult: any = null;

      const activeParams = resolveDynamicParams(step.params || step.parameters || {}, executionResults);
      const stepTitle = step.display_title || step.technical_action;

      // 🟢 MEJORA: Narrativa de acción específica por tipo de tool
      if (step.technical_action === 'sendGmailEmail') {
          await notifyChat(`Redactando correo electrónico para **${activeParams.to || 'el destinatario'}** y estableciendo conexión con los servidores de Google...`);
      } else if (step.technical_action.includes('Shopify')) {
          await notifyChat(`Accediendo a la API de Shopify para procesar la acción: **${stepTitle}**...`);
      } else if (step.technical_action.includes('Notion')) {
          await notifyChat(`Organizando datos y actualizando tu espacio de trabajo en **Notion**...`);
      } else {
          await notifyChat(`Ejecutando acción técnica: **${stepTitle}**...`);
      }

      // RETRY LOOP
      while (attempt < MAX_RETRIES_PER_STEP && !stepSuccess) {
        attempt++;
        try {
          if (attempt > 1) {
            const delay = INITIAL_BACKOFF * Math.pow(2, attempt - 2);
            await notifyChat(`⚠️ Intento ${attempt} fallido. Reintentando de forma automática en ${delay/1000}s...`);
            await wait(delay);
          }

          const result = await executeToolDirectly(step.technical_action, activeParams, userId);
          const res = result as any;

          if (res && (res.success === true || res.status === 'success')) {
              lastResult = { status: 'success', data: res.data || res };
              stepSuccess = true;
          } else {
              throw new Error(res?.error || res?.message || "La herramienta devolvió un estado no exitoso.");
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

      // --- PERSISTENCIA (Checkpoints) ---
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

      if (stepSuccess) {
        await notifyChat(`✅ **${stepTitle}** completado correctamente.`);
      } else {
        globalFailure = true;
        await notifyChat(`❌ El proceso se ha detenido en el paso: **${stepTitle}**. Error: ${lastResult.message}`);
        break; 
      }
    }

    // 3. Finalización y Mensaje de Cierre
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

    if (!globalFailure) {
      await notifyChat("✨ **¡Misión cumplida!** He terminado de ejecutar todos los pasos del flujo. ¿Hay algo más en lo que pueda ayudarte ahora mismo?");
    } else {
      await notifyChat("He finalizado el intento de ejecución, pero algunos pasos requieren tu atención manual o una revisión de la configuración.");
    }

    workerLogger.info({ workflowId, finalStatus }, `✅ Proceso de ejecución terminado.`);

  } catch (error: any) {
    workerLogger.error({ workflowId, error: error.message }, "❌ CRITICAL WORKER FAILURE");
    await notifyChat(`🚨 Ha ocurrido un error inesperado en mi núcleo de ejecución: ${error.message}`);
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