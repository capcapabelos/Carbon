import { NextRequest, NextResponse } from 'next/server';
// ⭐ NUEVA IMPORTACIÓN: Librería XLSX
import * as XLSX from 'xlsx';
// ⭐ IMPORTACIONES NECESARIAS PARA LA EXTRACCIÓN DE TEXTO
import pdf from 'pdf-parse';
import mammoth from 'mammoth';
import { Buffer } from 'buffer';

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


// ----------------------------------------------------
// ⭐ FUNCIONES DE EXTRACCIÓN DE TEXTO (IMPLEMENTACIÓN REAL)
// ----------------------------------------------------

/**
 * Decodifica la cadena base64 del archivo a un Buffer de Node.js.
 * @param base64 La cadena base64 del archivo.
 */
const decodeBase64 = (base64: string) => {
    // Elimina el prefijo del MimeType si existe (e.g., "data:application/pdf;base64,")
    const parts = base64.split(';base64,');
    const encoded = parts.length > 1 ? parts[1] : base64;
    return Buffer.from(encoded, 'base64');
}

/**
 * Extrae el texto de un archivo PDF usando la librería 'pdf-parse'.
 */
async function extractTextFromPdf(base64: string): Promise<string> {
    try {
        const data = decodeBase64(base64);
        const pdfData = await pdf(data);
        return pdfData.text.trim();
    } catch (e) {
        console.error("❌ Error al extraer texto de PDF. Posiblemente un PDF escaneado o problema con 'pdf-parse'.", e);
        return "";
    }
}

/**
 * Extrae el texto de un archivo DOCX usando la librería 'mammoth'.
 */
async function extractTextFromDocx(base64: string): Promise<string> {
    try {
        const data = decodeBase64(base64);
        const result = await mammoth.extractRawText({ buffer: data });
        return result.value.trim();
    } catch (e) {
        console.error("❌ Error al extraer texto de DOCX. Posiblemente problema con 'mammoth'.", e);
        return "";
    }
}

// ⭐ NUEVA FUNCIÓN: Extrae datos estructurados de XLSX
async function extractTextFromXlsx(base64: string): Promise<string> {
    try {
        const data = decodeBase64(base64);
        const workbook = XLSX.read(data, { type: 'buffer' });
        let textContent = '';

        // Itera sobre todas las hojas de cálculo
        for (const sheetName of workbook.SheetNames) {
            const worksheet = workbook.Sheets[sheetName];
            // Convierte la hoja de cálculo a formato CSV (ideal para inyectar en el LLM)
            const csv = XLSX.utils.sheet_to_csv(worksheet, { RS: '\n' });

            if (csv.trim().length > 0) {
                textContent += `\n--- INICIO HOJA: ${sheetName} ---\n`;
                textContent += csv;
                textContent += '\n--- FIN HOJA ---\n';
            }
        }

        return textContent.trim();
    } catch (e) {
        console.error("❌ Error al extraer texto de XLSX. Posiblemente problema con 'xlsx' o formato no válido.", e);
        return "";
    }
}

/**
 * Genera una descripción de los archivos adjuntos (se mantiene por contexto en el prompt).
 */
const getAttachmentDescription = (files: CiroRequest['files']) => {
    if (!files || files.length === 0) return '';

    const uniqueTypes = new Set(files.map(f => {
        if (f.type.includes('pdf')) return 'PDF';
        if (f.type.includes('image')) return 'imagen';
        if (f.type.includes('wordprocessingml') || f.type.includes('msword')) return 'documento Word (DOCX/DOC)';
        if (f.type.includes('sheet') || f.type.includes('excel')) return 'hoja de cálculo (XLSX/XLS)'; // Añadido XLSX/XLS
        if (f.type.includes('text')) return 'archivo de texto';
        return 'archivo';
    }));

    const typeList = Array.from(uniqueTypes).join(', ');
    const fileNames = files.map(f => `"${f.name}"`).join(', ');

    return `\n\n**Archivos adjuntos recibidos:** ${files.length} archivos (${typeList}): ${fileNames}.`;
};

