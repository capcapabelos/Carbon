import { NextRequest, NextResponse } from 'next/server';
import { askCiro } from '@/lib/ai/clients/askCiro';
import { detectCiroIntent } from '@/lib/ai/intent/ciro';
import supabaseAdmin from '@/lib/db/client';
import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { generateContextualSummary } from '@/lib/ai/utils/summary';
import { intelligentToolSelector } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';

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

    if (isModalCancelled) {
        console.log('✅ Modal cancelado por el usuario. Respondiendo de forma simple y práctica.');
        const responseText = "Entendido. He cancelado la acción. Estoy aquí para lo que necesites.";
        return new NextResponse(responseText, {
            headers: { 'Content-Type': 'text/plain' },
        });
    }

    if (!prompt && (!files || files.length === 0) && !isModalConfirmation) {
        return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
    }

    let effectivePrompt = prompt || (files && files.length > 0 ? `Analiza los ${files.length} adjuntos.` : 'Hola.');

    // --- CORRECCIÓN QUIRÚRGICA: Lógica para manejar la confirmación del modal ---
    if (isModalConfirmation && confirmedAction) {
        console.log('ℹ️ Es una confirmación de modal. Saltando la selección de herramientas e yendo directo a la ejecución.');
        const { functionName, arguments: actionArgs } = confirmedAction;

        try {
            console.log(`➡️ Intentando ejecutar la función: ${functionName} con argumentos:`, actionArgs);
            const responseFromCiro = await askCiro(
                effectivePrompt, // El prompt se mantiene para generar el mensaje de éxito
                { intent: 'tool_call' }, // Forzamos la intención a tool_call para que askCiro sepa que debe ejecutar una herramienta
                userId,
                [], // No se necesita historial extra aquí
                'Confirmación de acción de herramienta',
                files,
                [], // La lista de herramientas ahora está vacía para evitar la re-selección
                true, // Se mantiene la bandera para la lógica interna de askCiro
                isModalCancelled,
                confirmedAction // Pasamos la acción confirmada
            );

            if (typeof responseFromCiro === 'object' && responseFromCiro !== null && 'type' in responseFromCiro && responseFromCiro.type === 'modal_action') {
                return NextResponse.json(responseFromCiro, { status: 200 });
            } else {
                return new NextResponse(responseFromCiro as ReadableStream, {
                    headers: { 'Content-Type': 'text/plain' },
                });
            }
        } catch (err) {
            console.error('❌ Ciro API error al ejecutar la acción confirmada:', err);
            return new NextResponse(`Lo siento, ocurrió un error al procesar la acción confirmada: ${err instanceof Error ? err.message : String(err)}`, {
                status: 500
            });
        }
    }
    // --- FIN DE LA CORRECCIÓN ---

    // --- El resto del código se mantiene para el flujo normal de peticiones ---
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

    const intent = await detectCiroIntent(effectivePrompt, true);

    if (intent.intent === 'fast_question' || intent.intent === 'tool_call' || intent.intent === 'content_generation' || intent.intent === 'context_question') {
        console.log(`ℹ️ Intención detectada como '${intent.intent}'. Respondiendo de forma rápida.`);

        let toolsToSend: Tool[] = [];
        if (intent.intent === 'tool_call' || intent.intent === 'content_generation') {
            toolsToSend = await intelligentToolSelector(effectivePrompt, userId);
        }

        try {
            const responseFromCiro = await askCiro(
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

            if (typeof responseFromCiro === 'object' && responseFromCiro !== null && 'type' in responseFromCiro && responseFromCiro.type === 'modal_action') {
                return NextResponse.json(responseFromCiro, { status: 200 });
            } else {
                return new NextResponse(responseFromCiro as ReadableStream, {
                    headers: { 'Content-Type': 'text/plain' },
                });
            }
        } catch (err) {
            console.error('❌ Ciro API error en Fast-Path:', err);
            const errorStream = new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode(`Lo siento, ocurrió un error al procesar tu solicitud: ${err instanceof Error ? err.message : String(err)}`));
                    controller.close();
                }
            });
            return new NextResponse(errorStream, { status: 500 });
        }
    }

    console.log(`🧠 Intención detectada como '${intent.intent}'. Iniciando flujo de contexto.`)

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

    const chatHistoryLength = processedClientHistory.filter((msg: SummarizeMessage) => msg.role === 'user').length;

    const brainPromiseResult = await getSystemPromptWithBrain({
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

    const toolsToSend: Tool[] = [];
    const situationSummary = brainPromiseResult;
    const finalUserPrompt = situationSummary;

    console.log(`✅ API: El prompt literal del usuario "${effectivePrompt}" ha sido reemplazado por un resumen situacional.`);

    try {
        const responseFromCiro = await askCiro(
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