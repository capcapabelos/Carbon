/**
 * Workflow Execution Worker (Refactored with Data Chaining Module)
 * Se encarga de la ejecución secuencial con NARRATIVA GENERATIVA POR IA.
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import { executeToolDirectly } from '@/lib/ai/executor/toolExecutor';
import { GoogleGenerativeAI } from "@google/generative-ai";
import { 
  resolveDynamicParams, 
  normalizeStep 
} from '@/lib/workflows/dataChaining';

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
  `;

  try {
    const genResult = await narrativeModel.generateContent(prompt);
    return genResult.response.text().trim();
  } catch (e) {
    return result ? `✅ He completado la acción ${action}.` : `⚙️ Ejecutando ${action}...`;
  }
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
      workerLogger.error({ fetchError, workflowId }, "❌ Workflow no encontrado");
      return;
    }

    // 🔥 NORMALIZACIÓN: Asegurar formato consistente
    let steps = workflow.steps || workflow.metadata?.steps || [];
    
    workerLogger.info({ 
      workflowId,
      rawStepsCount: steps.length 
    }, "📋 [EXECUTION] Steps recibidos");

    // Normalizar todos los steps antes de ejecutar
    steps = steps.map((step: any, idx: number) => {
      const normalized = normalizeStep(step);
      
      workerLogger.info({ 
        workflowId,
        stepIndex: idx,
        technical_action: normalized.technical_action,
        hasParams: !!normalized.params
      }, "🔄 [EXECUTION] Step normalizado");
      
      return normalized;
    });

    const executionResults: any[] = workflow.metadata?.execution_results || []; 
    const startIndex = executionResults.length; 

    if (startIndex === 0) {
      await notifyChat(`🎬 **Iniciando**: "${workflow.title}". Preparando el entorno de ejecución...`);
    } else {
      workerLogger.info({ 
        workflowId, 
        resumingFrom: startIndex 
      }, "♻️ [EXECUTION] Reanudando desde step previo");
    }

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      
      // Skip steps ya ejecutados exitosamente
      if (i < startIndex && executionResults[i]?.status === 'success') {
        workerLogger.info({ 
          workflowId, 
          stepIndex: i 
        }, "⏩ [EXECUTION] Step ya completado, saltando");
        continue;
      }

      // 🔥 RESOLUCIÓN DE DATA CHAINING usando el módulo
      const rawParams = step.params || step.parameters || {};
      const activeParams = resolveDynamicParams(rawParams, executionResults);
      
      // Log de tokens resueltos
      const hasTokens = Object.values(rawParams).some(v => 
        typeof v === 'string' && v.includes('.output.')
      );
      
      if (hasTokens) {
        workerLogger.info({ 
          workflowId,
          stepIndex: i,
          rawParams: Object.keys(rawParams),
          resolvedParams: Object.keys(activeParams),
          hasUnresolvedTokens: JSON.stringify(activeParams).includes('{{')
        }, "🔗 [EXECUTION] Data chaining resuelto");
      }
      
      // 🟢 MEJORA IA: Narrativa de inicio de paso
      const startFeedback = await generateStepNarrative(step.technical_action, activeParams);
      await notifyChat(startFeedback);

      let attempt = 0;
      let stepSuccess = false;
      let lastResult: any = null;

      // Sistema de reintentos
      while (attempt < MAX_RETRIES_PER_STEP && !stepSuccess) {
        attempt++;
        
        if (attempt > 1) {
          const backoffTime = INITIAL_BACKOFF * Math.pow(2, attempt - 2);
          workerLogger.info({ 
            workflowId, 
            stepIndex: i, 
            attempt,
            backoffTime 
          }, "🔄 [EXECUTION] Reintentando step...");
          await wait(backoffTime);
        }

        try {
          const result = await executeToolDirectly(
            step.technical_action, 
            activeParams, 
            userId
          );
          const res = result as any;

          if (res && (res.success === true || res.status === 'success')) {
            lastResult = { status: 'success', data: res.data || res };
            stepSuccess = true;
            
            workerLogger.info({ 
              workflowId,
              stepIndex: i,
              technical_action: step.technical_action,
              attempts: attempt
            }, "✅ [EXECUTION] Step completado exitosamente");
          } else {
            throw new Error(res?.error || "Fallo en la herramienta.");
          }
        } catch (err: any) {
          lastResult = { status: 'error', message: err.message };
          
          workerLogger.error({ 
            workflowId,
            stepIndex: i,
            technical_action: step.technical_action,
            attempt,
            error: err.message
          }, "❌ [EXECUTION] Error en ejecución de step");
        }
      }

      // Crear log del step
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

      // Actualizar progreso en DB
      const { error: updateError } = await supabaseAdmin
        .from('proposed_workflows')
        .update({ 
          metadata: { 
            ...workflow.metadata, 
            current_step_index: i, 
            execution_results: executionResults,
            last_execution_update: new Date().toISOString()
          } 
        })
        .eq('id', workflowId);

      if (updateError) {
        workerLogger.error({ 
          updateError, 
          workflowId 
        }, "⚠️ [EXECUTION] Error actualizando progreso");
      }

      if (stepSuccess) {
        // 🟢 MEJORA IA: Narrativa de éxito
        const successFeedback = await generateStepNarrative(
          step.technical_action, 
          activeParams, 
          lastResult.data
        );
        await notifyChat(successFeedback);
      } else {
        // ❌ Narrativa de error
        const errorFeedback = await generateStepNarrative(
          step.technical_action, 
          activeParams, 
          null, 
          true
        );
        await notifyChat(`❌ **Detenido**: ${errorFeedback}. Detalle: ${lastResult.message}`);
        
        workerLogger.error({ 
          workflowId,
          stoppedAt: i,
          totalSteps: steps.length
        }, "🛑 [EXECUTION] Workflow detenido por error");
        
        break; // Detener ejecución
      }
    }

    // Determinar estado final
    const finalStatus = executionResults.every(r => r?.status === 'success') 
      ? 'completed' 
      : 'failed';
    
    // Actualización final
    const { error: finalUpdateError } = await supabaseAdmin
      .from('proposed_workflows')
      .update({ 
        status: finalStatus,
        metadata: { 
          ...workflow.metadata, 
          execution_results: executionResults,
          executed_at: new Date().toISOString(),
          success: finalStatus === 'completed',
          execution_version: '5.0-with-data-chaining-module'
        } 
      })
      .eq('id', workflowId);

    if (finalUpdateError) {
      workerLogger.error({ 
        finalUpdateError, 
        workflowId 
      }, "⚠️ [EXECUTION] Error en actualización final");
    }

    if (finalStatus === 'completed') {
      await notifyChat("✨ **Misión cumplida**. He finalizado todas las tareas del flujo con éxito.");
      
      workerLogger.info({ 
        workflowId,
        totalSteps: steps.length,
        executionTime: workflow.metadata?.executed_at
      }, "🎉 [EXECUTION] Workflow completado exitosamente");
    } else {
      await notifyChat("⚠️ **Workflow incompleto**. Algunos pasos no pudieron completarse.");
      
      workerLogger.warn({ 
        workflowId,
        completedSteps: executionResults.filter(r => r?.status === 'success').length,
        totalSteps: steps.length
      }, "⚠️ [EXECUTION] Workflow terminado con errores");
    }

  } catch (error: any) {
    workerLogger.error({ 
      error: error.message,
      stack: error.stack,
      workflowId: job.data.workflowId
    }, "💥 [EXECUTION] CRITICAL WORKER FAILURE");
    
    await notifyChat(`🚨 Error crítico en el núcleo de ejecución: ${error.message}`);
  } finally {
    if (logChannel) {
      await redis.publish(logChannel, STREAM_TERMINATOR);
    }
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