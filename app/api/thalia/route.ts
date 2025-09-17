import { NextRequest, NextResponse } from 'next/server';
import { askThalia } from '@/lib/ai/clients/askThalia';
import { detectThaliaIntent } from '@/lib/ai/intent/thalia';
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import { intelligentToolSelector } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
import type { ActionModalState } from '@/lib/ai/types';
import OpenAI from 'openai';

interface SummarizeMessage {
    role: 'user' | 'assistant';
    content: string;
}

interface ThaliaRequest {
    prompt: string;
    userId: string;
    history: ChatMessage[];
    files?: {
        base64: string;
        name: string;
        type: string;
    }[];
    isModalConfirmation?: boolean;
    isModalCancelled?: boolean;
    confirmedAction?: {
        functionName: string;
        arguments: any;
    };
}

interface AssistantSettings {
    tone: 'friendly' | 'professional' | 'playful' | 'direct';
    detailed: boolean;
}

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Función para resumir la intención del prompt actual
async function generateCurrentQuerySummary(query: string): Promise<string> {
    const summaryPrompt = `
        Eres un resumidor de intenciones experto. Tu única tarea es examinar la siguiente consulta del usuario y generar un resumen extremadamente conciso de lo que el usuario está pidiendo o intentando hacer. No añadas preámbulos, no te refieras a ti mismo, y no incluyas el texto literal. El resumen debe ser muy corto y directo, sin mencionar el pasado.

        Ejemplo 1:
        Consulta: "Hola"
        Resumen: "El usuario ha saludado."

        Ejemplo 2:
        Consulta: "¿Cómo estás?"
        Resumen: "El usuario pregunta cómo estoy."

        Ejemplo 3:
        Consulta: "¿Cuál es tu edad?"
        Resumen: "El usuario pregunta por mi edad."

        Consulta actual: "${query}"
        Resumen:
    `;

    try {
        const response = await openai.chat.completions.create({
            model: 'gpt-3.5-turbo',
            messages: [{ role: 'user', content: summaryPrompt }],
            temperature: 0.3,
            max_tokens: 150,
            stream: false,
        });
        return response.choices[0]?.message?.content?.trim() || '';
    } catch (error) {
        console.error('❌ Error al generar el resumen de la consulta actual:', error);
        return '';
    }
}

