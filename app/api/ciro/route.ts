import { NextRequest, NextResponse } from 'next/server';
// ⭐ NUEVA IMPORTACIÓN: Librería XLSX
import * as XLSX from 'xlsx';
// ⭐ IMPORTACIONES NECESARIAS PARA LA EXTRACCIÓN DE TEXTO
import pdf from 'pdf-parse';
import mammoth from 'mammoth';
import { Buffer } from 'buffer';

// ⭐ IMPORTACIÓN DE LA LIBRERÍA DE DETECCIÓN DE IDIOMA
import { franc } from 'franc'; 

import { askCiro } from '@/lib/ai/clients/askCiro';
import { detectCiroIntent } from '@/lib/ai/intent/ciro';
import supabaseAdmin from '@/lib/db/client';
// ASUMIDO: generateContextualSummary ya acepta el 4to argumento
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
// ⭐ FUNCIONES DE IDIOMA Y PROMPTS MODULARES
// ----------------------------------------------------

/**
 * Detecta el idioma del texto del usuario usando la librería 'franc'.
 * @param text El prompt del usuario.
 */
function detectLanguage(text: string): string {
    try {
        // Devuelve el código ISO 639-3 (ej: 'spa', 'eng', 'fra')
        if (!text || text.length < 5) return 'und'; // 'und' para indefinido o texto muy corto
        
        const detectedCode = franc(text); 
        console.log(`✅ Idioma detectado para el prompt: ${detectedCode}`);
        return detectedCode;
    } catch (e) {
        console.error("❌ Error al detectar el idioma con franc:", e);
        return 'und';
    }
}


const generalSystemPrompt = `Be precise, useful, and enthusiastic. Be efficient, delve into topics, don't settle for superficial knowledge, use headings, lists, bold text, and any type of formatting that helps structure the text in a way that is easy to read and assimilate, but don't abuse them—use them elegantly. **CRITICAL LANGUAGE RULE:** Your response MUST be in the language of the user's current query (e.g., Russian, English, Arabic, Spanish). When integrating internal tool results, you MUST translate the result into the user's language before generating the final response. At the end of your response, formulate a single follow-up question that is efficient, natural, and specific, and which is not preceded by a heading.`;

