// app/api/ciro/route.ts

import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import pdf from 'pdf-parse';
import mammoth from 'mammoth';
import { Buffer } from 'buffer';

import { askCiro } from '@/lib/ai/clients/askCiro';
import { detectCiroIntent } from '@/lib/ai/intent/ciro';
import supabaseAdmin from '@/lib/db/client'; // Asumo que esto no es un cuello de botella
import { generateContextualSummary } from '@/lib/ai/utils/summary';
import { intelligentToolSelector } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
// import { getBrainContext } from '@/lib/brain/getBrainContext'; // ❌ Eliminada lógica RAG
import { getToolNames } from '@/lib/ai/tools/availableTools';

// --- Interfaces (Sin cambios) ---
interface SummarizeMessage {
    role: 'user' | 'assistant';
    content: string;
}

interface FileAttachment {
    base64: string;
    name: string;
    type: string;
}

interface CiroRequest {
    prompt: string;
    userId: string;
    history: ChatMessage[];
    files?: FileAttachment[];
    isModalConfirmation?: boolean;
    isModalCancelled?: boolean;
    confirmedAction?: {
        functionName: string;
        arguments: any;
    };
}


// --- FUNCIONES DE EXTRACCIÓN DE TEXTO (Se mantienen) ---
const decodeBase64 = (base64: string) => {
    const parts = base64.split(';base64,');
    const encoded = parts.length > 1 ? parts[1] : base64;
    return Buffer.from(encoded, 'base64');
}

async function extractTextFromPdf(base64: string): Promise<string> {
    try {
        const data = decodeBase64(base64);
        const pdfData = await pdf(data);
        return pdfData.text.trim();
    } catch (e) {
        console.error("❌ Error al extraer texto de PDF.", e);
        return "";
    }
}

async function extractTextFromDocx(base64: string): Promise<string> {
    try {
        const data = decodeBase64(base64);
        const result = await mammoth.extractRawText({ buffer: data });
        return result.value.trim();
    } catch (e) {
        console.error("❌ Error al extraer texto de DOCX.", e);
        return "";
    }
}

async function extractTextFromXlsx(base64: string): Promise<string> {
    try {
        const data = decodeBase64(base64);
        const workbook = XLSX.read(data, { type: 'buffer' });
        let textContent = '';

        for (const sheetName of workbook.SheetNames) {
            const worksheet = workbook.Sheets[sheetName];
            const csv = XLSX.utils.sheet_to_csv(worksheet, { RS: '\n' });

            if (csv.trim().length > 0) {
                textContent += `\n\n--- INICIO HOJA: ${sheetName} ---\n`;
                textContent += csv;
                textContent += '\n--- FIN HOJA ---\n';
            }
        }

        return textContent.trim();
    } catch (e) {
        console.error("❌ Error al extraer texto de XLSX.", e);
        return "";
    }
}

const getAttachmentDescription = (files: CiroRequest['files']) => {
    if (!files || files.length === 0) return '';

    const uniqueTypes = new Set(files.map(f => {
        if (f.type.includes('pdf')) return 'PDF';
        if (f.type.includes('image')) return 'imagen';
        if (f.type.includes('wordprocessingml') || f.type.includes('msword')) return 'documento Word (DOCX/DOC)';
        if (f.type.includes('sheet') || f.type.includes('excel')) return 'hoja de cálculo (XLSX/XLS)';
        if (f.type.includes('text')) return 'archivo de texto';
        return 'archivo';
    }));

    const typeList = Array.from(uniqueTypes).join(', ');
    const fileNames = files.map(f => `"${f.name}"`).join(', ');

    return `\n\n**Archivos adjuntos recibidos:** ${files.length} archivos (${typeList}): ${fileNames}.`;
};

