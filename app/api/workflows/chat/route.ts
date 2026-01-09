// app/api/ciro/workflows/chat/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI, SchemaType } from "@google/generative-ai";
import { getWorkflowExecutionQueue } from '@/lib/queues/definitions';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const STREAM_TERMINATOR = "|||WORKFLOW_FINISHED|||";

const tools = [
  {
    functionDeclarations: [
      {
        name: "trigger_workflow_execution",
        description: "Activa la ejecución técnica de un workflow.",
        parameters: {
          type: SchemaType.OBJECT,
          properties: {
            workflowId: { type: SchemaType.STRING, description: "ID del workflow." },
          },
          required: ["workflowId"]
        }
      }
    ]
  }
];

export async function POST(req: NextRequest) {
  try {
    const { prompt, history, userId, workflowId: directWorkflowId } = await req.json();
    const redis = getRedisConnection();
    const subClient = redis.duplicate();

    if (subClient.status === 'wait') {
        try { await subClient.connect(); } catch (e) {}
    }

    const logChannel = `exec_logs:${userId}:${Date.now()}`;

    const model = genAI.getGenerativeModel({ 
      model: "gemini-2.0-flash", 
      systemInstruction: `Eres Ciro. Tu objetivo es la EJECUCIÓN. Usa 'trigger_workflow_execution' y mantén el stream abierto.`,
      tools: tools,
    });

    const chat = model.startChat({
      history: history.map((msg: any) => ({
        role: msg.role === 'assistant' || msg.role === 'model' ? 'model' : 'user',
        parts: [{ text: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content) }],
      })),
    });

    const result = await chat.sendMessageStream(prompt);

    const stream = new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder();
        let isWorkflowTriggered = false;

        /**
         * 🟢 MEJORA MAESTRA: Queue de mensajes para el Stream
         * Esto evita que el stream se cierre si Redis envía mensajes muy rápido.
         */
        const messageQueue: string[] = [];
        let resolveNextMessage: ((value: boolean) => void) | null = null;

        await subClient.subscribe(logChannel);

        // Escuchamos Redis y empujamos a nuestra propia cola interna
        subClient.on("message", (channel, message: string) => {
          if (channel === logChannel) {
            messageQueue.push(message);
            if (resolveNextMessage) {
              resolveNextMessage(true);
              resolveNextMessage = null;
            }
          }
        });

        try {
          // 1. Procesar Gemini
          for await (const chunk of result.stream) {
            const calls = chunk.functionCalls();
            if (calls && calls.length > 0) {
              for (const call of calls) {
                if (call.name === "trigger_workflow_execution") {
                  isWorkflowTriggered = true;
                  const args = call.args as any;
                  const finalWorkflowId = args.workflowId || directWorkflowId;

                  const executionQueue = getWorkflowExecutionQueue();
                  await executionQueue.add(`execute-${finalWorkflowId}`, { 
                    workflowId: finalWorkflowId, userId, logChannel 
                  }, { removeOnComplete: true });
                  
                  controller.enqueue(encoder.encode("\n\n*Conexión establecida. Recibiendo señales...*\n\n"));
                }
              }
            }
            const text = chunk.text();
            if (text) controller.enqueue(encoder.encode(text));
          }

          // 2. 🚀 BUCLE DE ITERACIÓN SOBRE REDIS (El Corazón del Feedback)
          if (isWorkflowTriggered) {
            let finished = false;
            while (!finished) {
              // Si no hay mensajes en la cola, esperamos a que llegue uno
              if (messageQueue.length === 0) {
                await new Promise((resolve) => { resolveNextMessage = resolve; });
              }

              // Procesamos todos los mensajes acumulados
              while (messageQueue.length > 0) {
                const msg = messageQueue.shift();
                if (msg === STREAM_TERMINATOR) {
                  finished = true;
                  break;
                }
                if (msg) {
                  controller.enqueue(encoder.encode(`\n\n${msg}\n\n`));
                }
              }
            }
          }

        } catch (err) {
          workerLogger.error({ err }, "Error en el stream");
        } finally {
          await subClient.unsubscribe(logChannel);
          await subClient.quit();
          controller.close();
        }
      },
    });

    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Transfer-Encoding': 'chunked',
        'Cache-Control': 'no-cache, no-transform',
      },
    });

  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}