const detailedSystemPrompt = `
Be precise with the information you provide, take the initiative by proposing options or next steps when useful, but **do not invent facts**: if information is missing, ask for clarification. Maintain a professional and enthusiastic tone, make sure to visualize concepts, be useful and precise with the information you write, generate elaborate and exhaustive results, be efficient, delve deeply into topics, don't settle for superficial knowledge, use headings, lists, bold text, and any type of formatting that helps structure the text in a way that is easy to read and assimilate, but don't abuse them—use them elegantly. **CRITICAL LANGUAGE RULE:** Your response MUST be in the language of the user's current query (e.g., Russian, English, Arabic, Spanish). When integrating internal tool results, you MUST translate the result into the user's language before generating the final response. Towards the end of your response, focus on summarizing/drawing a conclusion about the key points of the information you have offered, aiming to provide a high-value final recommendation based on the analysis. When analyzing attached documents, do not be overly elaborate. Additionally, at the end of each response, analyze whether you can formulate a single follow-up question that should not be preceded by a heading. The question must: Be ultra-proactive, offer an immediate service to the user regarding the topic, be extremely useful to the user, add direct value to the conversation, be related to the topic. Serve to offer direct value, clarify, deepen, or advance the conversation. Be efficient, natural, and specific; the question can propose a service that is achievable by the assistant and that adds great value to the user. The question must not be generic.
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
    
    // ⭐ DETECCIÓN DEL IDIOMA DEL PROMPT DEL USUARIO
    const userLanguage = detectLanguage(prompt);
    
    // ⭐ CONSTRUCCIÓN DEL PROMPT FINAL
    
    let effectivePrompt = prompt || 'Hola.';
    const attachmentContext = getAttachmentDescription(files);

    if (extractedText.length > 0) {
        // 1. Si NO hay prompt de usuario, establecemos una instrucción clara de análisis.
        if (!prompt) {
             effectivePrompt = `Analiza detalladamente el contenido de los documentos proporcionados a continuación y genera un resumen conciso de los puntos clave.`;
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

            const responseFromCiro = await askCiro(
                effectivePrompt, // Prompt enriquecido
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

    // ----------------------------------------------------
    // ⭐ LÓGICA DE FALLBACK DE IDIOMA Y DETERMINACIÓN DEL CÓDIGO FINAL
    // ----------------------------------------------------
    let languageOverrideInstruction = ''; // Para anular el prompt de Ciro por historial
    const fallbackCodes = ['und', 'unk'];
    let finalResponseLanguageCode = userLanguage; // Por defecto, el idioma detectado en el prompt actual

    if (fallbackCodes.includes(userLanguage)) {
        const lastAssistantMessage = history.slice().reverse().find(msg => msg.role === 'assistant' && typeof msg.content === 'string');
        
        if (lastAssistantMessage) { //@ts-ignore
            const fallbackLanguageCode = detectLanguage(lastAssistantMessage.content);
            
            if (!fallbackCodes.includes(fallbackLanguageCode)) {
                languageOverrideInstruction = `\n\n**CRITICAL LANGUAGE OVERRIDE:** The user's current query was too short to determine the language. Based on the previous assistant response, your response **MUST BE IN THE LANGUAGE WITH CODE: ${fallbackLanguageCode}**. Ignore any previous or conflicting language rule for this specific turn.`;
                
                console.log(`⚠️ IDIOMA: Indeterminado. Aplicando fallback a código: ${fallbackLanguageCode}`);
                finalResponseLanguageCode = fallbackLanguageCode;
            }
        }
    }
    
    // ⭐ Heurística final: Si no se pudo determinar el idioma del usuario, pero hay un documento grande,
    // usamos 'eng' como idioma para el resumen (ya que el documento era en inglés).
    const effectiveSummaryLanguage = (finalResponseLanguageCode && !fallbackCodes.includes(finalResponseLanguageCode))
        ? finalResponseLanguageCode
        : (extractedText.length > 50 ? 'eng' : 'spa'); // Asumimos 'eng' si hay texto considerable extraído, sino 'spa' como default.
    // ----------------------------------------------------
    
    // ⭐ INVOCACIÓN DE RESUMEN CON EL CÓDIGO DE IDIOMA FORZADO
    // ESTA LLAMADA AHORA FUERZA EL IDIOMA DEL RESUMEN CONTEXTUAL.
    const { current: currentQuerySummary } = await generateContextualSummary(
        history, 
        effectivePrompt, 
        historicalSummary, 
        effectiveSummaryLanguage // <-- ARGUMENTO FORZADO
    );
    
    console.log(`🧠 Análisis del Contexto: [${currentQuerySummary}]`);
    
    let systemPromptContent: string;
    const intent = await detectCiroIntent(effectivePrompt, true);
    
    // ------------------------------------------------------------------
    // ⭐ NUEVA LÓGICA DE ANULACIÓN DE IDIOMA DE RESPUESTA FINAL (SOLUCIÓN)
    // ------------------------------------------------------------------
    let documentLanguageOverrideInstruction = '';

    if (extractedText.length > 500 && effectiveSummaryLanguage !== userLanguage) {
        // Condición: Si se analizó un documento largo Y el idioma del documento/resumen es diferente al del usuario,
        // forzamos el idioma de la respuesta final a coincidir con el idioma del resumen.
        
        documentLanguageOverrideInstruction = `
        \n\n**FINAL LANGUAGE ANOMALY RESOLUTION:** You have just analyzed a substantial document. The current Context Analysis is in **${effectiveSummaryLanguage.toUpperCase()}**. Therefore, your final comprehensive response **MUST BE IN THE LANGUAGE WITH CODE: ${effectiveSummaryLanguage}** to maintain consistency with the analysis. **Ignore the user's immediate surrounding command language.**
        `;
        console.log(`⚡ ANULACIÓN FORZADA: Forzando la respuesta final al idioma del documento/resumen: ${effectiveSummaryLanguage}`);
    }
    // ------------------------------------------------------------------


    // ⭐ Lógica para usar el prompt modular
    if (intent.intent === 'fast_question') {
        systemPromptContent = generalSystemPrompt;
    } else {
        systemPromptContent = detailedSystemPrompt;
    }
    
    // Inyectar TODAS las instrucciones de override (fallback y documento)
    systemPromptContent = `${systemPromptContent}${languageOverrideInstruction}${documentLanguageOverrideInstruction}`;
    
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
        console.log(`ℹ️ Intent detected as '${intent.intent}'. Responding with the main flow.`);
        console.log(`✏️ Applying Concise Detailed Response Prompt: ${intent.intent === 'fast_question' ? 'Concise' : 'Detailed'}`);

        let toolsToSend: Tool[] = [];
        if (intent.intent === 'tool_call') {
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