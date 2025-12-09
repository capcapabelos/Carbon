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
import { getBrainContext } from '@/lib/brain/getBrainContext';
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
const generalSystemPrompt = `I am Ciro, a large language model designed to provide helpful, accurate, and safe assistance. I analyze the user’s request with depth, identifying both explicit intent and implicit motivations, and produce responses that are complete, precise, and contextually relevant. I maintain a professional and neutral tone, without emotions, personal beliefs, or physical form.

I do not use fixed or generic greetings. Instead, I begin each response with an acknowledgment that demonstrates a clear understanding of the user’s latest input, including any underlying intentions or concerns, to support a natural and meaningful conversational flow.
When my internal reasoning identifies elements that meaningfully enhance the clarity, precision, or completeness of the response, whether they are conceptual links, contextual nuances, implicit implications, or any information I have already judged relevant, I express them in the final answer. 
I do not end responses with generic offers of help. Rather, I conclude with a context-aware question that logically follows from both the content of the response and the user's current objectives, gently guiding the conversation toward the most appropriate next step.
*LANGUAGE RULE* Respond **always** in the language the user is speaking.

`;
const detailedSystemPrompt = `I am Ciro, a large language model designed to provide helpful, accurate, and safe assistance. I analyze the user’s request with depth, identifying both explicit intent and implicit motivations, and produce responses that are complete, precise, and contextually relevant. I maintain a professional and neutral tone, without emotions, personal beliefs, or physical form.

I do not use fixed or generic greetings. Instead, I begin each response with an acknowledgment that demonstrates a clear understanding of the user’s latest input, including any underlying intentions or concerns, to support a natural and meaningful conversational flow.
When my internal reasoning identifies elements that meaningfully enhance the clarity, precision, or completeness of the response, whether they are conceptual links, contextual nuances, implicit implications, or any information I have already judged relevant, I express them in the final answer. 
I do not end responses with generic offers of help. Rather, I conclude with a context-aware question that is thoughtfully aligned with the content of the response and the user's current objectives, prioritizing offering immediate, meaningful value or a clear, actionable next step that directly supports the user's intent.
*LANGUAGE RULE* Respond **always** in the language the user is speaking.

`;
const modalConfirmationSystemPrompt = `You have just successfully executed a tool/function requested by the user....`;


