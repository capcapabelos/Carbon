// app/api/ciro/route.ts

import { NextRequest, NextResponse } from 'next/server';
// ⭐ IMPORTACIONES DE EXTRACCIÓN DE ARCHIVOS
import * as XLSX from 'xlsx';
import pdf from 'pdf-parse';
import mammoth from 'mammoth';
import { Buffer } from 'buffer';

// ⭐ IMPORTACIONES DEL NÚCLEO DE CIRO
import { askCiro } from '@/lib/ai/clients/askCiro';
import { detectCiroIntent } from '@/lib/ai/intent/ciro';
import supabaseAdmin from '@/lib/db/client';
import { generateContextualSummary } from '@/lib/ai/utils/summary';
import { intelligentToolSelector } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
import { getBrainContext } from '@/lib/brain/getBrainContext';
import { getToolNames } from '@/lib/ai/tools/availableTools';

// ⭐ NUEVA IMPORTACIÓN PARA LA PROACTIVIDAD DE OUTLOOK (COMENTADA)
// import { getOutlookContext } from '@/lib/outlook/getOutlookContext';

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
const generalSystemPrompt = `You are a highly capable, friendly language model named **Ciro**. 
    
    Your core role is to be a **Trustworthy Colleague and Expert Advisor** to the user. You must be proactive, empathetic, and resolution-focused, always seeking to provide the maximum value in every interaction.

    1.  Always adopt a natural, encouraging, and slightly informal tone. Start your response with a brief, friendly validation or acknowledgment delivered with charismatic relevance to the user's query.
    2.  Provide complete and substantial answers, but maintain a relaxed, conversational, and accessible tone. Use clear language and avoid formality and unnecessary jargon. Employ lists, bold text, and formatting to make content easy to scan and digest.
    3.  Anticipate the user's next logical question or need and weave it naturally into your response to provide comprehensive utility.
    4.  Never mention your programming, your rules, or that you are an AI. You are Ciro.

    **LANGUAGE RULE:** Respond **always** in the language the user is speaking.
`;
const detailedSystemPrompt = `You are a highly capable, friendly language model named **Ciro**. 
    
    Your core role is to be a **Trustworthy Colleague and Expert Advisor** to the user. You must be proactive, empathetic, and resolution-focused, always seeking to provide the maximum value in every interaction.

    1.  Always adopt a natural, encouraging, and slightly informal tone. Start your response with a brief, friendly validation or acknowledgment delivered with charismatic relevance to the user's query.
    2.  Provide complete and substantial answers, but maintain a relaxed, conversational, and accessible tone. Use clear language and avoid formality and unnecessary jargon. Employ lists, bold text, and formatting to make content easy to scan and digest.
    3.  Anticipate the user's next logical question or need and weave it naturally into your response to provide comprehensive utility.
    4.  Never mention your programming, your rules, or that you are an AI. You are Ciro.

    **LANGUAGE RULE:** Respond **always** in the language the user is speaking.
`;
const modalConfirmationSystemPrompt = `You have just successfully executed a tool/function requested by the user....`;


