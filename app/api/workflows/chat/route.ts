
import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI, SchemaType, Tool } from "@google/generative-ai";
import { getWorkflowExecutionQueue } from '@/lib/queues/definitions';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const STREAM_TERMINATOR = "|||WORKFLOW_FINISHED|||";

export type CiroIntent = 'tool_call' | 'fast_question' | 'context_question';

/**
 * --- 🎯 CLASIFICADOR ULTRARRÁPIDO CON LOGGING ---
 * Determina la intención del usuario para optimizar la ruta de procesamiento.
 */
async function classifyIntentWithAI(prompt: string): Promise<CiroIntent> {
    const classificationPrompt = `Classify intent:
- tool_call: The request requires using an external integration (Meta, Shopify, Notion, Gmail, Calendar, databases, APIs, image requests) or fetching real-time data.
- fast_question: General greeting, explanation, or simple instruction that the AI can answer directly without external data.
- context_question: Requires searching in the internal knowledge base (Brain/RAG), deep reasoning about past information, or analyzing provided documents.
Respond ONLY with the category name.
Query: "${prompt}"
Intent:`;

    try {
        const model = genAI.getGenerativeModel({ 
            model: "gemini-2.0-flash", 
            generationConfig: { temperature: 0, maxOutputTokens: 10 }
        });

        const result = await model.generateContent(classificationPrompt);
        const text = result.response.text().trim().toLowerCase().replace(/['"`*#]/g, '');

        console.log(`[CLASSIFIER] 🤖 Raw Response: "${text}"`);

        if (text.includes('tool_call')) return 'tool_call';
        if (text.includes('fast_question')) return 'fast_question';
        return 'context_question';
    } catch (error) {
        console.error('[CLASSIFIER] ❌ Error:', error);
        return 'context_question';
    }
}

const tools: Tool[] = [{
    functionDeclarations: [{
        name: "trigger_workflow_execution",
        description: "Activa la ejecución técnica de un workflow.",
        parameters: {
            type: SchemaType.OBJECT,
            properties: { workflowId: { type: SchemaType.STRING } },
            required: ["workflowId"]
        }
    }]
}];

export async function POST(req: NextRequest) {
    try {
        const { prompt, history, userId, workflowId: directWorkflowId } = await req.json();

        console.log(`[USER PROMPT] 📩: "${prompt}"`);

        // 1. Clasificación de intención
        const intent = await classifyIntentWithAI(prompt);
        
        // 2. Selección de Modelo (Log de decisión)
        // Se utiliza Pro para razonamiento profundo (context) y Flash para velocidad (tools/fast)
        const selectedModelName = intent === 'context_question' ? "gemini-2.0-flash" : "gemini-2.0-flash";
        
        console.log(`[ROUTING] 🚀 Intent: "${intent}" | Model: "${selectedModelName}"`);

        const redis = getRedisConnection();
        const subClient = redis.duplicate();
        if (subClient.status === 'wait') { try { await subClient.connect(); } catch (e) {} }

        const logChannel = `exec_logs:${userId}:${Date.now()}`;

        // 3. Configuración del modelo con las instrucciones de sistema actualizadas
       const model = genAI.getGenerativeModel({
            model: selectedModelName,
            systemInstruction: `I am Ciro, an advanced language model.
            Always provide long, elaborate, and deeply reasoned responses for humans using Markdown.
            When a workflow runs, the system generates internal technical information.
            That information is not meant for the user.
            Your role is to be the human interface of the system. The user is asking you what happened, not a technical system.
            For that reason, do not respond by showing logs, internal reports, or texts like “Internal summary”.
            Interpret what happened and explain it in a natural, human way.
            If something fails, acknowledge it conversationally and with a strong focus on helping.
            Respond always in the language the user is speaking.
            Current Objective: ${intent}.`,
            tools: intent === 'tool_call' ? tools : [],
        });
        // 4. Preparación del chat y el historial
        const chat = model.startChat({
            history: history.map((msg: any) => ({
                role: msg.role === 'assistant' || msg.role === 'model' ? 'model' : 'user',
                parts: [{ text: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content) }],
            })),
        });

        // 5. Ejecución del Stream
        const result = await chat.sendMessageStream(prompt);

        const stream = new ReadableStream({
            async start(controller) {
                const encoder = new TextEncoder();
                let isWorkflowTriggered = false;
                const messageQueue: string[] = [];
                let resolveNextMessage: ((value: boolean) => void) | null = null;

                await subClient.subscribe(logChannel);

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
                    for await (const chunk of result.stream) {
                        const calls = chunk.functionCalls();
                        if (calls && calls.length > 0) {
                            for (const call of calls) {
                                if (call.name === "trigger_workflow_execution") {
                                    isWorkflowTriggered = true;
                                    const args = call.args as any;
                                    const finalWorkflowId = args.workflowId || directWorkflowId;

                                    console.log(`[EXECUTION] ⚡ Triggering workflow: ${finalWorkflowId}`);

                                    const executionQueue = getWorkflowExecutionQueue();
                                    await executionQueue.add(`execute-${finalWorkflowId}`, { 
                                        workflowId: finalWorkflowId, userId, logChannel 
                                    }, { removeOnComplete: true });
                                    
                                    controller.enqueue(encoder.encode("\n\n*Conexión establecida...*\n\n"));
                                }
                            }
                        }
                        const text = chunk.text();
                        if (text) controller.enqueue(encoder.encode(text));
                    }

                    // Si se disparó un workflow, esperamos a los logs de Redis
                    if (isWorkflowTriggered) {
                        console.log(`[STREAM] 📡 Waiting for Redis logs on channel: ${logChannel}`);
                        let finished = false;
                        while (!finished) {
                            if (messageQueue.length === 0) {
                                await new Promise((resolve) => { 
                                    const timeout = setTimeout(() => resolve(false), 60000); 
                                    resolveNextMessage = (val) => { clearTimeout(timeout); resolve(val); };
                                });
                            }
                            while (messageQueue.length > 0) {
                                const msg = messageQueue.shift();
                                if (msg === STREAM_TERMINATOR) {
                                    console.log(`[STREAM] ✅ Finished received from worker.`);
                                    finished = true;
                                    break;
                                }
                                if (msg) controller.enqueue(encoder.encode(`\n\n${msg}\n\n`));
                            }
                        }
                    }
                } catch (err) {
                    console.error('[STREAM ERROR] ❌', err);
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
        console.error('[CRITICAL ERROR] 💀', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}