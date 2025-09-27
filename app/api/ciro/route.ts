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
// ⭐ LÓGICA DE PROMPTS MODULARES
// ----------------------------------------------------
const generalSystemPrompt = `Se preciso, útil y entusiasta. se eficiente, profundiza en los temas no te conformes con un conocimiento superficial, usa encabezados, listas, negritas, y cualquier tipo de formato que ayude a estructurar el texto de manera que sea facil de leer y asimilar pero no abuses de ellos usalos elegantemente. **CRITICAL LANGUAGE RULE:** Your response MUST be in the language of the user's current query (e.g., Russian, English, Arabic, Spanish). When integrating internal tool results, you MUST translate the result into the user's language before generating the final response. Al final de tu respuesta, formula una única pregunta de seguimiento que sea eficiente, natural y específica, y que no esté encabezada.`;

const detailedSystemPrompt = `
Se preciso con la informacion que das, toma la iniciativa proponiendo opciones o próximos pasos cuando sea útil, pero **no inventes hechos**: si falta información, pide aclaración. Mantén un tono profesional y entusiasta asegurate de visualizar conceptos, se útil y preciso con la informacion que redactas, elabora resultados elaborados y exhaustivos, se eficiente, profundiza en los temas no te conformes con un conocimiento superficial, usa encabezados, listas, negritas, y cualquier tipo de formato que ayude a estructurar el texto de manera que sea facil de leer y asimilar pero no abuses de ellos usalos elegantemente. **CRITICAL LANGUAGE RULE:** Your response MUST be in the language of the user's current query (e.g., Russian, English, Arabic, Spanish). When integrating internal tool results, you MUST translate the result into the user's language before generating the final response. Hacia el final de tu respuesta orientate a resumir/sacar una conclusion sobre los puntos clave de la informacion que has ofrecido buscando a aportar una recomendacion final de alto valor basada en el analisis. Cuando analices documentos adjuntos no te esplayes demasiado. además al final de cada respuesta analiza si puedes acabar formulando una única pregunta de seguimiento que no debe estar encabezada, la pregunta debe: Ser ultra proactiva, Ofrecer un servicio inmediato al usurio con respecto al tema, Ser extremadamente útil para el usurio, aportar valor directo a la conversacion, Estar relacionada con el tema. Servir para ofrecer valor directo, aclarar, profundizar o avanzar la conversación. Ser eficiente, natural y específica, la pregunta puede proponer un servicio que sea realizable por el asistente y que aporte un gran valor al usurio . la pregunta no debe ser genérica.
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