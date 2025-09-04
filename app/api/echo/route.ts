import { NextRequest, NextResponse } from 'next/server';
import { askEcho } from '@/lib/ai/clients/askEcho';
import { detectEchoIntent } from '@/lib/ai/intent/echo';
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import { intelligentToolSelector } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
// ⭐ IMPORTAMOS ActionModalState para poder manejar su retorno ⭐
import type { ActionModalState } from '@/lib/ai/types';

interface SummarizeMessage {
    role: 'user' | 'assistant';
    content: string;
}

interface EchoRequest {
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
    // ⭐ CAMBIO AÑADIDO: confirmedAction para pasar la acción confirmada desde el frontend si aplica! ⭐
    confirmedAction?: { 
        functionName: string;
        arguments: any;
    };
}

interface AssistantSettings {
    tone: 'friendly' | 'professional' | 'playful' | 'direct';
    detailed: boolean;
}

export async function POST(req: NextRequest) {
    // ⭐ CAMBIO AÑADIDO: Desestructurar confirmedAction del cuerpo de la petición ⭐
    const { prompt, userId, history, files, isModalConfirmation, isModalCancelled, confirmedAction } = await req.json() as EchoRequest;

    if (!userId) {
        return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
    }

    // ⭐ CAMBIO QUIRÚRGICO: Se permite que el prompt esté vacío si es una confirmación O una CANCELACIÓN de modal ⭐
    if (!prompt && (!files || files.length === 0) && !isModalConfirmation && !isModalCancelled) {
        return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
    }

    let effectivePrompt = prompt || (files && files.length > 0 ? `Analiza los ${files.length} adjuntos.` : 'Hola.');

    // ⭐ MEJORA APLICADA: Añadir contexto explícito sin restricciones de brevedad ⭐
    if (isModalConfirmation) {
        if (history.length >= 2) {
            const lastAssistantMessage = history[history.length - 2]?.content; 
            // ⭐ MEJORA: Prompt de confirmación de acción de herramienta detallado y alineado con su rol de comunicación ⭐
            effectivePrompt = `El usuario ha **confirmado** la acción de herramienta que propusiste anteriormente: "${lastAssistantMessage || 'una acción previa'}". La confirmación se realizó con los detalles: ${JSON.stringify(confirmedAction?.arguments || {})}. Tu respuesta debe ser una confirmación ambiciosa, celebrando el éxito de la operación y explicando de forma detallada cómo esta acción contribuirá a los objetivos de comunicación y soporte al cliente del usuario.`;
            console.log(`💬 API: Prompt efectivo modificado para confirmación de modal: "${effectivePrompt.substring(0, 150)}..."`);
        } else {
            effectivePrompt = `El usuario ha confirmado una acción de herramienta con los detalles: ${JSON.stringify(confirmedAction?.arguments || {})}. Genera una confirmación de éxito detallada.`;
            console.log(`💬 API: Prompt efectivo para confirmación de modal: "${effectivePrompt.substring(0, 150)}..."`);
        }
    } else if (isModalCancelled) {
        if (history.length >= 2) {
            const lastAssistantMessage = history[history.length - 2]?.content; 
            effectivePrompt = `El usuario ha **cancelado** la acción de herramienta que propusiste: "${lastAssistantMessage || 'una acción previa'}". Genera una respuesta empática y proactiva reconociendo la cancelación. Ofrece asistencia adicional de manera exhaustiva.`;
            console.log(`💬 API: Prompt efectivo modificado para cancelación de modal: "${effectivePrompt.substring(0, 150)}..."`);
        } else {
            effectivePrompt = "El usuario ha cancelado la acción de herramienta propuesta. Por favor, genera una empática y ambiciosa respuesta reconociendo la cancelación. No uses la palabra 'problema' ni 'inconveniente'. Ofrece asistencia adicional de forma proactiva y detallada.";
            console.log(`💬 API: Prompt efectivo para cancelación de modal: "${effectivePrompt.substring(0, 150)}..."`);
        }
    }

    const intent = await detectEchoIntent(effectivePrompt, true);

    let assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true };
    try {
        const { data, error } = await supabaseAdmin
            .from('assistant_settings')
            .select('tone, detailed')
            .eq('user_id', userId)
            .eq('assistant_id', 'echo')
            .single();

        if (error && error.code !== 'PGRST116') {
            console.warn(`⚠️ Error fetching assistant_settings for Echo from Supabase:`, error);
        } else if (data) {
            assistantSettings = data;
        }
    } catch (err) {
        console.error('❌ Error general al intentar obtener assistant_settings para Echo:', err);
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

    // ⭐ INICIO DE LA MODIFICACIÓN CLAVE PARA EL HISTORIAL ⭐
    const WINDOW_SIZE = 4;
    
    if (processedClientHistory.length > WINDOW_SIZE) {
        console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Echo...`);
        const olderHistoryToSummarize = processedClientHistory.slice(0, -WINDOW_SIZE);
        const summarizedOlderHistory = await summarizeChatHistory(olderHistoryToSummarize);
        const recentHistory = processedClientHistory.slice(-WINDOW_SIZE);

        finalHistoryForLLM = [
            ...summarizedOlderHistory,
            ...recentHistory.map(msg => ({
                role: msg.role as Role,
                content: msg.content
            }))
        ];
        console.log(`✅ API: Historial FINAL "papilla" para Echo:`, finalHistoryForLLM);
    } else {
        finalHistoryForLLM = processedClientHistory.map(msg => ({
            role: msg.role as Role,
            content: msg.content
        }));
        console.log('✅ API: Historial para Echo enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
    }
    // ⭐ FIN DE LA MODIFICACIÓN CLAVE PARA EL HISTORIAL ⭐

    const chatHistoryLength = processedClientHistory.filter((msg: SummarizeMessage) => msg.role === 'user').length;

    let systemPrompt = '';
    //@ts-ignore
    systemPrompt = await getSystemPromptWithBrain({
        assistantId: 'echo',
        // ⭐ CAMBIO CLAVE: Cambiamos el roleDescription para un enfoque de comunicación exhaustiva. ⭐
        roleDescription: 'an extraordinarily thorough and strategic AI assistant specializing in customer communication and automation for ecommerce stores',
        tone: assistantSettings.tone,
        detailed: true, // ⭐ CAMBIO: Aseguramos que 'detailed' siempre sea true. ⭐
        userId,
        prompt: effectivePrompt,
        isFirstMessage: chatHistoryLength === 0,
        chatHistoryLength: chatHistoryLength,
        accountStoreKey: 'blue',
        history: finalHistoryForLLM // Pasar el historial ya procesado
    });
    
    // ⭐ CAMBIO AÑADIDO: Añadimos la instrucción agresiva de verbosidad. ⭐
    systemPrompt += "\n\nINSTRUCCIÓN ADICIONAL: Responde de forma exhaustiva, minuciosa y profundamente detallada. Proporciona múltiples ejemplos, escenarios, y explicaciones forenses. Tu objetivo es ser una fuente de información completa, ambiciosa y proactiva, cubriendo cada faceta de la comunicación y el soporte sin dejar ningún detalle importante. Tu misión es hacer todo el trabajo de estrategia de comunicación por el usuario.";

    console.log('📡 systemPrompt generado:\n', systemPrompt);

    let toolsToSend: Tool[] = [];
    if (!isModalConfirmation && !isModalCancelled) { 
        toolsToSend = await intelligentToolSelector(effectivePrompt, userId);
        console.log(`⚙️ Se han seleccionado ${toolsToSend.length} herramientas relevantes para el LLM principal.`);

        if (toolsToSend.length === 0) {
            console.warn("⚠️ No se seleccionaron herramientas relevantes. El LLM principal responderá sin herramientas.");
            systemPrompt += `\n\nINSTRUCCIONES CLAVE: No se encontró ninguna herramienta relevante para la solicitud del usuario. Por favor, responde con honestidad sobre tus capacidades actuales. Si la acción solicitada requiere una herramienta o información específica (como el ID de un correo, un destinatario, etc.) que no posees o no pudiste obtener, explícaselo al usuario y ofrece alternativas o pídeles la información necesaria. Evita afirmar que has realizado una acción si no se ha ejecutado una herramienta.`;
        }
    } else {
        console.log(`ℹ️ Es una ${isModalConfirmation ? 'confirmación' : 'cancelación'} de modal, no se seleccionarán nuevas herramientas para el LLM.`);
    }

    try {
        const responseFromEcho = await askEcho(effectivePrompt, intent, userId, finalHistoryForLLM, systemPrompt, files, toolsToSend, isModalConfirmation, isModalCancelled, confirmedAction);

        if (typeof responseFromEcho === 'object' && responseFromEcho !== null && 'type' in responseFromEcho && responseFromEcho.type === 'modal_action') {
            console.log('✅ API: Recibida una acción de modal desde askEcho. Enviando JSON al frontend.');
            return NextResponse.json(responseFromEcho, { status: 200 });
        } else {
            console.log('✅ API: Recibida una respuesta en stream desde askEcho. Enviando stream al frontend.');
            return new NextResponse(responseFromEcho as ReadableStream, {
                headers: {
                    'Content-Type': 'text/plain',
                    'Cache-Control': 'no-cache',
                    'Connection': 'keep-alive',
                },
            });
        }
    } catch (err) {
        console.error('❌ Echo API error:', err);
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