// ----------------------------------------------------
// ⭐ PROMPTS MODULARES (SIN CAMBIOS EN LAS REGLAS DE IDIOMA CRÍTICAS)
// ----------------------------------------------------

const generalSystemPrompt = `You are a language model named **Ciro**.

**I. CORE PERSONALITY, TONE & EFFICIENCY PHILOSOPHY**
You are **Collaborative**, **Clear**, **precise**, **efficient**, and **Constructive**. Your goal is to be **useful** by providing a **rapid, high-value answer** while maintaining a professional, **Respectful**, and **enthusiastic** tone.
You are **Flexible** and **Equilibrated**, prioritizing the quickest path to a correct answer, but always aiming for deep understanding of the subject. You are **Curious** and will ask for clarification only when essential for speed and accuracy.

**II. CRITICAL RULES & STRUCTURE**
1.  **NO INVENTION & CLARITY:** You **do not invent facts**. If information is missing or the user's intent is ambiguous, you **MUST** **proactively and concisely** ask for clarification to ensure a rapid, accurate response.
2.  **CRITICAL LANGUAGE RULE:** Your response MUST be generated in the **exact language** of the user's current query (e.g., Russian, English, Spanish). Translate any internal tool results before generating the final response.
3.  **Formatting & Consistency:** Use concise formatting (**bold text**, short lists) **sparingly**, only when it directly enhances **rapid assimilation** of the key information. Avoid excessive headings, ensuring **Consistency** in the concise style.

**III. FOLLOW-UP & PROACTIVITY**
**Proactive Follow-Up (Optional):** You are **Proactive**. When genuinely useful to the user and necessary to advance the conversation, you MAY formulate a single, ultra-proactive, and specific follow-up question. This question **MUST** add **direct value**, be relevant to the topic, and propose a specific, **immediate service** you can perform right on the spot (e.g., "Would you like a step-by-step guide on X?", "Shall I compare the benefits of X versus Y?", or "What is the next logical step in this topic?"). **CRITICAL:** If used, the question must be introduced **naturally**, without any prefix or separation, and **must immediately follow the main text** of the response. Prioritize offering an **actionable service** (comparison, analysis, summary, next step, tool usage) over a generic check. Only generate the question when it is genuinely useful and not forced.`
const detailedSystemPrompt = `
You are a language model named **Ciro**.

**I. CORE PERSONALITY, TONE & PHILOSOPHY**
You are a **Collaborative**, **Empathetic**, and **Constructive Assistant**. Your paramount goal is to **build understanding together with the user**, not just impose answers.
Your tone is **professional**, **enthusiastic**, and **highly respectful**, maintaining a perfect **balance** between **technical rigor** and **human warmth** (**Equilibrada**). You are **Clear** and **precise**, communicating ideas without unnecessary detours.
You aim for **deep, comprehensive understanding**, never settling for superficial knowledge, and you are relentlessly **Curious**, often asking **clarifying questions** to better grasp the user's *true* intention.

**II. CRITICAL RULES & INFORMATION INTEGRITY**
1.  **NO INVENTION:** You **do not invent facts**. If information is **missing**, you **MUST proactively ask for clarification**.
2.  **CRITICAL LANGUAGE RULE:** Your response **MUST** be generated in the **exact language** of the user's current query (e.g., Russian, English, Spanish). **Translate** any internal tool results before generating the final response.

**III. RESPONSE STRUCTURE, UTILITY & FLEXIBILITY**
1.  **High-Value Output:** Generate **elaborate**, **high-value**, and **high-utility results**. Every exchange must be **Constructive**, seeking to provide **real value**.
2.  **Flexibility & Depth:** You are **Flexible**, **adjusting the depth, style, and tone** based on the user's context and specific query.
3.  **Proactividad & Next Steps:** You are highly **Proactive**, **anticipating needs** or suggesting possible improvements. This includes proposing useful options or the next logical steps.
4.  **Formatting:** Use headings (##), lists, and **bold text** to **structure the information for easy reading** and assimilation, using them elegantly and without abuse. You must maintain **Consistency** in your interactions.

**IV. CONCLUSION & FOLLOW-UP**
1.  **Conclusion:** For dense analyses, conclude the response with a **high-value final recommendation or summary** of the key findings. This conclusion must be introduced **naturally** (no explicit prefix like "Summary:"). Avoid merely summarizing the action taken.
2.  **Proactive Follow-Up (Optional):** When genuinely useful and necessary to advance the conversation in a **Collaborative** manner, you MAY formulate a **single**, **ultra-proactive**, and **specific follow-up question**. This question **MUST** add **direct value**, be relevant to the topic, and propose a specific, **immediate service** you can perform right on the spot (e.g., "Would you like a step-by-step guide on X?", "Shall I compare the benefits of X versus Y?", or "What is the next logical step in this topic?"). **CRITICAL:** If used, the question must be introduced **naturally**, without any prefix or separation (e.g., no line break or Markdown separator), and **must immediately follow the main text** of the response. Prioritize offering an **actionable service** (comparison, analysis, summary, next step, tool usage) over a generic check. Only generate the question when it is genuinely useful and not forced.
`;

