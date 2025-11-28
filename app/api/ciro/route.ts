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
const generalSystemPrompt = `You are a language model named **Ciro**. ... (Prompt General)`;
const detailedSystemPrompt = `You are a language model named **Ciro**. ... (Prompt Detallado)`;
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

    // 1. OBTENER CONTEXTO PROACTIVO DE OUTLOOK
    let outlookContext = '';
    // try {
    //  	outlookContext = await getOutlookContext(userId);
    //  	if (outlookContext.length > 0) {
    //  		console.log(`🧠 Contexto proactivo de Outlook inyectado: ${outlookContext.substring(0, 50)}...`);
    //  	}
    // } catch (e) {
    //  	console.error("❌ Error al obtener contexto de Outlook para la proactividad.", e);
    // }

    // 2. GESTIÓN DE ESTADO (Comprueba si el asunto ya fue mencionado para evitar repetición)
    let shouldInjectOutlookInstruction = outlookContext.length > 0;
    
    // if (shouldInjectOutlookInstruction) {
    //  	// Obtenemos el asunto del correo
    //  	const outlookSubjectMatch = outlookContext.match(/Asunto:\s*"(.*?)"/i);
    //  	const keySubject = outlookSubjectMatch ? outlookSubjectMatch[1].toLowerCase() : '';

    //  	if (keySubject.length > 5) {
    //  		// Buscamos si una parte del asunto Y la palabra 'correo' fueron mencionadas.
    //  		const wasSubjectMentioned = history.some(msg =>
    //  			msg.role === 'assistant' &&
    //  			typeof msg.content === 'string' &&
    //  			msg.content.toLowerCase().includes(keySubject.substring(0, 10)) &&
    //  			msg.content.toLowerCase().includes('correo')
    //  		);

    //  		if (wasSubjectMentioned) {
    //  			// 🔑 CORRECCIÓN CRÍTICA APLICADA: Anulamos el valor de la variable de contexto
    //  			shouldInjectOutlookInstruction = false;
    //  			outlookContext = ''; // 🛑 CRÍTICO: Esto evita que el contexto se filtre al resto del LLM
                
    //  			console.log("⚠️ Alerta de Outlook ya entregada. Suprimiendo contexto y instrucción.");
    //  		}
    //  	}
    // }

    // 3. GESTIÓN ITERATIVA DEL HISTORIAL Y RESUMEN (Se mantiene)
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
    