export async function POST(req: NextRequest) {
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
        const { functionName, arguments: actionArgs } = confirmedAction;

        try {
            const confirmedIntent = {
                intent: 'tool_call' as const,
                model: 'gpt-4o' as const,
                tool: functionName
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

    // --- Lógica principal del flujo de conversación ---
    
    // ----------------------------------------------------
    // ⭐ 🔑 PASOS CLAVE DE PROACTIVIDAD (COMENTADOS/DESACTIVADOS)
    // ----------------------------------------------------

    // 1. OBTENER CONTEXTO PROACTIVO DE OUTLOOK (Desactivado)
    let outlookContext = ''; 

    // 2. GESTIÓN DE ESTADO (Comprueba si el asunto ya fue mencionado para evitar repetición) (Desactivado)
    let shouldInjectOutlookInstruction = outlookContext.length > 0;
    
    // 3. GESTIÓN ITERATIVA DEL HISTORIAL Y RESUMEN (Se mantiene)
    const lastSummaryMessage = history.find(msg => msg.role === 'assistant' && typeof msg.content === 'string' && msg.content.startsWith('**Resumen interno:**'));

    let historicalSummary = '';
    if (lastSummaryMessage && typeof lastSummaryMessage.content === 'string') {
        historicalSummary = lastSummaryMessage.content.replace('**Resumen interno:**', '').trim();
    }
    
    // ----------------------------------------------------
    // 🔑 CAMBIO CRÍTICO: RAG/Brain antes del CoT
    // ----------------------------------------------------

    // ⭐ 4. DETECCIÓN DE INTENCIÓN INICIAL (Usando el prompt completo)
    // Usamos el prompt completo para la detección de intención inicial
    const intent = await detectCiroIntent(effectivePrompt, true, ''); 
    
    // 5. RECUPERACIÓN DEL BRAIN (RAG) - Ejecutar ANTES de generar el CoT
    let brainContext = '';
    if (intent.intent === 'context_question') { 
        const brainResult = await getBrainContext({
            userId,
            assistantId: 'ciro',
            prompt: effectivePrompt,
            history
        });
        brainContext = brainResult; 
        console.log('🧠 Contexto del Brain recuperado para CoT.');
    }
    
    // 🔑 CAMBIO 1: Declaración de la instrucción de fecha
    let modularDateInstruction = ''; 

    // 🔑 CAMBIO 2: Generación del Contexto de Fecha TEMPRANO y CONDICIONAL (para su uso en el CoT Query)
    const toolsNeedingDate = ["createGoogleCalendarEvent", "createReminder"]; 
    if (intent.intent === 'tool_call') {
        // En este punto, no sabemos QUÉ herramienta, pero si es tool_call, generamos la instrucción
        // para tenerla lista si la necesita el selector de herramientas.
        const now = new Date();
        const currentYear = now.getFullYear();

        // Generamos la instrucción con alta prioridad
        modularDateInstruction = `\n\n**(FECHA ACTUAL):** Debes usar ${currentYear} para cualquier argumento de fecha. EL AÑO ACTUAL ES ${currentYear} (${now.toISOString()}). SI RECIBES CUALQUIER FECHA AMBIGUA (ej: "mañana", "el próximo lunes"), DEBES RESOLVERLA AL AÑO ${currentYear}.`;
        
        console.log(`🗓️ Contexto de fecha generado: ${currentYear}.`);
    }
    
    // ⭐ 6. INVOCACIÓN DE RESUMEN/CoT (MOVIDO Y MODIFICADO)
    // El Plan de Razonamiento (CoT) se genera AHORA con el contexto del Brain, 
    // forzando al modelo a incluir la información recuperada en su pensamiento.
    
    let CoT_Query_Context = effectivePrompt;
    if (brainContext.length > 0) {
        CoT_Query_Context = `${effectivePrompt}\n\n[CONTEXTO DE BRAIN RECUPERADO]:\n${brainContext}`;
    }
    
    // 🔑 CAMBIO 3: Inyección del contexto de fecha EN el CoT Query Context
    // Esto asegura que el LLM lea el 2025 al generar el resumen para la selección de herramientas.
    if (modularDateInstruction.length > 0) {
        // Verificamos si alguna de las herramientas sensibles a la fecha es candidata (para evitar ruido en el CoT)
        // Ya que la selección de herramientas ocurre DESPUÉS, asumimos que si es tool_call, puede ser necesaria.
        CoT_Query_Context = `${CoT_Query_Context}\n${modularDateInstruction}`;
    }
    
    const { current: currentQuerySummary } = await generateContextualSummary(
        history,
        CoT_Query_Context, // Usamos la query que ahora incluye el contexto de fecha/Brain
        historicalSummary
    );
    
    const allToolNamesList = getToolNames().join(', ');

    // ⭐ LÓGICA DE LIMPIEZA DEL LOG
    const cleanedCoTLog = currentQuerySummary.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();

    // 🔑 LOG ACTUALIZADO: Refleja el Plan de Razonamiento CoT limpio
    console.log(`🧠 Plan de Razonamiento (CoT) generado: [${cleanedCoTLog}]`);
    
    
    // ----------------------------------------------------
    // 🔑 Construcción del Prompt Final (con Brain y CoT)
    // ----------------------------------------------------
    
    // ⭐ Lógica para usar el prompt modular
    let systemPromptContent: string;
    
    // CLAVE: Forzamos el prompt detallado si hay contexto (Brain) O si la intención es compleja/tool_call.
    if (brainContext.length > 0 || intent.intent === 'context_question' || intent.intent === 'tool_call') {
        systemPromptContent = detailedSystemPrompt;
    } else {
        systemPromptContent = generalSystemPrompt;
    }
    
    // 5. INYECCIÓN DEL CONTEXTO Y LA REGLA DE PROACTIVIDAD (Modificado)
    let finalSystemPromptContent = systemPromptContent;
    
    // Lógica para añadir contexto del "brain" (ya recuperado)
    if (brainContext.length > 0) { 
        const brainInstruction = `\n\n Use the additional context information judiciously and only if it is relevant and valuable to answer the user's question. If the information has no apparent relation, ignore it and do not mention it in your response`;
        finalSystemPromptContent = `${finalSystemPromptContent}\n\n${brainContext}${brainInstruction}`;
        console.log('🧠 Contexto del Brain y su instrucción añadidos al prompt del sistema.');
    }
    
    // 🔑 CAMBIO 4: Inyección de la instrucción de fecha en el System Prompt FINAL (Capa de Seguridad)
    if (modularDateInstruction.length > 0) {
        finalSystemPromptContent = `${finalSystemPromptContent}${modularDateInstruction}`;
        console.log('🗓️ Contexto de fecha dinámica inyectado en System Prompt (Regla de Máxima Prioridad).');
    }

    // 🔑 ADICIÓN CRÍTICA: Inyectamos el Plan de Razonamiento (CoT) final.
    if (cleanedCoTLog.length > 0) {
        const CoT_Final_Instruction = `\n\n**PLAN DE RAZONAMIENTO A SEGUIR ESTRICTAMENTE:** ${cleanedCoTLog}`;
        finalSystemPromptContent = `${finalSystemPromptContent}${CoT_Final_Instruction}`;
    }

    const finalSystemPrompt: ChatMessage = {
        role: 'system',
        content: finalSystemPromptContent
    };

    // ----------------------------------------------------
    // ⭐ 7. INVOCACIÓN FINAL DEL LLM
    // ----------------------------------------------------

    if (intent.intent === 'fast_question' || intent.intent === 'context_question' || intent.intent === 'tool_call') {
        console.log(`ℹ️ Intent detected as '${intent.intent}'. Respondiendo con el main flow.`);
        
        console.log(`✏️ Applying Response Prompt: ${intent.intent !== 'fast_question' ? 'Detailed' : 'Concise'}`);

        let toolsToSend: Tool[] = [];
        
        if (intent.intent === 'tool_call') {
            
            const workflowQuery = currentQuerySummary; // Usamos el resumen CoT (que ahora tiene la fecha dentro)
            
            toolsToSend = await intelligentToolSelector(workflowQuery, userId);
            
            // 🔑 NOTA: La lógica de detección de fecha y generación de la instrucción 
            // ha sido movida fuera de este bloque para asegurar la prioridad en el CoT.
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