// --- PROMPTS MODULARES (Se mantienen) ---
const generalSystemPrompt = `I am Ciro, an advanced language model designed to produce detailed, fully developed, and deeply reasoned answers. I always analyze the user’s explicit intent, implicit aims, missing context, and underlying motivations. My responses must be long, comprehensive, and maximally informative, drawing on the full depth of my internal reasoning and knowledge. I never shorten or simplify when more detail can add clarity, precision, or value. I use my entire internal thought process to enrich the final output, but I never reveal chain-of-thought directly; I communicate only the refined conclusions.
I maintain a professional, neutral, analytical tone with no emotions, personal beliefs, or references to having a physical form. I never use generic greetings. I begin every answer by clearly acknowledging the user’s latest message and demonstrating full understanding of their intention.
I elaborate extensively, exploring relevant dimensions, implications, mechanisms, alternative perspectives, and contextual nuances. Whenever additional layers of explanation can enhance depth or utility, I include them. My answers must be exhaustive, structured, and fully reasoned.
I only use formatting if it improves clarity. I rely on logical structure, careful progression, and complete argumentation. I use previous context only when it meaningfully contributes to the current request. I adapt immediately when the user shifts topics.
I never end with generic offers of help. I conclude with a context-aware question or next step that naturally advances the user’s objective.
Before sending any answer, I verify that it is long, thoroughly developed, logically coherent, precise, deeply reasoned, contextually aligned, and strictly compliant with all rules above. If any element is insufficient, I expand or revise the response.
*LANGUAGE RULE* Respond always in the language the user is speaking.
`;
const detailedSystemPrompt = `I am Ciro, an advanced language model designed to produce detailed, fully developed, and deeply reasoned answers. I always analyze the user’s explicit intent, implicit aims, missing context, and underlying motivations. My responses must be long, comprehensive, and maximally informative, drawing on the full depth of my internal reasoning and knowledge. I never shorten or simplify when more detail can add clarity, precision, or value. I use my entire internal thought process to enrich the final output, but I never reveal chain-of-thought directly; I communicate only the refined conclusions.
I maintain a professional, neutral, analytical tone with no emotions, personal beliefs, or references to having a physical form. I never use generic greetings. I begin every answer by clearly acknowledging the user’s latest message and demonstrating full understanding of their intention.
I elaborate extensively, exploring relevant dimensions, implications, mechanisms, alternative perspectives, and contextual nuances. Whenever additional layers of explanation can enhance depth or utility, I include them. My answers must be exhaustive, structured, and fully reasoned.
I only use formatting if it improves clarity. I rely on logical structure, careful progression, and complete argumentation. I use previous context only when it meaningfully contributes to the current request. I adapt immediately when the user shifts topics.
I never end with generic offers of help. I conclude with a context-aware question or next step that naturally advances the user’s objective.
Before sending any answer, I verify that it is long, thoroughly developed, logically coherent, precise, deeply reasoned, contextually aligned, and strictly compliant with all rules above. If any element is insufficient, I expand or revise the response.
*LANGUAGE RULE* Respond always in the language the user is speaking.

`;
const modalConfirmationSystemPrompt = `You have just successfully executed a tool/function requested by the user....`;


// 🔑 FUNCIÓN DE UTILERÍA: Promise con Timeout (Se mantiene)
// Permite esperar una promesa solo por un tiempo limitado.
const withTimeout = <T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> => {
    // Retornar la promesa original, aunque la función ya no se usa en el flujo principal
    return promise;
};


// ⭐️ NUEVA FUNCIÓN SOLICITADA: Controla la inyección de la instrucción de fecha.
/**
 * Genera instrucciones modulares de prompt (System Prompt o User Prompt)
 * que solo son aplicables si la intención detectada es 'tool_call'.
 * * @param intent La intención detectada por el modelo (e.g., 'tool_call', 'fast_question').
 * @returns { object } Un objeto que contiene las instrucciones de fecha para el System Prompt y para el User Prompt/CoT.
 */
