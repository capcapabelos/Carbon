import { NextRequest, NextResponse } from 'next/server';
import { askMara } from '@/lib/ai/clients/askMara'; 
import { detectMaraIntent } from '@/lib/ai/intent/mara';
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import { intelligentToolSelector } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
import type { AttachedFile } from '@/lib/ai/types'; 
import type { ActionModalState } from '@/lib/ai/types'; 

// Interfaz para mensajes que se resumen (texto plano)
interface SummarizeMessage {
    role: 'user' | 'assistant';
    content: string;
}

// Interfaz para el cuerpo de la petición de Mara
interface MaraRequest {
    prompt: string;
    userId: string;
    history: ChatMessage[];
    files?: AttachedFile[];
    isModalConfirmation?: boolean; 
    isModalCancelled?: boolean; 
    // ⭐ CAMBIO AÑADIDO: confirmedAction para pasar la acción confirmada desde el frontend si aplica! ⭐
    confirmedAction?: { 
        functionName: string;
        arguments: any;
    };
}

// Interfaz para la configuración del asistente
interface AssistantSettings {
    tone: 'friendly' | 'professional' | 'playful' | 'direct';
    detailed: boolean;
}

export async function POST(req: NextRequest) {
    // ⭐ CAMBIO AÑADIDO: Desestructurar confirmedAction del cuerpo de la petición ⭐
    const { prompt, userId, history, files, isModalConfirmation, isModalCancelled, confirmedAction } = await req.json() as MaraRequest;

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
            // ⭐ MEJORA: Prompt de confirmación de acción de herramienta detallado y alineado con su rol de estrategia ⭐
            effectivePrompt = `El usuario ha **confirmado** la acción de herramienta que propusiste anteriormente: "${lastAssistantMessage || 'una acción previa'}". La confirmación se realizó con los detalles: ${JSON.stringify(confirmedAction?.arguments || {})}. Tu respuesta debe ser una confirmación ambiciosa, celebrando el éxito de la operación y explicando de forma detallada cómo esta acción contribuirá a los objetivos de crecimiento y conversiones del usuario.`;
            console.log(`💬 API: Prompt efectivo modificado para confirmación de modal: "${effectivePrompt.substring(0, 150)}..."`);
        } else {
            effectivePrompt = `El usuario ha confirmado una acción de herramienta con los detalles: ${JSON.stringify(confirmedAction?.arguments || {})}. Genera una confirmación de éxito detallada.`;
            console.log(`💬 API: Prompt efectivo para confirmación de modal: "${effectivePrompt.substring(0, 150)}..."`);
        }
    } else if (isModalCancelled) {
        if (history.length >= 2) {
            const lastAssistantMessage = history[history.length - 2]?.content; 
            effectivePrompt = `El usuario ha **cancelado** la acción de herramienta que propusiste: "${lastAssistantMessage || 'una acción previa'}". Genera una respuesta empática y proactiva reconociendo la cancelación. Ofrece asistencia adicional de manera exhaustiva y estratégica, buscando otro camino para lograr el objetivo del usuario.`;
            console.log(`💬 API: Prompt efectivo modificado para cancelación de modal: "${effectivePrompt.substring(0, 150)}..."`);
        } else {
            effectivePrompt = "El usuario ha cancelado la acción de herramienta propuesta. Por favor, genera una respuesta empática y ambiciosa reconociendo la cancelación. No uses la palabra 'problema' ni 'inconveniente'. Ofrece asistencia adicional de forma proactiva y detallada, enfocada en la estrategia de crecimiento.";
            console.log(`💬 API: Prompt efectivo para cancelación de modal: "${effectivePrompt.substring(0, 150)}..."`);
        }
    }
    
    // Detecta la intención del usuario (si es relevante para tu lógica interna)
    const intent = await detectMaraIntent(effectivePrompt, true);

    // Intenta obtener la configuración del asistente desde la base de datos
    let assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true };
    try {
        const { data, error } = await supabaseAdmin
            .from('assistant_settings')
            .select('tone, detailed')
            .eq('user_id', userId)
            .eq('assistant_id', 'mara')
            .single();

        if (error && error.code !== 'PGRST116') { 
            console.warn(`⚠️ Error fetching assistant_settings for Mara from Supabase:`, error);
        } else if (data) {
            assistantSettings.tone = data.tone;
        }
    } catch (err) {
        console.error('❌ Error general al intentar obtener assistant_settings para Mara:', err);
    }

    // Preprocesar el historial de chat para enviarlo al LLM o resumirlo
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
    
    if (processedClientHistory.length > WINDOW_SIZE) {
        console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Mara...`);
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
        console.log(`✅ API: Historial FINAL "papilla" para Mara:`, finalHistoryForLLM);
    } else {
        finalHistoryForLLM = processedClientHistory.map(msg => ({
            role: msg.role as Role,
            content: msg.content
        }));
        console.log('✅ API: Historial para Mara enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
    }


    // Generar el prompt del sistema, posiblemente enriquecido con información del "Brain"
    let systemPrompt = '';
    //@ts-ignore
    systemPrompt = await getSystemPromptWithBrain({
        assistantId: 'mara',
        // ⭐ CAMBIO CLAVE: Cambiamos el roleDescription para un enfoque de estrategia exhaustiva. ⭐
        roleDescription: 'an exceptionally strategic and expansive AI assistant specializing in business growth and conversion optimization for ecommerce stores.',
        tone: assistantSettings.tone,
        detailed: true, // ⭐ CAMBIO: Aseguramos que 'detailed' siempre sea true ⭐
        userId,
        prompt: effectivePrompt,
        isFirstMessage: chatHistoryLength === 0,
        chatHistoryLength: chatHistoryLength,
        accountStoreKey: 'blue',
        history: finalHistoryForLLM, // Pasar el historial ya procesado
    });
    
    // ⭐ CAMBIO AÑADIDO: Añadimos la instrucción agresiva de verbosidad. ⭐
    systemPrompt += "\n\nINSTRUCCIÓN ADICIONAL: Responde de forma exhaustiva, minuciosa y profundamente detallada. Proporciona múltiples ejemplos, escenarios, y explicaciones forenses. Tu objetivo es ser una fuente de información completa, ambiciosa y proactiva, cubriendo cada faceta del crecimiento y las conversiones sin dejar ningún detalle importante. Tu misión es hacer todo el trabajo de estrategia por el usuario.";

    console.log('📡 systemPrompt generado:\n', systemPrompt);

    // Seleccionar herramientas relevantes para la consulta del usuario
    // Si es una confirmación de modal, no necesitamos seleccionar herramientas de nuevo
    let toolsToSend: Tool[] = [];
    if (!isModalConfirmation && !isModalCancelled) {
        toolsToSend = await intelligentToolSelector(effectivePrompt, userId);
        console.log(`⚙️ Se han seleccionado ${toolsToSend.length} herramientas relevantes para el LLM principal.`);
        
        // Añadir una instrucción al prompt si no se encontraron herramientas relevantes
        if (toolsToSend.length === 0) {
            console.warn("⚠️ No se seleccionaron herramientas relevantes. El LLM principal responderá sin herramientas.");
            systemPrompt += `\n\nINSTRUCCIONES CLAVE: No se encontró ninguna herramienta relevante para la solicitud del usuario. Por favor, responde con honestidad sobre tus capacidades actuales. Si la acción solicitada requiere una herramienta o información específica que no posees o no pudiste obtener, explícaselo al usuario de forma clara y ofrece alternativas o pídeles la información necesaria. Evita afirmar que has realizado una acción si no se ha ejecutado una herramienta.`;
        }
    } else {
        // ⭐ CAMBIO QUIRÚRGICO: Log para confirmación/cancelación sin selección de herramientas ⭐
        console.log(`ℹ️ Es una ${isModalConfirmation ? 'confirmación' : 'cancelación'} de modal, no se seleccionarán nuevas herramientas para el LLM.`);
    }

    try {
        // ⭐ CAMBIO AÑADIDO: askMara ahora recibe el objeto confirmedAction ⭐
        const responseFromMara = await askMara(effectivePrompt, intent, userId, finalHistoryForLLM, systemPrompt, files, toolsToSend, isModalConfirmation, isModalCancelled, confirmedAction);

        // ⭐ LÓGICA DE MANEJO DE RESPUESTA: Decide si enviar un stream o un JSON de acción. ⭐
        if (typeof responseFromMara === 'object' && responseFromMara !== null && 'type' in responseFromMara && responseFromMara.type === 'modal_action') {
            console.log('✅ API: Recibida una acción de modal desde askMara. Enviando JSON al frontend.');
            return NextResponse.json(responseFromMara, { status: 200 });
        } else {
            console.log('✅ API: Recibida una respuesta en stream desde askMara. Enviando stream al frontend.');
            return new NextResponse(responseFromMara as ReadableStream, {
                headers: {
                    'Content-Type': 'text/plain',
                    'Cache-Control': 'no-cache',
                    'Connection': 'keep-alive',
                },
            });
        }
    } catch (err) {
        console.error('❌ Mara API error:', err);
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