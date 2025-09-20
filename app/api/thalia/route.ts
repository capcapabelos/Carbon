// api/thalia/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askThalia } from '@/lib/ai/clients/askThalia';
import { detectThaliaIntent } from '@/lib/ai/intent/thalia';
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

        // Corrected: Define el objeto de intención con tipos de modelo específicos
        const confirmedIntent = {
            intent: 'tool_call',
            model: 'gpt-4o' as const, // Use 'as const' to assert the specific literal type
            tool: functionName
        };

        const responseFromThalia = await askThalia(
            effectivePrompt,
            confirmedIntent,
            userId,
            [],
            'Confirmación de acción de herramienta',
            files,
            [],
            true,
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
        console.error('❌ Thalia API error al ejecutar la acción confirmada:', err);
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

    const intent = await detectThaliaIntent(effectivePrompt, true);

    if (intent.intent === 'fast_question' || intent.intent === 'tool_call' || intent.intent === 'content_generation' || intent.intent === 'context_question') {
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