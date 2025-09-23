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

    // Lógica para manejar la confirmación del modal
    if (isModalConfirmation && confirmedAction) {
        console.log('ℹ️ Es una confirmación de modal. Saltando la selección de herramientas e yendo directo a la ejecución.');
        const { functionName, arguments: actionArgs } = confirmedAction;

        try {
            const confirmedIntent = {
                intent: 'tool_call',
                model: 'gpt-4o' as const,
                tool: functionName
            };

            const responseFromCiro = await askCiro(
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

    // --- Lógica principal del flujo de conversación ---
    
    // Se elimina la necesidad de procesar y filtrar el historial aquí.
    // Ahora, `generateContextualSummary` se encarga de todo el análisis profundo.
    const { historical: conversationSummary, current: currentQuerySummary } = await generateContextualSummary(history, effectivePrompt);
    
    console.log(`🧠 Análisis del Contexto: [${currentQuerySummary}]`);
    
    // Se fusionan los dos resúmenes en un único mensaje de contexto,
    // pero el resumen de la conversación ahora está dentro de la descripción.
    const finalContextForLLM: ChatMessage = {
        role: 'system',
        content: `
        **Conciencia Interna del Asistente:**
        - Análisis de la intención actual: ${currentQuerySummary}
        - Instrucciones adicionales: Responde de forma precisa y contextual.
        `
    };

    const intent = await detectCiroIntent(effectivePrompt, true);

    if (intent.intent === 'fast_question' || intent.intent === 'tool_call' || intent.intent === 'context_question') {
        console.log(`ℹ️ Intención detectada como '${intent.intent}'. Respondiendo con el flujo principal.`);

        let toolsToSend: Tool[] = [];
        if (intent.intent === 'tool_call') {
            toolsToSend = await intelligentToolSelector(effectivePrompt, userId);
        }

        try {
            const responseFromCiro = await askCiro(
                effectivePrompt,
                intent,
                userId,
                // Se pasa el nuevo mensaje de contexto como un único historial.
                [finalContextForLLM],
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
            console.error('❌ Ciro API error en el flujo principal:', err);
            const errorStream = new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode(`Lo siento, ocurrió un error al procesar tu solicitud: ${err instanceof Error ? err.message : String(err)}`));
                    controller.close();
                }
            });
            return new NextResponse(errorStream, { status: 500 });
        }
    }

    console.log(`⚠️ Intención inesperada: '${intent.intent}'. Respondiendo con un mensaje por defecto.`);
    const fallbackStream = new ReadableStream({
        start(controller) {
            controller.enqueue(new TextEncoder().encode("No estoy seguro de cómo procesar esa solicitud. Por favor, intenta de nuevo con una pregunta o tarea diferente."));
            controller.close();
        }
    });
    return new NextResponse(fallbackStream, { status: 400 });
}