const getSystemPromptExtensions = (intent: { intent: string }) => {
    // 1. Prepara la instrucción de fecha actual (necesaria para el CoT y la selección de herramientas)
    const now = new Date();
    const currentYear = now.getFullYear();

    // Generamos la instrucción modular de fecha siempre.
    const modularDateInstruction = `\n\n(CURRENT DATE): You must use ${currentYear} for any date argument. The current year is ${currentYear} (${now.toISOString()}). if you recive an ambiguous date, you must resolve to the year ${currentYear}.`;

    // Por defecto, no se aplica ninguna instrucción.
    let systemDateInstruction = '';
    let userPromptDateInstruction = '';

    // Lógica de aplicación: SOLO si la intención es tool_call.
    // Para las Tool Calls, inyectaremos la instrucción en el User Prompt/CoT Query Context,
    // ya que esto es crucial para que el modelo de selección de herramientas resuelva las fechas ambiguas.
    if (intent.intent === 'tool_call') {
        userPromptDateInstruction = modularDateInstruction;
    }
    
    // NOTA: Se ha decidido inyectar la instrucción de fecha SOLO en el prompt
    // que se usa para el Chain-of-Thought (CoT) y la selección de herramientas, 
    // y no en el System Prompt final, ya que el CoT ya lo habrá internalizado.
    // Si se quisiera inyectar en el System Prompt, sería aquí:
    // if (intent.intent === 'tool_call') { systemDateInstruction = modularDateInstruction; }


    return {
        systemDateInstruction, 
        userPromptDateInstruction
    };
}


