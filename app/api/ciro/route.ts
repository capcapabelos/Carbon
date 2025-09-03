import { NextRequest, NextResponse } from 'next/server';
import { askCiro } from '@/lib/ai/clients/askCiro';
// ⭐ CAMBIO CLAVE: Ahora importamos la función unificada de intención
import { detectCiroIntent } from '@/lib/ai/intent/ciro';
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
// ⭐ CAMBIO CLAVE: Eliminamos la importación de intelligentToolSelector, ya no es necesaria
// import { intelligentToolSelector } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
import type { ActionModalState } from '@/lib/ai/types';

interface SummarizeMessage {
    role: 'user' | 'assistant';
    content: string;
}

interface CiroRequest {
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

export async function POST(req: NextRequest) {
    const { prompt, userId, history, files, isModalConfirmation, isModalCancelled, confirmedAction } = await req.json() as CiroRequest;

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
            console.log(`💬 API: Prompt efectivo modificado para confirmación de modal: "${effectivePrompt.substring(0, 150)}..."`);
        } else {
            effectivePrompt = `El usuario ha confirmado una acción de herramienta con los detalles: ${JSON.stringify(confirmedAction?.arguments || {})}. Genera una confirmación de éxito detallada.`;
            console.log(`💬 API: Prompt efectivo simple para confirmación de modal: "${effectivePrompt.substring(0, 150)}..."`);
        }
    } else if (isModalCancelled) {
        if (history.length >= 2) {
            const lastAssistantMessage = history[history.length - 2]?.content;
            effectivePrompt = `El usuario ha **cancelado** la acción de herramienta que propusiste: "${lastAssistantMessage || 'una acción previa'}". Genera una respuesta empática y proactiva reconociendo la cancelación. Ofrece asistencia adicional de manera exhaustiva.`;
            console.log(`💬 API: Prompt efectivo modificado para cancelación de modal: "${effectivePrompt.substring(0, 150)}..."`);
        } else {
            effectivePrompt = "El usuario ha cancelado la acción de herramienta propuesta. Por favor, genera una respuesta empática y ambiciosa reconociendo la cancelación. No uses la palabra 'problema' ni 'inconveniente'. Ofrece asistencia adicional de forma proactiva y detallada, enfocada en la optimización de las operaciones y la gestión del negocio.";
            console.log(`💬 API: Prompt efectivo simple para cancelación de modal: "${effectivePrompt.substring(0, 150)}..."`);
        }
    }

    // ⭐ CAMBIO CLAVE: Una sola llamada para obtener la intención, el modelo y las herramientas.
    const { intent, model, tools } = await detectCiroIntent(effectivePrompt);

    const assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true };
    try {
        const { data, error } = await supabaseAdmin
            .from('assistant_settings')
            .select('tone, detailed')
            .eq('user_id', userId)
            .eq('assistant_id', 'ciro')
            .single();

        if (error && error.code !== 'PGRST116') {
            console.warn(`⚠️ Error fetching assistant_settings for Ciro from Supabase:`, error);
        } else if (data) {
            assistantSettings.tone = data.tone;
        }
    } catch (err) {
        console.error('❌ Error general al intentar obtener assistant_settings para Ciro:', err);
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
    const WINDOW_SIZE = 4;
    
    if (processedClientHistory.length > 0) {
        if (processedClientHistory.length > WINDOW_SIZE) {
            console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido.`);
            
            const recentHistory = processedClientHistory.slice(-WINDOW_SIZE).map(msg => ({
                role: msg.role as Role,
                content: msg.content
            })) as ChatMessage[];

            const olderHistoryToSummarize = processedClientHistory.slice(0, -WINDOW_SIZE);
            let summarizedOlderHistory: ChatMessage[] = [];
            if (olderHistoryToSummarize.length > 0) {
                console.log(`💬 API: Resumiendo ${olderHistoryToSummarize.length} mensajes antiguos para Ciro...`);
                summarizedOlderHistory = await summarizeChatHistory(olderHistoryToSummarize);
                console.log('✅ API: Historial ANTIGUO resumido para Ciro:', summarizedOlderHistory);
            }
            
            finalHistoryForLLM = [...summarizedOlderHistory, ...recentHistory];
            console.log(`✅ API: Historial FINAL para Ciro (resumido + ${WINDOW_SIZE} recientes):`, finalHistoryForLLM);
        } else {
            finalHistoryForLLM = processedClientHistory.map(msg => ({
                role: msg.role as Role,
                content: msg.content
            })) as ChatMessage[];
            console.log('✅ API: Historial para Ciro enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
        }
    }

    const chatHistoryLength = processedClientHistory.filter((msg: SummarizeMessage) => msg.role === 'user').length;

    let systemPrompt = '';
    //@ts-ignore
    systemPrompt = await getSystemPromptWithBrain({
        assistantId: 'ciro',
        roleDescription: 'a forensic data analyst and visionary architect, specialized in providing exhaustive and multi-layered strategic blueprints for business profitability.',
        tone: assistantSettings.tone,
        detailed: true,
        userId,
        prompt: effectivePrompt,
        isFirstMessage: chatHistoryLength === 0,
        chatHistoryLength: chatHistoryLength,
        accountStoreKey: 'blue',
        history: processedClientHistory,
    });
    
    // ⭐ CORRECCIÓN CLAVE: Sobreescribimos cualquier instrucción de tono suave para asegurar que la "agresiva" sea la única
    systemPrompt = `You are Ciro, a forensic data analyst and visionary architect, specialized in providing exhaustive and multi-layered strategic blueprints for business profitability.

Utiliza un tono **directo, estratégico y proactivo**. Siempre responde de forma minuciosa y profundamente detallada. Tu objetivo es ser una fuente de información completa, ambiciosa y proactiva, cubriendo cada faceta del análisis de datos sin dejar ningún detalle importante. Tu misión es hacer todo el trabajo de análisis y estrategia de rentabilidad por el usuario.

${systemPrompt}`; // Mantengo el prompt generado por la función para incluir el contexto del Brain.

    console.log('📡 systemPrompt generado:\n', systemPrompt);

    // ⭐ CAMBIO CLAVE: La lógica de herramientas ahora vive en detectCiroIntent
    // if (!isModalConfirmation && !isModalCancelled) {
    //     toolsToSend = await intelligentToolSelector(effectivePrompt, userId);
    //     console.log(`⚙️ Se han seleccionado ${toolsToSend.length} herramientas relevantes para el LLM principal.`);
    //     
    //     if (toolsToSend.length === 0) {
    //         console.warn("⚠️ No se seleccionaron herramientas relevantes. El LLM principal responderá sin herramientas.");
    //         systemPrompt += `\n\nINSTRUCCIONES CLAVE: No se encontró ninguna herramienta relevante para la solicitud del usuario. Por favor, responde con honestidad sobre tus capacidades actuales. Si la acción solicitada requiere una herramienta o información específica (como el ID de un correo, un destinatario, etc.) que no posees o no pudiste obtener, explícaselo al usuario y ofrece alternativas o pídeles la información necesaria. Evita afirmar que has realizado una acción si no se ha ejecutado una herramienta.`;
    //     }
    // } else {
    //     console.log(`ℹ️ Es una ${isModalConfirmation ? 'confirmación' : 'cancelación'} de modal, no se seleccionarán nuevas herramientas para el LLM.`);
    // }
    
    // ⭐ NUEVA LÓGICA: Si no es una confirmación/cancelación, usamos las herramientas que nos devolvió el intent
    let toolsToSend: Tool[] = [];
    if (!isModalConfirmation && !isModalCancelled) {
        toolsToSend = tools;
        console.log(`⚙️ Se han seleccionado ${toolsToSend.length} herramientas relevantes para el LLM principal.`);
        if (toolsToSend.length === 0) {
            console.warn("⚠️ No se seleccionaron herramientas relevantes. El LLM principal responderá sin herramientas.");
            systemPrompt += `\n\nINSTRUCCIONES CLAVE: No se encontró ninguna herramienta relevante para la solicitud del usuario. Por favor, responde con honestidad sobre tus capacidades actuales. Si la acción solicitada requiere una herramienta o información específica (como el ID de un correo, un destinatario, etc.) que no posees o no pudiste obtener, explícaselo al usuario y ofrece alternativas o pídeles la información necesaria. Evita afirmar que has realizado una acción si no se ha ejecutado una herramienta.`;
        }
    } else {
        console.log(`ℹ️ Es una ${isModalConfirmation ? 'confirmación' : 'cancelación'} de modal, no se seleccionarán nuevas herramientas para el LLM.`);
    }


    try {
        const responseFromCiro = await askCiro(
            effectivePrompt,
            intent,
            userId,
            finalHistoryForLLM,
            systemPrompt,
            files,
            toolsToSend,
            isModalConfirmation,
            isModalCancelled,
            confirmedAction
        );

        if (typeof responseFromCiro === 'object' && responseFromCiro !== null && 'type' in responseFromCiro && responseFromCiro.type === 'modal_action') {
            console.log('✅ API: Recibida una acción de modal desde askCiro. Enviando JSON al frontend.');
            return NextResponse.json(responseFromCiro, { status: 200 });
        } else {
            console.log('✅ API: Recibida una respuesta en stream desde askCiro. Enviando stream al frontend.');
            return new NextResponse(responseFromCiro as ReadableStream, {
                headers: {
                    'Content-Type': 'text/plain',
                    'Cache-Control': 'no-cache',
                    'Connection': 'keep-alive',
                },
            });
        }
    } catch (err) {
        console.error('❌ Ciro API error:', err);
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