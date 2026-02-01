// app/api/chat/lib/streaming.ts
// ============================================================
// 📡 MÓDULO DE STREAMING - Gemini + Redis pub/sub para workflows.
// ============================================================

import { getWorkflowExecutionQueue } from '@/lib/queues/definitions';
import { getRedisConnection } from '@/lib/queues/redis';
import type { WorkflowTrigger } from './types';
import { STREAM_TERMINATOR } from './types';

// ------------------------------------------------------------
// Tipos
// ------------------------------------------------------------
interface StreamOrchestrationParams {
  geminiStream: AsyncIterable<any>;
  userId: string;
  directWorkflowId?: string;
  onFunctionCall?: (call: { name: string; args: any }) => Promise<void>;
  onError?: (error: Error) => void;
}

interface RedisSubscriber {
  client: any;
  messageQueue: string[];
  resolveNextMessage: ((value: boolean) => void) | null;
  isActive: boolean;
}

// ------------------------------------------------------------
// Utilidades de Canal
// ------------------------------------------------------------

/**
 * 🔄 Crear canal de logs único para workflows
 */
export function createLogChannel(userId: string): string {
  return `exec_logs:${userId}:${Date.now()}`;
}

// ------------------------------------------------------------
// Ejecución de Workflows
// ------------------------------------------------------------

/**
 * ⚡ Disparar ejecución de workflow en BullMQ
 */
export async function triggerWorkflow(trigger: WorkflowTrigger): Promise<void> {
  const { workflowId, userId, logChannel } = trigger;
  
  console.log(`[STREAMING] ⚡ Triggering workflow: ${workflowId}`);
  
  try {
    const executionQueue = getWorkflowExecutionQueue();
    await executionQueue.add(
      `execute-${workflowId}`,
      { workflowId, userId, logChannel },
      { 
        removeOnComplete: true,
        removeOnFail: 100, // Mantener últimos 100 fallidos para debug
        attempts: 1, // Sin reintentos automáticos (el worker tiene su propia lógica)
      }
    );
    console.log(`[STREAMING] ✅ Workflow encolado: ${workflowId}`);
  } catch (error) {
    console.error(`[STREAMING] ❌ Error encolando workflow:`, error);
    throw error;
  }
}

// ------------------------------------------------------------
// Gestión de Redis Subscriber
// ------------------------------------------------------------

/**
 * Crear y configurar Redis subscriber para logs de workflow
 */
async function createRedisSubscriber(channel: string): Promise<RedisSubscriber> {
  const redis = getRedisConnection();
  const subClient = redis.duplicate();
  
  const subscriber: RedisSubscriber = {
    client: subClient,
    messageQueue: [],
    resolveNextMessage: null,
    isActive: true,
  };
  
  // Conectar si es necesario
  if (subClient.status === 'wait') {
    try {
      await subClient.connect();
    } catch (e) {
      // Ya conectado o en proceso
    }
  }
  
  // Suscribirse al canal
  await subClient.subscribe(channel);
  
  // Manejar mensajes entrantes
  subClient.on('message', (_ch: string, message: string) => {
    if (_ch === channel && subscriber.isActive) {
      subscriber.messageQueue.push(message);
      
      // Despertar al consumidor si está esperando
      if (subscriber.resolveNextMessage) {
        subscriber.resolveNextMessage(true);
        subscriber.resolveNextMessage = null;
      }
    }
  });
  
  return subscriber;
}

/**
 * Limpiar Redis subscriber
 */
async function cleanupRedisSubscriber(subscriber: RedisSubscriber, channel: string): Promise<void> {
  subscriber.isActive = false;
  
  try {
    if (channel) {
      await subscriber.client.unsubscribe(channel);
    }
    await subscriber.client.quit();
  } catch (error) {
    console.error('[STREAMING] Error limpiando Redis subscriber:', error);
  }
}

// ------------------------------------------------------------
// Stream Unificado Principal
// ------------------------------------------------------------

/**
 * 📡 Orquestar stream con soporte para workflows
 * Combina el stream de Gemini con los logs de Redis en tiempo real
 * 
 * Marcadores enviados:
 * - ___WORKFLOW_START___ : Indica que un workflow ha comenzado
 * - ___WORKFLOW_END___   : Indica que el workflow ha terminado
 */