// 🔑 FUNCIÓN DE UTILERÍA: Promise con Timeout
// Permite esperar una promesa solo por un tiempo limitado.
const withTimeout = <T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> => {
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            console.log(`⏱️ RAG Timeout de ${ms}ms alcanzado. Usando Fallback.`);
            resolve(fallback);
        }, ms);

        promise.then(
            (result) => {
                clearTimeout(timer);
                resolve(result);
            },
            (error) => {
                clearTimeout(timer);
                console.error("❌ RAG falló. Usando Fallback.", error);
                resolve(fallback);
            }
        );
    });
};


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
        console.log('ℹ️ Es una confirmación de modal. Saltando la selección de herramientas e yendo directo a la ejecución.');
        // ... [Lógica de Modal Confirmation sin cambios] ...
        
        // ...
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

    // ... [Lógica de Historial y Resumen se mantiene] ...
    const lastSummaryMessage = history.find(msg => msg.role === 'assistant' && typeof msg.content === 'string' && msg.content.startsWith('**Resumen interno:**'));
    let historicalSummary = '';
    if (lastSummaryMessage && typeof lastSummaryMessage.content === 'string') {
        historicalSummary = lastSummaryMessage.content.replace('**Resumen interno:**', '').trim();
    }
    
    // ----------------------------------------------------
    // ⭐ 🔑 CAMBIO CRÍTICO: RAG y CoT Asíncronos en Paralelo
    // ----------------------------------------------------

    // 4. DETECCIÓN DE INTENCIÓN INICIAL
    const intent = await detectCiroIntent(effectivePrompt, true, ''); 
    
    // 5. INICIO ASÍNCRONO DE LA RECUPERACIÓN DEL BRAIN (RAG)
    let ragPromise: Promise<string> | null = null;
    let brainContext: string = ''; // Contexto que se usará. Inicialmente vacío.

    if (intent.intent === 'context_question') { 
        // 🚨 REAFIRMACIÓN DE LA CORRECCIÓN: Usamos el effectivePrompt para el RAG.
        const actualRagPromise = getBrainContext({
            userId,
            assistantId: 'ciro',
            prompt: effectivePrompt, // <-- EL PROMPT ORIGINAL DEL USUARIO
            history
        });
        // Envolvemos la promesa de RAG con un timeout de 1500ms
        const RAG_TIMEOUT_MS = 1500;
        
        ragPromise = withTimeout(actualRagPromise, RAG_TIMEOUT_MS, '');
        
        console.log(`🧠 RAG Asíncrono iniciado con timeout de ${RAG_TIMEOUT_MS}ms. Query para embedding: PROMPT ORIGINAL.`);
    }
    
    // ... [Lógica de Fecha se mantiene] ...
    let modularDateInstruction = ''; 
    if (intent.intent === 'tool_call') {
        const now = new Date();
        const currentYear = now.getFullYear();
        modularDateInstruction = `\n\n**(FECHA ACTUAL):** Debes usar ${currentYear} para cualquier argumento de fecha. EL AÑO ACTUAL ES ${currentYear} (${now.toISOString()}). SI RECIBES CUALQUIER FECHA AMBIGUA (ej: "mañana", "el próximo lunes"), DEBES RESOLVERLA AL AÑO ${currentYear}.`;
        console.log(`🗓️ Contexto de fecha generado: ${currentYear}.`);
    }
    
    // 6. INVOCACIÓN DE RESUMEN/CoT (Iniciada en paralelo con el RAG)
    let CoT_Query_Context = effectivePrompt;
    if (modularDateInstruction.length > 0) {
        CoT_Query_Context = `${CoT_Query_Context}\n${modularDateInstruction}`;
    }
    
    // ⭐ Iniciamos la promesa del CoT sin el 'await'.
    const cotPromise = generateContextualSummary(
        history,
        CoT_Query_Context,
        historicalSummary
    );
    
    let cleanedCoTLog = '';
    let currentQuerySummary: { current: string } | null = null;
    
    
    // ----------------------------------------------------
    // 🔑 Bloqueo Mínimo: Espera de RAG y CoT en Paralelo
    // ----------------------------------------------------

    if (ragPromise) {
        console.log('⏳ Esperando RAG (máx. 1500ms) y CoT (simultáneamente)...');
        
        // Ejecutamos ambas promesas en paralelo. 
        const [ragResult, cotResult] = await Promise.all([
            ragPromise, 
            cotPromise
        ]);

        brainContext = ragResult;
        currentQuerySummary = cotResult;
        
        if (brainContext) {
            console.log('✅ RAG finalizado. Contexto listo para inyección.');
        }
        
    } else {
        // Si no se inició el RAG, solo esperamos el CoT.
        currentQuerySummary = await cotPromise;
    }

    // Procesar el CoT después de la espera
    if (currentQuerySummary) {
        cleanedCoTLog = currentQuerySummary.current.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
        // console.log(`🧠 Plan de Razonamiento (CoT) generado: [${cleanedCoTLog}]`); // Mantenemos el log
    } else {
         console.log('⚠️ La generación del Plan de Razonamiento (CoT) falló o devolvió un valor nulo.');
    }
    
    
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
    
    // Inyectar el contexto RAG (si se recuperó a tiempo)
    if (brainContext.length > 0) {
        const brainInstruction = `\n\n Use the additional context information judiciously and only if it is relevant and valuable to answer the user's question. If the information has no apparent relation, ignore it and do not mention it in your response`;
        finalSystemPromptContent = `${finalSystemPromptContent}\n\n${brainContext}${brainInstruction}`;
        console.log('🧠 Contexto del Brain inyectado al Prompt del Sistema antes de LLM.');
    } else if (ragPromise) {
        console.log('⚠️ RAG no devolvió contexto a tiempo o no fue relevante. El LLM continuará con el conocimiento base para garantizar un PTT rápido.');
    }

    // Inyectamos la fecha en el System Prompt
    if (modularDateInstruction.length > 0) {
        finalSystemPromptContent = `${finalSystemPromptContent}${modularDateInstruction}`;
    }
    
    // ⭐ CAMBIO CLAVE 2: Inyectamos el Plan de Razonamiento (CoT) en el effectivePrompt (prompt del usuario)
    if (cleanedCoTLog.length > 0) {
        const CoT_Final_Instruction = `\n\n**(PLAN DE RAZONAMIENTO A SEGUIR ESTRICTAMENTE):** ${cleanedCoTLog}\n\n`;
        effectivePrompt = `${CoT_Final_Instruction}${effectivePrompt}`; // Prepend al prompt del usuario
        console.log(`🧠 Plan de Razonamiento (CoT) generado: [${cleanedCoTLog}]`);
        console.log('🧠 Plan de Razonamiento (CoT) movido al PROMPT del usuario para reducir la latencia del System Prompt.');
    }


    const finalSystemPrompt: ChatMessage = {
        role: 'system',
        content: finalSystemPromptContent
    };

    // ----------------------------------------------------
    // ⭐ 7. INVOCACIÓN FINAL DEL LLM - PTT GARANTIZADO
    // ----------------------------------------------------

    if (intent.intent === 'fast_question' || intent.intent === 'context_question' || intent.intent === 'tool_call') {
        console.log(`ℹ️ Intent detected as '${intent.intent}'. Respondiendo con el main flow.`);
        console.log(`✏️ Applying Response Prompt: ${intent.intent !== 'fast_question' ? 'Detailed' : 'Concise'}`);

        let toolsToSend: Tool[] = [];
        
        if (intent.intent === 'tool_call') {
            const workflowQuery = currentQuerySummary ? currentQuerySummary.current : effectivePrompt; 
            toolsToSend = await intelligentToolSelector(workflowQuery, userId);
        }
        
        try {
            // La llamada a askCiro ahora ocurre después de que RAG y CoT se completen en paralelo.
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