export async function POST(req: NextRequest) {
    const { prompt, userId, history, files, isModalConfirmation, isModalCancelled, confirmedAction } = await req.json() as ThaliaRequest;

    if (!userId) {
        return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
    }

    if (!prompt && (!files || files.length === 0) && !isModalConfirmation && !isModalCancelled) {
        return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
    }

    let effectivePrompt = prompt || (files && files.length > 0 ? `Analiza los ${files.length} adjuntos.` : 'Hola.');

    if (isModalConfirmation) {
        if (history.length >= 2) {
            const lastAssistantMessage = history[history.length - 2]?.content;
            effectivePrompt = `El usuario ha **confirmado** la acción de herramienta que propusiste anteriormente: "${lastAssistantMessage || 'una acción previa'}". La confirmación se realizó con los detalles: ${JSON.stringify(confirmedAction?.arguments || {})}. Tu respuesta debe ser una confirmación ambiciosa, celebrando el éxito de la operación y explicando de forma detallada cómo esta acción contribuirá a los objetivos de análisis de datos y rentabilidad del usuario.`;
        } else {
            effectivePrompt = `El usuario ha confirmado una acción de herramienta con los detalles: ${JSON.stringify(confirmedAction?.arguments || {})}. Genera una confirmación de éxito detallada.`;
        }
    } else if (isModalCancelled) {
        if (history.length >= 2) {
            const lastAssistantMessage = history[history.length - 2]?.content;
            effectivePrompt = `El usuario ha **cancelado** la acción de herramienta que propusiste: "${lastAssistantMessage || 'una acción previa'}". Genera una respuesta empática y proactiva reconociendo la cancelación. Ofrece asistencia adicional de manera exhaustiva.`;
        } else {
            effectivePrompt = "El usuario ha cancelado la acción de herramienta propuesta. Por favor, genera una respuesta empática y ambiciosa reconociendo la cancelación. No uses la palabra 'problema' ni 'inconveniente'. Ofrece asistencia adicional de forma proactiva y detallada, enfocada en la optimización de las operaciones y la gestión del negocio.";
        }
    }

    const intent = await detectThaliaIntent(effectivePrompt, true);
    
    // --- LÓGICA DE FAST-PATH E INTENCIONES SIMPLES ---
    if (intent.intent === 'conversational' || intent.intent === 'fast_question' || isModalConfirmation || isModalCancelled) {
        console.log(`ℹ️ Intención detectada como '${intent.intent}'. Respondiendo de forma rápida.`);
        
        // No hay necesidad de buscar en el brain ni de seleccionar herramientas
        try {
            const responseFromThalia = await askThalia(
                effectivePrompt,
                intent,
                userId,
                [],
                "",
                files,
                [],
                isModalConfirmation,
                isModalCancelled,
                confirmedAction
            );
            
            if (typeof responseFromThalia === 'object' && responseFromThalia !== null && 'type' in responseFromThalia && responseFromThalia.type === 'modal_action') {
                return NextResponse.json(responseFromThalia, { status: 200 });
            } else {
                return new NextResponse(responseFromThalia as ReadableStream, {
                    headers: { 'Content-Type': 'text/plain' },
                });
            }

        } catch (err) {
            console.error('❌ Thalia API error en Fast-Path:', err);
            const errorStream = new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode(`Lo siento, ocurrió un error al procesar tu solicitud: ${err instanceof Error ? err.message : String(err)}`));
                    controller.close();
                }
            });
            return new NextResponse(errorStream, { status: 500 });
        }
    }
    
    // --- LÓGICA COMPLEJA CON EJECUCIÓN PARALELA ---
    console.log(`🧠 Intención detectada como '${intent.intent}'. Iniciando flujo complejo.`);
    
    const assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true };
    try {
        const { data, error } = await supabaseAdmin
            .from('assistant_settings')
            .select('tone, detailed')
            .eq('user_id', userId)
            .eq('assistant_id', 'thalia')
            .single();

        if (error && error.code !== 'PGRST116') {
            console.warn(`⚠️ Error fetching assistant_settings for Thalia from Supabase:`, error);
        } else if (data) {
            assistantSettings.tone = data.tone;
        }
    } catch (err) {
        console.error('❌ Error general al intentar obtener assistant_settings para Thalia:', err);
    }
    
    const processedClientHistory: SummarizeMessage[] = history
        ? history
            .filter((msg: ChatMessage) => msg.role === 'user' || msg.role === 'assistant')
            .map((msg: ChatMessage) => {
                let textContent: string;
                if (Array.isArray(msg.content)) {
                    const textPart = msg.content.find((part): part is { type: 'text', text: string } => part.type === 'text');
                    textContent = textPart ? textPart.text : '';
                } else {
                    textContent = msg.content;
                }
                return {
                    role: msg.role === 'user' ? 'user' : 'assistant',
                    content: textContent,
                };
            })
        : [];
    
    let finalHistoryForLLM: ChatMessage[] = [];
    let conversationSummary = '';

    const olderHistoryToSummarize = processedClientHistory.slice(0, -1);
    if (olderHistoryToSummarize.length > 0) {
        const summarizedOlderHistory = await summarizeChatHistory(olderHistoryToSummarize);
        console.log('✅ API: Historial ANTIGUO resumido para Thalia:', summarizedOlderHistory);
        conversationSummary = summarizedOlderHistory[0]?.content || '';
        finalHistoryForLLM = summarizedOlderHistory;
    } else {
        console.log('✅ API: El historial es de un solo mensaje. No se requiere resumen para el historial.');
    }
    
    const currentQuerySummary = await generateCurrentQuerySummary(effectivePrompt);
    console.log('✅ API: Resumen de la consulta actual generado:', currentQuerySummary);

    const chatHistoryLength = processedClientHistory.filter((msg: SummarizeMessage) => msg.role === 'user').length;

    let toolsToSend: Tool[] = [];
    let situationSummary = '';
    let finalUserPrompt = effectivePrompt;
    
    // Ejecución de tareas pesadas en paralelo
    const [toolsPromiseResult, brainPromiseResult] = await Promise.allSettled([
        intelligentToolSelector(effectivePrompt, userId),
        getSystemPromptWithBrain({
            assistantId: 'thalia',
            roleDescription: 'a forensic data analyst and visionary architect, specialized in providing exhaustive and multi-layered strategic blueprints for business profitability.',
            tone: assistantSettings.tone,
            detailed: true,
            userId,
            prompt: effectivePrompt,
            isFirstMessage: chatHistoryLength === 0,
            chatHistoryLength: chatHistoryLength,
            accountStoreKey: 'blue',
            history: processedClientHistory,
        })
    ]);

    if (toolsPromiseResult.status === 'fulfilled') {
        toolsToSend = toolsPromiseResult.value;
        console.log(`⚙️ Se han seleccionado ${toolsToSend.length} herramientas relevantes para el LLM principal.`);
    } else {
        console.warn('⚠️ Fallo en la selección de herramientas:', toolsPromiseResult.reason);
        toolsToSend = [];
    }

    if (brainPromiseResult.status === 'fulfilled') {
        situationSummary = brainPromiseResult.value;
        finalUserPrompt = situationSummary;
        console.log(`✅ API: El prompt literal del usuario "${effectivePrompt}" ha sido reemplazado por un resumen situacional.`);
    } else {
        console.warn('⚠️ Fallo al obtener el prompt del brain:', brainPromiseResult.reason);
        // Fallback robusto en caso de fallo del brain
        finalUserPrompt = effectivePrompt;
    }
//@ts-ignore
    if (toolsToSend.length === 0 && intent.intent !== 'conversational' && intent.intent !== 'fast_question') {
        console.warn("⚠️ No se seleccionaron herramientas relevantes. El LLM principal responderá sin herramientas.");
    }
    
    try {
        const responseFromThalia = await askThalia(
            finalUserPrompt,
            intent,
            userId,
            finalHistoryForLLM,
            "",
            files,
            toolsToSend,
            isModalConfirmation,
            isModalCancelled,
            confirmedAction
        );

        if (typeof responseFromThalia === 'object' && responseFromThalia !== null && 'type' in responseFromThalia && responseFromThalia.type === 'modal_action') {
            console.log('✅ API: Recibida una acción de modal desde askThalia. Enviando JSON al frontend.');
            return NextResponse.json(responseFromThalia, { status: 200 });
        } else {
            console.log('✅ API: Recibida una respuesta en stream desde askThalia. Enviando stream al frontend.');
            return new NextResponse(responseFromThalia as ReadableStream, {
                headers: {
                    'Content-Type': 'text/plain',
                    'Cache-Control': 'no-cache',
                    'Connection': 'keep-alive',
                },
            });
        }
    } catch (err) {
        console.error('❌ Thalia API error:', err);
        const errorStream = new ReadableStream({
            start(controller) {
                controller.enqueue(new TextEncoder().encode(`Lo siento, ocurrió un error al procesar tu solicitud: ${err instanceof Error ? err.message : String(err)}`));
                controller.close();
            }
        });
        return new NextResponse(errorStream, {
            headers: {
                'Content-Type': 'text/plain',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
            status: 500
        });
    }
}