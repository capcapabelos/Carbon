import { NextRequest, NextResponse } from 'next/server';
import { askCiro } from '@/lib/ai/clients/askCiro';
import { detectCiroIntent } from '@/lib/ai/intent/ciro';
import supabaseAdmin from '@/lib/db/client';
import { generateContextualSummary } from '@/lib/ai/utils/summary';
import { intelligentToolSelector } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
import { getBrainContext } from '@/lib/brain/getBrainContext';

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

// ----------------------------------------------------
// ⭐ LÓGICA DE PROMPTS MODULARES
// ----------------------------------------------------
const generalSystemPrompt = `Se preciso, útil y entusiasta. se eficiente, profundiza en los temas no te conformes con un conocimiento superficial, usa encabezados, listas, negritas, y cualquier tipo de formato que ayude a estructurar el texto de manera que sea facil de leer y asimilar pero no abuses de ellos usalos elegantemente. Al final de tu respuesta, formula una única pregunta de seguimiento que sea eficiente, natural y específica, y que no esté encabezada.`;

const detailedSystemPrompt = `
Se preciso con la informacion que das, toma la iniciativa proponiendo opciones o próximos pasos cuando sea útil, pero **no inventes hechos**: si falta información, pide aclaración. Mantén un tono profesional y entusiasta asegurate de visualizar conceptos, se útil y preciso con la informacion que redactas, elabora resultados elaborados y exhaustivos, se eficiente, profundiza en los temas no te conformes con un conocimiento superficial, usa encabezados, listas, negritas, y cualquier tipo de formato que ayude a estructurar el texto de manera que sea facil de leer y asimilar pero no abuses de ellos usalos elegantemente. Hacia el final de tu respuesta orientate a resumir/sacar una conclusion sobre los puntos clave de la informacion que has ofrecido buscando a aportar una recomendacion final de alto valor basada en el analisis. además al final de cada respuesta analiza si puedes acabar formulando una única pregunta de seguimiento que no debe estar encabezada, la pregunta debe: Ofrecer un servicio inmediato al usurio con respecto al tema, Ser extremadamente útil para el usurio, aportar valor directo a la conversacion, Estar relacionada con el tema. Servir para ofrecer valor directo, aclarar, profundizar o avanzar la conversación. Ser eficiente, natural y específica, la pregunta puede proponer un servicio que sea realizable por el asistente y que aporte un gran valor al usurio . la pregunta no debe ser genérica.
`;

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
            console.log('❌ Ciro API error al ejecutar la acción confirmada:', err);
            return new NextResponse(`Lo siento, ocurrió un error al procesar la acción confirmada: ${err instanceof Error ? err.message : String(err)}`, {
                status: 500
            });
        }
    }

    // --- Lógica principal del flujo de conversación ---
    
    // ----------------------------------------------------
    // ⭐ CORRECCIÓN Y GESTIÓN ITERATIVA DEL HISTORIAL
    // ----------------------------------------------------
    const lastSummaryMessage = history.find(msg => msg.role === 'assistant' && typeof msg.content === 'string' && msg.content.startsWith('**Resumen interno:**'));

    let historicalSummary = '';
    if (lastSummaryMessage && typeof lastSummaryMessage.content === 'string') {
        historicalSummary = lastSummaryMessage.content.replace('**Resumen interno:**', '').trim();
    }

    const { current: currentQuerySummary } = await generateContextualSummary(history, effectivePrompt, historicalSummary);
    
    console.log(`🧠 Análisis del Contexto: [${currentQuerySummary}]`);
    
    let systemPromptContent: string;
    const intent = await detectCiroIntent(effectivePrompt, true);
    
    // ⭐ Lógica para usar el prompt modular
    if (intent.intent === 'fast_question') {
        systemPromptContent = generalSystemPrompt;
    } else {
        systemPromptContent = detailedSystemPrompt;
    }
    
    // Lógica para añadir contexto del "brain" solo si la intención es "context_question"
    if (intent.intent === 'context_question') {
        const brainContext = await getBrainContext({
            userId,
            assistantId: 'ciro',
            prompt: effectivePrompt,
            history
        });
        const brainInstruction = `\n\n Utiliza la información del contexto adicional solo si es relevante y valiosa para responder a la pregunta del usuario. Si la información no tiene relacion aparente, ignórala y no la menciones en tu respuesta.`;
        systemPromptContent = `${systemPromptContent}\n\n${brainContext}${brainInstruction}`;
        console.log('🧠 Contexto del Brain y su instrucción añadidos al prompt del sistema.');
    }

    const finalSystemPrompt: ChatMessage = {
        role: 'system',
        content: systemPromptContent
    };

    if (intent.intent === 'fast_question' || intent.intent === 'context_question' || intent.intent === 'tool_call') {
        console.log(`ℹ️ Intención detectada como '${intent.intent}'. Respondiendo con el flujo principal.`);
        console.log(`✏️ Aplicando prompt de respuesta: ${intent.intent === 'fast_question' ? 'Conciso' : 'Detallado'}`);

        let toolsToSend: Tool[] = [];
       if (intent.intent === 'tool_call') {
    toolsToSend = await intelligentToolSelector(currentQuerySummary, userId); // <-- Nuevo flujo de datos
}
        
        try {
            const responseFromCiro = await askCiro(
                effectivePrompt,
                intent,
                userId,
                [finalSystemPrompt],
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
            console.log('❌ Ciro API error en el flujo principal:', err);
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