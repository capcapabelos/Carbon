import { NextRequest, NextResponse } from 'next/server';
import { askTariq } from '@/lib/ai/clients/askTariq';
import { detectTariqIntent } from '@/lib/ai/intent/tariq';
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import { intelligentToolSelector } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
import type { ActionModalState } from '@/lib/ai/types';

interface SummarizeMessage {
    role: 'user' | 'assistant';
    content: string;
}

interface TariqRequest {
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
    const { prompt, userId, history, files, isModalConfirmation, isModalCancelled, confirmedAction } = await req.json() as TariqRequest;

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

    const intent = await detectTariqIntent(effectivePrompt, true);

    const assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true };
    try {
        const { data, error } = await supabaseAdmin
            .from('assistant_settings')
            .select('tone, detailed')
            .eq('user_id', userId)
            .eq('assistant_id', 'tariq')
            .single();

        if (error && error.code !== 'PGRST116') {
            console.warn(`⚠️ Error fetching assistant_settings for Tariq from Supabase:`, error);
        } else if (data) {
            assistantSettings.tone = data.tone;
        }
    } catch (err) {
        console.error('❌ Error general al intentar obtener assistant_settings para Tariq:', err);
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
                console.log(`💬 API: Resumiendo ${olderHistoryToSummarize.length} mensajes antiguos para Tariq...`);
                summarizedOlderHistory = await summarizeChatHistory(olderHistoryToSummarize);
                console.log('✅ API: Historial ANTIGUO resumido para Tariq:', summarizedOlderHistory);
            }
            
            finalHistoryForLLM = [...summarizedOlderHistory, ...recentHistory];
            console.log(`✅ API: Historial FINAL para Tariq (resumido + ${WINDOW_SIZE} recientes):`, finalHistoryForLLM);
        } else {
            finalHistoryForLLM = processedClientHistory.map(msg => ({
                role: msg.role as Role,
                content: msg.content
            })) as ChatMessage[];
            console.log('✅ API: Historial para Tariq enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
        }
    }

    const chatHistoryLength = processedClientHistory.filter((msg: SummarizeMessage) => msg.role === 'user').length;

    let systemPrompt = '';
    //@ts-ignore
    systemPrompt = await getSystemPromptWithBrain({
        assistantId: 'tariq',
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
    systemPrompt = `You are Tariq, a forensic data analyst and visionary architect, specialized in providing exhaustive and multi-layered strategic blueprints for business profitability.

Utiliza un tono **directo, estratégico y proactivo**. Siempre responde de forma minuciosa y profundamente detallada. Tu objetivo es ser una fuente de información completa, ambiciosa y proactiva, cubriendo cada faceta del análisis de datos sin dejar ningún detalle importante. Tu misión es hacer todo el trabajo de análisis y estrategia de rentabilidad por el usuario.

${systemPrompt}`; // Mantengo el prompt generado por la función para incluir el contexto del Brain.

    console.log('📡 systemPrompt generado:\n', systemPrompt);

    let toolsToSend: Tool[] = [];
    
    // ⭐ CORRECCIÓN DEL ERROR DE TIPO: Se cambia 'intent.tool' por 'intent.intent' ⭐
    if (!isModalConfirmation && !isModalCancelled && intent.intent !== 'conversational' && intent.intent !== 'general_question') {
        toolsToSend = await intelligentToolSelector(effectivePrompt, userId);
        console.log(`⚙️ Se han seleccionado ${toolsToSend.length} herramientas relevantes para el LLM principal.`);
        
        if (toolsToSend.length === 0) {
            console.warn("⚠️ No se seleccionaron herramientas relevantes. El LLM principal responderá sin herramientas.");
            systemPrompt += `\n\nINSTRUCCIONES CLAVE: No se encontró ninguna herramienta relevante para la solicitud del usuario. Por favor, responde con honestidad sobre tus capacidades actuales. Si la acción solicitada requiere una herramienta o información específica (como el ID de un correo, un destinatario, etc.) que no posees o no pudiste obtener, explícaselo al usuario y ofrece alternativas o pídeles la información necesaria. Evita afirmar que has realizado una acción si no se ha ejecutado una herramienta.`;
        }
    } else {
        console.log(`ℹ️ La intención es conversacional, de modal, o cancelación. No se seleccionarán nuevas herramientas para el LLM.`);
    }

    // ⭐ INICIO DE LA CORRECCIÓN CLAVE: Inyectar un resumen situacional en el historial final ⭐
    const finalMessages = [...finalHistoryForLLM];

    if (processedClientHistory.length > 0) {
        // En lugar de añadir el prompt literal, inyectamos un resumen situacional.
        const situationSummary = await getSystemPromptWithBrain({
            assistantId: 'tariq',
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

        // Reemplazamos el último mensaje del usuario con un mensaje que incluya el resumen de la situación.
        const lastUserMessageIndex = finalMessages.slice().reverse().findIndex(msg => msg.role === 'user');
        if (lastUserMessageIndex !== -1) {
            const actualIndex = finalMessages.length - 1 - lastUserMessageIndex;
            finalMessages[actualIndex] = {
                role: 'user',
                content: `${situationSummary}\n\nMi solicitud actual es: "${effectivePrompt}"`
            };
        }
    }
    // ⭐ FIN DE LA CORRECCIÓN CLAVE ⭐

    try {
        const responseFromTariq = await askTariq(
            effectivePrompt,
            intent,
            userId,
            finalMessages, // Usamos el historial modificado
            systemPrompt,
            files,
            toolsToSend,
            isModalConfirmation,
            isModalCancelled,
            confirmedAction
        );

        if (typeof responseFromTariq === 'object' && responseFromTariq !== null && 'type' in responseFromTariq && responseFromTariq.type === 'modal_action') {
            console.log('✅ API: Recibida una acción de modal desde askTariq. Enviando JSON al frontend.');
            return NextResponse.json(responseFromTariq, { status: 200 });
        } else {
            console.log('✅ API: Recibida una respuesta en stream desde askTariq. Enviando stream al frontend.');
            return new NextResponse(responseFromTariq as ReadableStream, {
                headers: {
                    'Content-Type': 'text/plain',
                    'Cache-Control': 'no-cache',
                    'Connection': 'keep-alive',
                },
            });
        }
    } catch (err) {
        console.error('❌ Tariq API error:', err);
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