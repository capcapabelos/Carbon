// api/thalia/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askThalia } from '@/lib/ai/clients/askThalia';
import { detectThaliaIntent } from '@/lib/ai/intent/thalia';
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { generateContextualSummary } from '@/lib/ai/utils/summary'; // ⭐ IMPORTACIÓN DE LA FUNCIÓN CENTRALIZADA
import { intelligentToolSelector } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
import type { ActionModalState } from '@/lib/ai/types';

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

export async function POST(req: NextRequest) {
    const { prompt, userId, history, files, isModalConfirmation, isModalCancelled, confirmedAction } = await req.json() as ThaliaRequest;

    if (!userId) {
        return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
    }

    // --- INICIO DE LA MEJORA ---
    // Manejar la cancelación de forma rápida y concisa, sin embeddings ni búsqueda de tools.
    if (isModalCancelled) {
        console.log('✅ Modal cancelado por el usuario. Respondiendo de forma simple y práctica.');
        
        const responseText = "Entendido. He cancelado la acción. Estoy aquí para lo que necesites.";
        const responseStream = new ReadableStream({
            start(controller) {
                controller.enqueue(new TextEncoder().encode(responseText));
                controller.close();
            }
        });
        
        return new NextResponse(responseStream, {
            headers: { 'Content-Type': 'text/plain' },
        });
    }
    // --- FIN DE LA MEJORA ---

    if (!prompt && (!files || files.length === 0) && !isModalConfirmation) {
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
    
    // El resumen contextual se mantiene como primer paso, ahora llamando a la función centralizada.
    const { historical: conversationSummary, current: currentQuerySummary } = await generateContextualSummary(processedClientHistory, effectivePrompt);
    console.log('✅ Resumen contextual generado - Histórico:', conversationSummary);
    console.log('✅ Resumen contextual generado - Actual:', currentQuerySummary);

    const finalHistoryForLLM: ChatMessage[] = [];
    if (conversationSummary.length > 0) {
        finalHistoryForLLM.push({
            role: 'assistant',
            content: `Conciencia Interna: Resumen del historial de la conversación: ${conversationSummary}.`
        });
    }

    const intent = await detectThaliaIntent(effectivePrompt, true);
    
    // --- LÓGICA DE FAST-PATH E INTENCIONES SIMPLES ---
    // Las intenciones de acción y las preguntas rápidas usan el fast-path.
    if (intent.intent === 'fast_question' || intent.intent === 'tool_call' || intent.intent === 'content_generation' || isModalConfirmation) {
        console.log(`ℹ️ Intención detectada como '${intent.intent}'. Respondiendo de forma rápida.`);
        
        let toolsToSend: Tool[] = [];
        if (intent.intent === 'tool_call' || intent.intent === 'content_generation') {
            toolsToSend = await intelligentToolSelector(effectivePrompt, userId);
        }

        try {
            const responseFromThalia = await askThalia(
                effectivePrompt,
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
    
    // --- NUEVA LÓGICA DE FLUJO "CONTEXTO RÁPIDO" PARA context_question ---
    // Esta es la parte que has solicitado. Se activa para cualquier intención que no sea del fast-path.
    console.log(`🧠 Intención detectada como '${intent.intent}'. Iniciando flujo de contexto.`)
    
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
    
    // ⭐ Implementación del flujo de "contexto rápido"
    // Solo se llama a getSystemPromptWithBrain. No se ejecuta el selector de herramientas en paralelo aquí.
    const brainPromiseResult = await getSystemPromptWithBrain({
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
    });
    
    const toolsToSend: Tool[] = [];
    const situationSummary = brainPromiseResult;
    const finalUserPrompt = situationSummary;

    console.log(`✅ API: El prompt literal del usuario "${effectivePrompt}" ha sido reemplazado por un resumen situacional.`);
    
    try {
        const responseFromThalia = await askThalia(
            finalUserPrompt,
            intent,
            userId,
            finalHistoryForLLM,
            currentQuerySummary,
            files,
            toolsToSend, // No se envían herramientas en este flujo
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