export function createUnifiedStream(params: StreamOrchestrationParams): ReadableStream {
  const { geminiStream, userId, directWorkflowId, onFunctionCall, onError } = params;
  
  return new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      
      let isWorkflowTriggered = false;
      let logChannel: string | null = null;
      let subscriber: RedisSubscriber | null = null;
      let preWorkflowTextBuffer = ''; // Buffer para texto antes del workflow
      
      // Helper para enviar texto al stream
      const sendText = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch (e) {
          // Stream ya cerrado
        }
      };
      
      // Detectar si el texto es "charla" pre-función que debemos ignorar
      const isPreFunctionChatter = (text: string): boolean => {
        const lower = text.toLowerCase();
        const chatterPatterns = [
          'voy a ejecutar',
          'voy a activar',
          'let me',
          "i'll",
          'i will',
          'sure,',
          'claro,',
          'de acuerdo',
          'por supuesto',
          'ejecutando el workflow',
          'activando',
          'un momento',
          'enseguida',
        ];
        return chatterPatterns.some(pattern => lower.includes(pattern));
      };

      try {
        // ========================================
        // FASE 1: Procesar stream de Gemini
        // ========================================
        for await (const chunk of geminiStream) {
          // Detectar function calls (workflow triggers)
          const calls = chunk.functionCalls?.() || [];
          
          for (const call of calls) {
            if (call.name === 'trigger_workflow_execution') {
              const args = call.args as any;
              const finalWorkflowId = args?.workflowId || directWorkflowId;
              
              if (finalWorkflowId) {
                isWorkflowTriggered = true;
                
                // IMPORTANTE: Descartar cualquier texto pre-función
                preWorkflowTextBuffer = '';
                
                // Enviar marcador de inicio PRIMERO
                // El frontend detecta esto para mostrar WorkflowConsole inmediatamente
                sendText('___WORKFLOW_START___\n');
                
                // Crear canal y configurar Redis
                logChannel = createLogChannel(userId);
                subscriber = await createRedisSubscriber(logChannel);
                
                // Disparar workflow
                await triggerWorkflow({
                  workflowId: finalWorkflowId,
                  userId,
                  logChannel,
                });
                
                // Primer log visible (con emoji para que el frontend lo detecte)
                sendText('🎬 **Iniciando ejecución del workflow...**\n');
                
                // Callback opcional
                if (onFunctionCall) {
                  await onFunctionCall(call);
                }
              }
            }
          }
          
          // Manejar texto del chunk
          const text = chunk.text?.();
          if (text) {
            if (isWorkflowTriggered) {
              // Ya estamos en modo workflow - enviar todo (logs, respuesta final, etc.)
              sendText(text);
            } else {
              // Aún no hay workflow detectado
              // Guardar en buffer solo si NO es charla pre-función
              if (!isPreFunctionChatter(text)) {
                preWorkflowTextBuffer += text;
              }
            }
          }
        }
        
        // Si NO hubo workflow, enviar el texto acumulado (respuesta normal)
        if (!isWorkflowTriggered && preWorkflowTextBuffer.trim()) {
          sendText(preWorkflowTextBuffer);
        }

        // ========================================
        // FASE 2: Esperar logs de Redis (si hay workflow)
        // ========================================
        if (isWorkflowTriggered && subscriber && logChannel) {
          console.log(`[STREAMING] 📡 Esperando logs de Redis: ${logChannel}`);
          
          const TIMEOUT_MS = 120000; // 2 minutos máximo
          const POLL_INTERVAL_MS = 100;
          const startTime = Date.now();
          let finished = false;
          
          while (!finished && (Date.now() - startTime) < TIMEOUT_MS) {
            // Procesar mensajes en cola
            while (subscriber.messageQueue.length > 0) {
              const msg = subscriber.messageQueue.shift();
              
              if (msg === STREAM_TERMINATOR) {
                console.log('[STREAMING] ✅ Workflow finalizado (TERMINATOR recibido)');
                sendText('\n___WORKFLOW_END___\n');
                finished = true;
                break;
              }
              
              if (msg) {
                // Enviar log (sin \n extra para evitar espacios)
                sendText(`${msg}\n`);
              }
            }
            
            if (finished) break;
            
            // Esperar más mensajes
            await new Promise<void>((resolve) => {
              const timeout = setTimeout(() => resolve(), POLL_INTERVAL_MS);
              subscriber!.resolveNextMessage = () => {
                clearTimeout(timeout);
                resolve();
              };
            });
          }
          
          if (!finished) {
            console.warn('[STREAMING] ⚠️ Timeout esperando finalización del workflow');
            sendText('\n⚠️ El workflow está tardando más de lo esperado...\n___WORKFLOW_END___\n');
          }
        }

      } catch (error) {
        console.error('[STREAMING] ❌ Error:', error);
        sendText('\n❌ Error durante el procesamiento\n');
        
        if (onError && error instanceof Error) {
          onError(error);
        }
      } finally {
        // Cleanup Redis
        if (subscriber && logChannel) {
          await cleanupRedisSubscriber(subscriber, logChannel);
        }
        
        // Cerrar stream
        try {
          controller.close();
        } catch (e) {
          // Ya cerrado
        }
      }
    },
  });
}

// ------------------------------------------------------------
// Headers estándar para streaming
// ------------------------------------------------------------

export const STREAM_HEADERS: Record<string, string> = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Transfer-Encoding': 'chunked',
  'Cache-Control': 'no-cache, no-transform',
  'X-Content-Type-Options': 'nosniff',
  'Connection': 'keep-alive',
};

// ------------------------------------------------------------
// Stream Simple (sin workflows)
// ------------------------------------------------------------

/**
 * 🎯 Crear stream simple solo de Gemini (sin Redis)
 * Útil para respuestas rápidas que no necesitan workflows
 */
export function createSimpleStream(geminiStream: AsyncIterable<any>): ReadableStream {
  return new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      
      try {
        for await (const chunk of geminiStream) {
          const text = chunk.text?.();
          if (text) {
            controller.enqueue(encoder.encode(text));
          }
        }
      } catch (error) {
        console.error('[STREAMING] Error en stream simple:', error);
        controller.enqueue(encoder.encode('\n\n❌ Error en la respuesta\n\n'));
      } finally {
        controller.close();
      }
    },
  });
}

// ------------------------------------------------------------
// Utilidades de Stream
// ------------------------------------------------------------

/**
 * Convertir string a ReadableStream
 */
export function stringToStream(text: string): ReadableStream {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    },
  });
}

/**
 * Verificar si el stream está activo
 */
export function isStreamActive(controller: ReadableStreamDefaultController): boolean {
  try {
    // Intentar una operación que fallaría si está cerrado
    controller.desiredSize;
    return true;
  } catch {
    return false;
  }
}