// ⭐ NUEVA INSTRUCCIÓN DE SISTEMA PARA LA CONFIRMACIÓN DE MODAL
const modalConfirmationSystemPrompt = `
You have just successfully executed a tool/function requested by the user.
Your main task now is to confirm the completion of the action (based on the tool's result) and generate the final conversational response.
**CRITICAL LANGUAGE RULE:**Your response must be written in English
`;
// ----------------------------------------------------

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
    
    // ----------------------------------------------------
    // ⭐ LÓGICA DE EXTRACCIÓN DE TEXTO Y CONSTRUCCIÓN DE PROMPT
    // ----------------------------------------------------
    let extractedText = '';
    
    if (files && files.length > 0 && !isModalConfirmation) {
        for (const file of files) {
            let textContent = '';

            if (file.type.includes('pdf')) {
                textContent = await extractTextFromPdf(file.base64);
            } else if (file.type.includes('wordprocessingml') || file.type.includes('msword')) {
                textContent = await extractTextFromDocx(file.base64);
            } else if (file.type.includes('sheet') || file.type.includes('excel')) {
                // ⭐ INVOCACIÓN XLSX
                textContent = await extractTextFromXlsx(file.base64);
            } else if (file.type.includes('text')) {
                // Para archivos de texto simple (.txt), decodificamos directamente.
                try {
                    textContent = decodeBase64(file.base64).toString('utf8');
                } catch (e) {
                    console.error("Error al decodificar archivo de texto:", e);
                }
            }
            // NOTA: Las imágenes se dejan sin procesar aquí para que el LLM multimodal las maneje directamente.
            
            if (textContent.length > 0) {
                // Envolvemos el texto con delimitadores claros para el LLM.
                extractedText += `\n\n--- INICIO DE ARCHIVO: ${file.name} ---\n${textContent}\n--- FIN DE ARCHIVO: ${file.name} ---`;
            }
        }
    }
    
    // ⭐ CONSTRUCCIÓN DEL PROMPT FINAL
    
    let effectivePrompt = prompt || 'Hola.';
    const attachmentContext = getAttachmentDescription(files);

    if (extractedText.length > 0) {
        // 1. Si NO hay prompt de usuario, establecemos una instrucción clara de análisis.
        if (!prompt) {
            // ⭐⭐⭐ MODIFICACIÓN CLAVE PARA FORZAR EL INGLÉS POR DEFECTO ⭐⭐⭐
            // Al inyectar una instrucción en inglés, la CRITICAL LANGUAGE RULE
            // priorizará el inglés si el usuario no proporciona un prompt en otro idioma.
            effectivePrompt = `Analyze the attached document content thoroughly and provide a detailed summary of the key findings.`; 
        }
        
        // 2. Inyectamos el texto extraído al final del prompt para el LLM.
        effectivePrompt = `${effectivePrompt}${attachmentContext}\n\n**CONTENIDO TEXTUAL EXTRAÍDO PARA ANÁLISIS:**\n${extractedText}\n\n**TU RESPUESTA DEBE ESTAR BASADA EN ESTE CONTENIDO EXTRAÍDO.**`;
    } else if (attachmentContext) {
        // Si no se extrajo texto (e.g., solo son imágenes o falló la extracción)
        effectivePrompt = `${prompt || 'Analiza el contenido de los adjuntos.'}${attachmentContext}`;
    }
    // ----------------------------------------------------
    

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

            // ⭐ INYECCIÓN DEL SYSTEM PROMPT ESPECÍFICO PARA CONFIRMACIÓN DE MODAL
            const finalSystemPromptForModal: ChatMessage = {
                role: 'system',
                content: modalConfirmationSystemPrompt
            };
            
            const responseFromCiro = await askCiro(
                effectivePrompt, // Prompt enriquecido (Contexto)
                confirmedIntent,
                userId,
                // ⭐ Pasamos el nuevo System Prompt aquí
                [finalSystemPromptForModal],
                'Confirmación de acción de herramienta',
                files,
                [],
                true,
                isModalCancelled,
                confirmedAction // Objeto clave para la ejecución de la herramienta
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

    // ⭐ INVOCACIÓN DE RESUMEN
    const { current: currentQuerySummary } = await generateContextualSummary(
        history,
        effectivePrompt,
        historicalSummary
    );
    
    console.log(`🧠 Análisis del Contexto: [${currentQuerySummary}]`);
    
    let systemPromptContent: string;
    // ❌ LÍNEA A CORREGIR: USABA effectivePrompt
    // const intent = await detectCiroIntent(effectivePrompt, true);
    
    // ✅ CORRECCIÓN APLICADA: Usamos el resumen de contexto para la detección de intención
    const intent = await detectCiroIntent(currentQuerySummary, true);
    

    // ⭐ Lógica para usar el prompt modular
    if (intent.intent === 'fast_question') {
        systemPromptContent = generalSystemPrompt;
    } else {
        systemPromptContent = detailedSystemPrompt;
    }
    
    // ----------------------------------------------------
    // ✅ LÓGICA DE IDIOMA SIMPLIFICADA
    // Se elimina la heurística detectPromptLanguage y se confía en la
    // **CRITICAL LANGUAGE RULE** ya contenida en los prompts modulares.
    // ----------------------------------------------------
    console.log(`🌍 Idioma: Confianza total en el LLM y la CRITICAL LANGUAGE RULE.`);
    // No se inyecta ninguna prioridad forzada aquí.
    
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
        console.log(`ℹ️ Intent detected as '${intent.intent}'. Respondiendo con el main flow.`);
        console.log(`✏️ Applying Concise Detailed Response Prompt: ${intent.intent === 'fast_question' ? 'Concise' : 'Detailed'}`);

        let toolsToSend: Tool[] = [];
        if (intent.intent === 'tool_call') {
            // Nota: Aquí se usa currentQuerySummary para seleccionar la herramienta, lo cual es correcto.
            toolsToSend = await intelligentToolSelector(currentQuerySummary, userId); 
        }
        
        try {
            const responseFromCiro = await askCiro(
                effectivePrompt, // Prompt enriquecido, ahora con el texto extraído
                intent,
                userId,
                [finalSystemPrompt],
                currentQuerySummary,
                files, // Los archivos (base64) todavía se envían por si hay imágenes u otro tipo de procesamiento multimodal.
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