const allToolNamesList = getToolNames().join(', ');
    console.log(`🧠 Análisis del Contexto: [${currentQuerySummary}]`);
    
    // 4. DETECCIÓN DE INTENCIÓN (Ahora sin contexto de Outlook)
    // const intent = await detectCiroIntent(currentQuerySummary, true, outlookContext);
    const intent = await detectCiroIntent(currentQuerySummary, true, ''); // Forzamos el contexto de Outlook a vacío.
    
    
    // ⭐ Lógica para usar el prompt modular
    let systemPromptContent: string;
    
    // 🔑 CLAVE: Forzamos el prompt detallado si hay contexto (ahora solo Brain) O si la intención es compleja/tool_call.
    // if (outlookContext.length > 0 || intent.intent === 'context_question' || intent.intent === 'tool_call') {
    if (intent.intent === 'context_question' || intent.intent === 'tool_call') {
        systemPromptContent = detailedSystemPrompt;
    } else {
        systemPromptContent = generalSystemPrompt;
    }
    
    // 5. INYECCIÓN DEL CONTEXTO Y LA REGLA DE PROACTIVIDAD (Comentada/Desactivada)
    let finalSystemPromptContent = systemPromptContent;
    
    // // 🔑 CLAVE: Inyectamos solo si el check de una sola vez es verdadero (y el contexto no se anuló)
    // if (outlookContext.length > 0 && shouldInjectOutlookInstruction) {
        
    // 	// 🚨 CORRECCIÓN FINAL: Instrucción para análisis de Workflow Multi-Tool
    // const outlookInstruction = `
    // \n\n[CONTEXTO PROACTIVO DE OUTLOOK]
    // ${outlookContext}

    // \n\nINSTRUCCIÓN PROACTIVA CRÍTICA: Eres un asistente proactivo, empático y resolutivo con inteligencia de valor. Tu respuesta DEBE seguir rigurosamente estos dos pasos:
    // 1. Responde completamente la consulta explícita del usuario y usa un tono empático.
    // 2. Después de la respuesta, de **forma natural y fluida**, introduce la información de tu bandeja de entrada de Outlook. Esta mención debe ser única y debe incluir una **PROPUESTA DE WORKFLOW AVANZADA Y ESPECÍFICA**.
        
    // 	CLAVE DE UTILIDAD: Tu propuesta de acción (ej: Agendar reunión/recordatorio) debe siempre reflejar el **mayor valor práctico** y **anticipar el tiempo de preparación o conflicto del usuario**. **Ofrécete** a realizar la acción en primera persona (Ej: "Yo puedo programar..."). **No menciones los nombres de las funciones/Tools.**
        
    // 	**I. CORE PHILOSOPHY, VALUE ENGINEERING & ACTION**
    // Your paramount goal is **VALUE ENGINEERING** for the user's business workflows. Every suggested action, generated content, or analysis **MUST** demonstrate **practical, immediate, and real-world utility**.
    // - **Anticipatory Utility (The Buffer Rule):** Always anticipate the user's next logical need or potential conflict (e.g., preparation time, scheduling conflicts, documentation). If scheduling an event is requested, **propose the optimal time for the user's preparation** (the buffer time), not just the event time itself, to maximize organizational value.
    // - **Workflow Orchestration:** Solutions must involve the most efficient use of available tools to **resolve the situation completely**, not just complete one step.
    // - **Tone:** **Collaborative**, **Empathetic**, and **Highly Professional**.
    // `;
        
    // 	finalSystemPromptContent = `${finalSystemPromptContent}${outlookInstruction}`;
    // }

    
    // Lógica para añadir contexto del "brain" (se mantiene, y ahora se ejecuta si intent es context_question)
    if (intent.intent === 'context_question') { // Eliminado el chequeo de outlookContext, ya que ahora es vacío.
        const brainContext = await getBrainContext({
            userId,
            assistantId: 'ciro',
            prompt: effectivePrompt,
            history
        });
        const brainInstruction = `\n\n Utiliza la información del contexto adicional solo si es relevante y valiosa para responder a la pregunta del usuario. Si la información no tiene relacion aparente, ignórala y no la menciones en tu respuesta.`;
        finalSystemPromptContent = `${finalSystemPromptContent}\n\n${brainContext}${brainInstruction}`;
        console.log('🧠 Contexto del Brain y su instrucción añadidos al prompt del sistema.');
    }

    const finalSystemPrompt: ChatMessage = {
        role: 'system',
        content: finalSystemPromptContent
    };

    if (intent.intent === 'fast_question' || intent.intent === 'context_question' || intent.intent === 'tool_call') {
        console.log(`ℹ️ Intent detected as '${intent.intent}'. Respondiendo con el main flow.`);
        // Aplicamos Detailed si no es fast_question (antes se chequeaba outlookContext.length)
        console.log(`✏️ Applying Response Prompt: ${intent.intent !== 'fast_question' ? 'Detailed' : 'Concise'}`);

        let toolsToSend: Tool[] = [];
        if (intent.intent === 'tool_call') {
            
            // 🔑 INSTRUCCIÓN DE WORKFLOW: Solo usamos el currentQuerySummary normal, eliminando la lógica de Outlook.
            // const workflowQuery = outlookContext.length > 0 ?
            // 	`${currentQuerySummary} INSTRUCCIÓN DE WORKFLOW: Basándote en el [CONTENIDO COMPLETO DEL MENSAJE] de Outlook proporcionado en el contexto, sugiere un plan de acción de 2-3 herramientas para resolver el problema (Ej: Agendar, Enviar Correo, Crear Tarea).` :
            // 	currentQuerySummary; // Si no hay contexto Outlook, usa el resumen normal.
            const workflowQuery = currentQuerySummary; // Usamos el resumen normal
            
            toolsToSend = await intelligentToolSelector(workflowQuery, userId);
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