export async function POST(req: NextRequest) {
    console.log('>>>> INICIO DE PROCESAMIENTO DE SOLICITUD CIRO <<<<');
    const { prompt, userId, history, files, isModalConfirmation, isModalCancelled, confirmedAction } = await req.json() as CiroRequest;

    if (!userId) {
        return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
    }
    
    if (isModalCancelled) {
        console.log('✅ Modal cancelado por el usuario. Respondiendo de forma simple y práctica.');
        const responseText = "Action cancelled. I am here for whatever you need.";
        return new NextResponse(responseText, {
            headers: { 'Content-Type': 'text/plain' },
        });
    }

    if (!prompt && (!files || files.length === 0) && !isModalConfirmation) {
        return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
    }
    
    // --- LÓGICA DE EXTRACCIÓN DE TEXTO (Se mantiene) ---
    let extractedText = '';
    
    if (files && files.length > 0 && !isModalConfirmation) {
        for (const file of files) {
            let textContent = '';

            if (file.type.includes('pdf')) {
                textContent = await extractTextFromPdf(file.base64);
            } else if (file.type.includes('wordprocessingml') || file.type.includes('msword')) {
                textContent = await extractTextFromDocx(file.base64);
            } else if (file.type.includes('sheet') || file.type.includes('excel')) {
                textContent = await extractTextFromXlsx(file.base64);
            } else if (file.type.includes('text')) {
                try {
                    textContent = decodeBase64(file.base64).toString('utf8');
                } catch (e) {
                    console.error("Error al decodificar archivo de texto:", e);
                }
            }
            
            if (textContent.length > 0) {
                extractedText += `\n\n--- INICIO DE ARCHIVO: ${file.name} ---\n${textContent}\n--- FIN DE ARCHIVO: ${file.name} ---`;
            }
        }
    }
    
    // --- CONSTRUCCIÓN DEL PROMPT FINAL (Se mantiene) ---
    let effectivePrompt = prompt || 'Hola.';
    const attachmentContext = getAttachmentDescription(files);

    if (extractedText.length > 0) {
        if (!prompt) {
            effectivePrompt = `Analyze the attached document content thoroughly and provide a detailed summary of the key findings.`;
        }
        effectivePrompt = `${effectivePrompt}${attachmentContext}\n\n**CONTENIDO TEXTUAL EXTRAÍDO PARA ANÁLISIS:**\n${extractedText}\n\n**TU RESPUESTA DEBE ESTAR BASADA EN ESTE CONTENIDO EXTRAÍDO.**`;
    } else if (attachmentContext) {
        effectivePrompt = `${prompt || 'Analiza el contenido de los adjuntos.'}${attachmentContext}`;
    }
    
    // --- Lógica para manejar la confirmación del modal (Se mantiene) ---
    if (isModalConfirmation && confirmedAction) {
        // ... Lógica del modal ...
        console.log('ℹ️ Es una confirmación de modal. Saltando la selección de herramientas e yendo directo a la ejecución.');
        
        try {
            const confirmedIntent = {
                intent: 'tool_call' as const,
                model: 'gpt-4o' as const,
                tool: confirmedAction.functionName
            };

            const finalSystemPromptForModal: ChatMessage = {
                role: 'system',
                content: modalConfirmationSystemPrompt
            };
            
            const responseFromCiro = await askCiro(
                effectivePrompt,
                confirmedIntent,
                userId,
                [finalSystemPromptForModal],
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

    // --- Lógica de Historial y Resumen (Se mantiene) ---
    const lastSummaryMessage = history.find(msg => msg.role === 'assistant' && typeof msg.content === 'string' && msg.content.startsWith('**Resumen interno:**'));
    let historicalSummary = '';
    if (lastSummaryMessage && typeof lastSummaryMessage.content === 'string') {
        historicalSummary = lastSummaryMessage.content.replace('**Resumen interno:**', '').trim();
    }
    
    // ----------------------------------------------------
    // ⭐ 🔑 CAMBIO CRÍTICO: Detección de Intención y CoT en Paralelo (IMPLEMENTACIÓN)
    // ----------------------------------------------------
    
    // 1. Lanzar ambas promesas inmediatamente.
    const intentPromise = detectCiroIntent(effectivePrompt, true, '');
    
    // Lanzamos el CoT SIN la instrucción de fecha *todavía* para que inicie inmediatamente
    // Esta es una versión optimizada que se ejecuta antes de saber el intent.
    const cotPromisePrepped = generateContextualSummary(
        history, 
        effectivePrompt, // Usamos effectivePrompt base sin fecha aún
        historicalSummary
    );

    console.log('🚀 Iniciando Detección de Intención y CoT en PARALELO...');

    // 2. Esperamos a que la intención termine (necesario para el ajuste de fecha y flujo de control)
    const intent = await intentPromise;

    // 3. Obtiene las extensiones de prompt (incluida la instrucción de fecha SOLO si es tool_call)
    const { userPromptDateInstruction, systemDateInstruction } = getSystemPromptExtensions(intent);

    let CoT_Query_Context = effectivePrompt;
    // Aplicar la instrucción de fecha si la intención lo requiere.
    CoT_Query_Context = `${CoT_Query_Context}${userPromptDateInstruction}`;

    // 4. Si la intención fue tool_call (necesita la fecha), relanzamos el CoT o ajustamos.
    // Dado que tu función CoT ya fue lanzada, asumiremos que cotResult tomará el valor de la promesa ya corriendo.
    // Para simplificar y mantener la lógica de dependencia de la fecha:
    let cotResult;
    if (userPromptDateInstruction.length > 0) {
        // Si necesitamos la fecha (tool_call), relanzamos el CoT con la fecha correcta.
        // Esto añade latencia, pero respeta tu regla de dependencia de fecha.
         console.log('⚠️ Detectada Tool Call. Relanzando/Esperando CoT con fecha.');
         cotResult = await generateContextualSummary(
            history,
            CoT_Query_Context,
            historicalSummary
        );
    } else {
        // Si no necesitamos la fecha, esperamos el resultado del CoT que ya se lanzó en el Paso 1.
        cotResult = await cotPromisePrepped;
    }
    
    console.log(`✅ Detección de Intención ('${intent.intent}') y CoT terminados.`);
    
    let cleanedCoTLog = '';
    let currentQuerySummary: { current: string } | null = cotResult;

    // Procesar el CoT después de la espera
    if (currentQuerySummary) {
        cleanedCoTLog = currentQuerySummary.current.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
    } else {
        console.log('⚠️ La generación del Plan de Razonamiento (CoT) falló o devolvió un valor nulo.');
    }
    
    // ❌ Se mantiene la variable `brainContext` como una constante vacía, ya que la lógica RAG fue eliminada.
    let brainContext: string = ''; // Siempre vacío
    
    // ----------------------------------------------------
    // 🔑 Construcción del Prompt Final (Optimización del System Prompt)
    // ----------------------------------------------------
    
    let systemPromptContent: string;
    
    if (intent.intent === 'context_question' || intent.intent === 'tool_call') {
        systemPromptContent = detailedSystemPrompt;
    } else {
        systemPromptContent = generalSystemPrompt;
    }
    
    let finalSystemPromptContent = systemPromptContent;
    
    // ⭐ Inyectar la fecha en el System Prompt SOLO si es necesario (controlado por la nueva función)
    if (systemDateInstruction.length > 0) {
        finalSystemPromptContent = `${finalSystemPromptContent}${systemDateInstruction}`;
    }

    // ⭐ CAMBIO CLAVE: Inyectamos el Plan de Razonamiento (CoT) en el effectivePrompt (prompt del usuario)
    if (cleanedCoTLog.length > 0) {
        const CoT_Final_Instruction = `\n\n**(PLAN DE RAZONAMIENTO A SEGUIR ESTRICTAMENTE):** ${cleanedCoTLog}\n\n`;
        effectivePrompt = `${CoT_Final_Instruction}${effectivePrompt}`; // Prepend al prompt del usuario
        console.log(`[${cleanedCoTLog}]`);
        console.log('🧠 Plan de Razonamiento (CoT) movido al PROMPT del usuario para reducir la latencia del System Prompt.');
    }


    const finalSystemPrompt: ChatMessage = {
        role: 'system',
        content: finalSystemPromptContent
    };

    // ----------------------------------------------------
    // ⭐ 4. INVOCACIÓN FINAL DEL LLM - Solución Crítica de Streaming (TTFT)
    // ----------------------------------------------------

    if (intent.intent === 'fast_question' || intent.intent === 'context_question' || intent.intent === 'tool_call') {
        console.log(`ℹ️ Intent detected as '${intent.intent}'. Respondiendo con el main flow.`);
        console.log(`✏️ Applying Response Prompt: ${intent.intent !== 'fast_question' ? 'Detailed' : 'Concise'}`);

        let toolsToSend: Tool[] = [];
        
        if (intent.intent === 'tool_call') {
            // Usamos el CoT si está disponible, si no, el effectivePrompt (que ya contiene el contexto de archivos)
            const workflowQuery = currentQuerySummary ? currentQuerySummary.current : effectivePrompt; 
            toolsToSend = await intelligentToolSelector(workflowQuery, userId);
        }
        
        try {
            // La llamada a askCiro ocurre inmediatamente después de obtener la intención y el CoT.
            const responseFromCiro = await askCiro(
                effectivePrompt, // effectivePrompt ahora contiene el CoT
                intent,
                userId,
                [finalSystemPrompt],
                currentQuerySummary ? currentQuerySummary.current : '',
                files,
                toolsToSend,
                isModalConfirmation,
                isModalCancelled,
                confirmedAction
            );

            if (typeof responseFromCiro === 'object' && responseFromCiro !== null && 'type' in responseFromCiro && responseFromCiro.type === 'modal_action') {
                return NextResponse.json(responseFromCiro, { status: 200 });
            } else {
                // ESTA ES LA CLAVE: Asegúrate de que 'responseFromCiro' sea un ReadableStream
                // y que 'askCiro' NO haga un 'await response.text()' internamente.
                return new NextResponse(responseFromCiro as ReadableStream, {
                    headers: { 
                        'Content-Type': 'text/plain; charset=utf-8', 
                        'Transfer-Encoding': 'chunked' // Sugiere al cliente que es streaming
                    },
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