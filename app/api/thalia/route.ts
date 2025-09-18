import { NextRequest, NextResponse } from 'next/server';
import { askThalia } from '@/lib/ai/clients/askThalia';
import { detectThaliaIntent } from '@/lib/ai/intent/thalia';
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import { intelligentToolSelector } from '@/lib/ai/tools/selectRelevantTools'; // <-- ¡Esta es la línea que falta!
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

/**
 * Función centralizada para generar resúmenes del historial y la consulta actual.
 * Esto evita la fragmentación de la lógica y asegura la coherencia.
 */
async function generateContextualSummary(history: ChatMessage[], currentPrompt: string): Promise<{ historical: string; current: string }> {
    const messagesToSummarize = history.map(msg => `${msg.role}: ${
        typeof msg.content === 'string' ? msg.content : msg.content.map(p => p.type === 'text' ? p.text : `[${p.type}]`).join(' ')
    }`).join('\n');

    const summaryPrompt = `
        Eres un resumidor de conversaciones experto. Analiza el historial de la conversación que se te ha proporcionado, y luego la última consulta del usuario.
        Tu tarea es generar un resumen separado para ambos: un "Resumen Histórico" y un "Resumen de la Intención Actual".

        **Resumen Histórico:** Debe ser una descripción narrativa de lo que ha sucedido hasta ahora. Usa frases como "El usuario saludó" o "El usuario preguntó cómo estaba". No incluyas la consulta más reciente. Si el historial es corto, simplemente indica lo que ha sucedido.
        
        **Resumen de la Intención Actual:** Debe ser una descripción muy concisa de la intención del último mensaje del usuario, sin mencionar el pasado. Usa frases como "El usuario pregunta por mi edad".

        ---
        Ejemplo:
        Historial:
        user: hola
        assistant: Hola. ¿Cómo puedo ayudarte?
        user: como estas

        Respuesta esperada:
        Resumen Histórico: El usuario ya ha saludado y me ha preguntado cómo estoy.
        Resumen de la Intención Actual: El usuario me pregunta por mi nombre.

        ---
        Historial:
        user: ¿cuantos años tienes?
        
        Respuesta esperada:
        Resumen Histórico: El usuario me ha preguntado mi edad.
        Resumen de la Intención Actual: El usuario me pregunta mi edad.

        ---
        A continuación, el historial actual:
        ${messagesToSummarize}

        Y la última consulta del usuario: "${currentPrompt}"

        Responde en el siguiente formato, sin preámbulos:
        Resumen Histórico:
        Resumen de la Intención Actual:
    `;

    try {
        const response = await openai.chat.completions.create({
            model: 'gpt-3.5-turbo',
            messages: [{ role: 'user', content: summaryPrompt }],
            temperature: 0.3,
            max_tokens: 250,
            stream: false,
        });

        const fullSummary = response.choices[0]?.message?.content?.trim() || '';
        const historicalMatch = fullSummary.match(/Resumen Histórico: (.+)/);
        const currentMatch = fullSummary.match(/Resumen de la Intención Actual: (.+)/);

        return {
            historical: historicalMatch ? historicalMatch[1].trim() : '',
            current: currentMatch ? currentMatch[1].trim() : '',
        };
    } catch (error) {
        console.error('❌ Error al generar el resumen contextual:', error);
        return { historical: '', current: '' };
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

    // --- LÓGICA DE PREPARACIÓN DE CONTEXTO ---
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
    
    // Llamar a la nueva función de resumen combinada.
    const { historical: conversationSummary, current: currentQuerySummary } = await generateContextualSummary(processedClientHistory, effectivePrompt);
    console.log('✅ Resumen contextual generado - Histórico:', conversationSummary);
    console.log('✅ Resumen contextual generado - Actual:', currentQuerySummary);

    // Mapear el historial resumido a un formato compatible con ChatMessage
    const finalHistoryForLLM: ChatMessage[] = [];
    if (conversationSummary.length > 0) {
        finalHistoryForLLM.push({
            role: 'assistant',
            content: `Conciencia Interna: Resumen del historial de la conversación: ${conversationSummary}.`
        });
    }

    const intent = await detectThaliaIntent(effectivePrompt, true);
    
    // --- LÓGICA DE FAST-PATH E INTENCIONES SIMPLES ---
    if (intent.intent === 'conversational' || intent.intent === 'fast_question' || isModalConfirmation || isModalCancelled) {
        console.log(`ℹ️ Intención detectada como '${intent.intent}'. Respondiendo de forma rápida.`);
        
        try {
            const responseFromThalia = await askThalia(
                effectivePrompt,
                intent,
                userId,
                finalHistoryForLLM,
                currentQuerySummary,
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
            currentQuerySummary,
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