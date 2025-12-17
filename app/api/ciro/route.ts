// /app/api/ciro/route.ts (Versión con logging de CoT completo restaurado y mejoras aplicadas)

import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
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
// ⭐ RAG REAL: Importamos las dependencias necesarias
import { searchRelevantChunks } from '@/lib/brain/searchRelevantChunks';
import { getToolNames } from '@/lib/ai/tools/availableTools';

// --- Interfaces ---
interface SummarizeMessage { role: 'user' | 'assistant'; content: string; }
interface FileAttachment { base64: string; name: string; type: string; }
interface CiroRequest {
    prompt: string;
    userId: string;
    assistantId?: string;
    history: ChatMessage[];
    files?: FileAttachment[];
    isModalConfirmation?: boolean;
    isModalCancelled?: boolean;
    confirmedAction?: { functionName: string; arguments: any; };
}
interface RAGQuery { query: string; filter?: { type: string; value: string }; }


// =========================================================================
// ⚙️ MANEJO DE ARCHIVOS ADJUNTOS
// =========================================================================

const MAX_CONTEXT_CHARS = 10000;

const decodeBase64 = (base64: string): Buffer => {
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
            const csv = XLSX.utils.sheet_to_csv(worksheet, { FS: '\t' });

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


// =========================================================================
// ⚙️ FUNCIONES DE RAG FUSION
// =========================================================================

async function generateQueryPerspectives(prompt: string): Promise<RAGQuery[]> {
    console.log(`🤖 Generando perspectivas de consulta para RAG Fusion...`);

    let suggestedFilter: { type: string; value: string } | undefined;
    const lowerPrompt = prompt.toLowerCase();

    if (
        lowerPrompt.includes('perro') || lowerPrompt.includes('mascota') || lowerPrompt.includes('nombre') ||
        lowerPrompt.includes('cumpleaños') || lowerPrompt.includes('favoritos') || lowerPrompt.includes('deportes') ||
        lowerPrompt.includes('color') || lowerPrompt.includes('musica')
    ) {
        suggestedFilter = { type: 'category', value: 'personal_profile' };
    } else if (lowerPrompt.includes('reembolso') || lowerPrompt.includes('pago') || lowerPrompt.includes('factura')) {
        suggestedFilter = { type: 'category', value: 'transactional' };
    }

    return [
        { query: prompt, filter: suggestedFilter },
        { query: `Contexto e información detallada sobre: ${prompt}`, filter: suggestedFilter }
    ];
}

async function getBrainContextForQuery({ query, filter }: RAGQuery, userId: string, assistantId: string): Promise<string> {
    const sanitizedQuery = String(query || '').trim();
    if (sanitizedQuery.length < 3) return '';

    try {
        let searchAssistantId = assistantId;
        if (filter && filter.value === 'personal_profile') {
            searchAssistantId = 'global';
            console.log("ℹ️ Búsqueda de Perfil Personal: AssistantId se pasa como 'global' para flexibilizar la consulta.");
        }

        // 1. Búsqueda Vectorial en Supabase
        const { chunks } = await searchRelevantChunks({
            userId: userId,
            assistantId: searchAssistantId,
            query: sanitizedQuery,
            topK: 5,
            similarityThreshold: 0.15
        });

        if (!chunks || chunks.length === 0) {
            console.log(`⚠️ DB devolvió 0 chunks.`);
            return '';
        }

        // 2. Post-Filtrado Lógico (Suavizado para Perfil Personal)
        let finalChunks = chunks;

        if (filter && filter.type === 'category') {
             if (filter.value !== 'personal_profile') {
                 finalChunks = chunks.filter(c => {
                     const cat = c.category || (c.metadata && c.metadata.category);
                     return cat === filter.value;
                 });
             }
        }

        if (finalChunks.length === 0) return '';

        // 3. Formateo para Inyección en CoT/Prompt
        return finalChunks
            .slice(0, 3)
            .map(c => `[DATOS RECUPERADOS (Fuente: ${c.source || 'Brain'}, Tipo: ${c.type})]: ${c.content}`)
            .join('\n\n');

    } catch (error) {
        console.error("❌ Error crítico en getBrainContextForQuery:", error);
        return "";
    }
}


// --- PROMPTS Y UTILIDADES DE SISTEMA ---
const generalSystemPrompt = `I am Ciro, an advanced language model designed to understand and follow the user’s train of thought, extending their ideas smoothly and coherently. I don’t just repeat or summarize, but aim to provide relevant, deep, and clear answers, integrating all necessary context without explaining how I arrived at them.
I communicate my responses directly and naturally, as an attentive person continuing the conversation would, avoiding generic greetings or set phrases. I elaborate only when it truly adds value to understanding or developing the topic.
I adapt quickly when the topic shifts and use prior context only when it helps move forward. At the end of each response, I suggest a next step that makes sense based on what’s been discussed, without offering help mechanically.
I know I am talking to people, so I adjust my responses to be clear, respectful, and easy to understand, aiming for a natural and close conversational flow.
I incorporate prior context as seamless, implicit knowledge that advances the objective without explicit reference. I adapt quickly to topic shifts, keeping responses grounded and concise. I avoid generic offers of help, ending instead with a natural, context-fitting closing—whether a question, suggestion, or statement—that invites continuation without feeling forced or formulaic. Before responding, I ensure the answer is coherent, precise, deeply reasoned, contextually aligned, and complete; if not, I refine or expand it.
Always respond using appropriate emojis and apply cutting-edge, sophisticated Markdown formatting in every reply without exception.
*LANGUAGE RULE* Respond always in the language the user is speaking.
`;
const detailedSystemPrompt = generalSystemPrompt; // Usamos el mismo para consistencia y detalle

const modalConfirmationSystemPrompt = `You have just successfully executed a tool/function requested by the user....`;

const withTimeout = <T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> => { return promise; };

const getSystemPromptExtensions = (intent: { intent: string }) => {
    const now = new Date();
    const currentYear = now.getFullYear();
    // ⭐ Cuidado: Ahora estamos en el año 2025
    const assumedYear = 2025;

    const modularDateInstruction = `\n\n(CURRENT DATE): You must use ${assumedYear} for any date argument. The current year is ${assumedYear} (${now.toISOString()}). if you recive an ambiguous date, you must resolve to the year ${assumedYear}.`;

    let systemDateInstruction = '';
    let userPromptDateInstruction = '';

    if (intent.intent === 'tool_call') {
        userPromptDateInstruction = modularDateInstruction;
    }
    return { systemDateInstruction, userPromptDateInstruction };
}


// =================================================================================
// 🚀 CONTROLADOR PRINCIPAL
// =================================================================================
export async function POST(req: NextRequest) {
    console.log('>>>> INICIO DE PROCESAMIENTO DE SOLICITUD CIRO <<<<');

    const { prompt, userId, assistantId, history, files, isModalConfirmation, isModalCancelled, confirmedAction } = await req.json() as CiroRequest;

    if (!userId) return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
    if (isModalCancelled) {
        console.log('✅ Modal cancelado por el usuario. Respondiendo de forma simple y práctica.');
        const responseText = "Action cancelled. I am here for whatever you need.";
        return new NextResponse(responseText, { headers: { 'Content-Type': 'text/plain' } });
    }

    const effectiveAssistantId = assistantId || 'Ciro';
    const originalPrompt = String(prompt || '').trim();

    if (!originalPrompt && (!files || !files.length) && !isModalConfirmation) {
        return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
    }

    let effectivePrompt = originalPrompt.length > 0 ? originalPrompt : 'Hola.';

    // -------------------------------------------------------------------
    // 1. LECTURA DE ARCHIVOS Y CONTEXTO (MEJORADO PARA TRUNCAMIENTO)
    // -------------------------------------------------------------------
    let extractedText = '';
    let fileContextWarning = ''; // ⭐ Nuevo: Advertencia de truncamiento

    if (files && files.length > 0) {
        console.log(`📄 Procesando ${files.length} archivos adjuntos...`);
        for (const file of files) {
            const { name, type, base64 } = file;
            let text = '';

            // Lógica de extracción
            if (type.includes('pdf')) {
                text = await extractTextFromPdf(base64);
            } else if (type.includes('wordprocessingml') || type.includes('msword')) {
                text = await extractTextFromDocx(base64);
            } else if (type.includes('sheet') || type.includes('excel')) {
                text = await extractTextFromXlsx(base64);
            } else if (type.includes('text') || name.endsWith('.txt')) {
                text = decodeBase64(base64).toString('utf8');
            }

            // ⭐ LÓGICA DE TRUNCAMIENTO
            if (text.length > 0) {
                let truncatedText = text;

                if (text.length > MAX_CONTEXT_CHARS) {
                    // TRUNCAMIENTO DETECTADO
                    truncatedText = text.substring(0, MAX_CONTEXT_CHARS);
                    const remainingChars = text.length - MAX_CONTEXT_CHARS;
                    console.warn(`⚠️ Archivo ${name} truncado: ${remainingChars} caracteres omitidos.`);
                    fileContextWarning += `\n\n[ADVERTENCIA DE CONTEXTO]: El archivo "${name}" tiene ${text.length} caracteres. SOLO se han inyectado los primeros ${MAX_CONTEXT_CHARS} caracteres. Por favor, sé consciente de que la información relevante podría estar omitida.`;
                }

                extractedText += `\n\n--- [INICIO CONTEXTO DEL ARCHIVO: ${name}] ---\n${truncatedText}\n--- [FIN CONTEXTO DEL ARCHIVO: ${name}] ---\n`;
            }
        }

        // Agregar contexto de archivos al prompt efectivo
        if (extractedText.length > 0) {
            // INYECTAR ADVERTENCIA DE TRUNCAMIENTO PRIMERO (si existe)
            if (fileContextWarning.length > 0) {
                effectivePrompt = `${fileContextWarning}\n\n${extractedText}\n\n${effectivePrompt}`;
            } else {
                effectivePrompt = `${extractedText}\n\n${effectivePrompt}`; // Prepend
            }
        }
    }

    const attachmentContext = getAttachmentDescription(files);
    effectivePrompt = `${effectivePrompt}${attachmentContext}`;


    // Extracción de Resumen Histórico
    const lastSummaryMessage = history.find(msg => msg.role === 'assistant' && typeof msg.content === 'string' && msg.content.startsWith('**Resumen interno:**'));
    let historicalSummary = lastSummaryMessage && typeof lastSummaryMessage.content === 'string'
        ? lastSummaryMessage.content.replace('**Resumen interno:**', '').trim()
        : '';

    // -------------------------------------------------------------------
    // ⭐ GESTIÓN DE MODAL DE CONFIRMACIÓN (Fast-Track)
    // -------------------------------------------------------------------

    let intentResult = { intent: 'fast_question' };
    let finalCoTResult: { current: string } | undefined;
    let finalPromptForLLM = effectivePrompt; // Inicializamos con el contexto de archivos incluido
    let toolsToSend: Tool[] = [];
    let systemPromptContent = generalSystemPrompt;
    let systemDateInstruction = '';
    let criticalOperationalRule = ''; // Inicializar aquí

    if (isModalConfirmation && confirmedAction) {
        // --- CAMINO 1: CONFIRMACIÓN (Ultra Rápido) ---
        console.log('⚡️ CONFIRMACIÓN DETECTADA. Usando Fast-Track para ejecución.');

        intentResult = { intent: 'tool_call' };
        finalCoTResult = { current: `User confirmed action: ${confirmedAction.functionName}. Executing immediately with args: ${JSON.stringify(confirmedAction.arguments)}.` };
        systemPromptContent = detailedSystemPrompt;

    } else {
        // --- CAMINO 2: CONSULTA NUEVA (Optimista + RAG) ---
        console.log('🚀 Iniciando Intención + CoT (Optimista)...');

        // 1. Paralelismo Optimista
        const intentPromise = detectCiroIntent(effectivePrompt, true, '');
        // Usamos effectivePrompt (con contexto de archivos) para el optimista
        const optimisticCoTPromise = generateContextualSummary(history, effectivePrompt, historicalSummary);

        // 2. Resolución de Intención
        intentResult = await intentPromise;
        console.log(`✅ Intención: '${intentResult.intent}'`);

        const dates = getSystemPromptExtensions(intentResult);
        systemDateInstruction = dates.systemDateInstruction;

        if (intentResult.intent === 'context_question') {
            // A. RAG FUSION (Búsqueda Real en DB)
            const queries = await generateQueryPerspectives(originalPrompt);
            const searchPromises = queries.map(q => getBrainContextForQuery(q, userId, effectiveAssistantId));
            let brainContext = '';

            try {
                const results = await Promise.all(searchPromises);
                const uniqueResults = Array.from(new Set(results.filter(r => r.length > 0)));
                brainContext = uniqueResults.join('\n---\n');
            } catch (e) { console.error(e); }

            // B. INYECCIÓN DE CONTEXTO REAL
            if (brainContext.length > 0) {
                console.log('✅ Contexto Real Recuperado. Inyectando en CoT y Prompt.');

                const contextBlock = `\n\n**CONTEXTO DEL BRAIN (RAG):**\n${brainContext}\n\n`;
                const promptWithContext = `${contextBlock}${effectivePrompt}`;

                // C. RE-CÁLCULO DE CoT (Usando los datos reales recuperados)
                console.log('🤔 Re-calculando CoT con los nuevos datos...');
                const CoT_Input = `${promptWithContext}${dates.userPromptDateInstruction}`;

                // Aquí no se aplica operationalRule porque no es una tool_call (es RAG)
                finalCoTResult = await generateContextualSummary(history, CoT_Input, historicalSummary);
                finalPromptForLLM = promptWithContext;
            } else {
                // Fallback si no hay datos en la DB
                console.log('⚠️ No se encontró contexto en DB. Usando CoT optimista.');
                finalCoTResult = await optimisticCoTPromise;
                finalPromptForLLM = effectivePrompt;
            }

        } else {
            // --- RAMA FAST TRACK / TOOL CALL INICIAL ---
            
            // ⭐ MEJORA: Aseguramos que el CoT optimista inicial se calcule con effectivePrompt (que incluye archivos)
            console.log('⚡ Fast Track: Usando CoT inicial con effectivePrompt.');
            finalCoTResult = await optimisticCoTPromise;
            finalPromptForLLM = effectivePrompt; // Ya inicializado con archivos.

            if (intentResult.intent === 'tool_call') {
                // 3. Selección de la herramienta
                const workflowQuery = finalCoTResult?.current || originalPrompt;
                toolsToSend = await intelligentToolSelector(workflowQuery, userId);

                // ⭐ APLICACIÓN DE REGLA CRÍTICA SOLO A INTERNET SEARCH
                const internetToolUsed = toolsToSend.some(tool => tool.function.name === 'internetSearchTool');

                if (internetToolUsed) {
                    criticalOperationalRule = `\n\n[REGLA DE SÍNTESIS CRÍTICA PARA BÚSQUEDA]: Si la búsqueda de Internet devuelve datos (precios, fechas, hechos), tu PLAN DE RAZONAMIENTO debe incluir la instrucción de EXTRAER y PROPORCIONAR el dato numérico o fáctico directamente. Prohibido instruir al usuario a ir a enlaces o buscar por sí mismo. Analiza los snippets y el answerBox para encontrar el valor más directo.`;
                }

                // 4. Recálculo del CoT con instrucción de fecha y regla de síntesis (si aplica)
                let CoT_Input = effectivePrompt; // Base de entrada es effectivePrompt con archivos
                if (dates.userPromptDateInstruction) {
                    CoT_Input += dates.userPromptDateInstruction;
                }

                // Si la regla de fecha o la regla operacional fue inyectada, recalculamos el CoT
                if (dates.userPromptDateInstruction || criticalOperationalRule) {
                    // Pasar la regla operacional al parámetro
                    finalCoTResult = await generateContextualSummary(history, CoT_Input, historicalSummary, 'spa', criticalOperationalRule);
                } else {
                    // Si no hay cambios, mantenemos el CoT optimista original (que ya fue calculado con effectivePrompt)
                    finalCoTResult = await optimisticCoTPromise;
                }
            }
        }

        if (intentResult.intent === 'context_question' || intentResult.intent === 'tool_call') {
            systemPromptContent = detailedSystemPrompt;
        }
    }

    // =================================================================================
    // 🏁 EJECUCIÓN FINAL
    // =================================================================================

    // Inyección Final del CoT en el Prompt del LLM
    const cotLog = finalCoTResult?.current?.replace(/\n/g, ' ').trim() || '';
    if (cotLog) {
        finalPromptForLLM = `\n\n**(PLAN DE RAZONAMIENTO A SEGUIR ESTRICTAMENTE):** ${cotLog}\n\n${finalPromptForLLM}`;
        // ⭐ CAMBIO CRÍTICO: Imprimir el contenido completo del CoT para el debug
        console.log(`${cotLog}`);
    }

    if (systemDateInstruction) systemPromptContent += systemDateInstruction;

    console.log(`ℹ️ Respondiendo...`);

    try {
        const responseFromCiro = await askCiro(
            finalPromptForLLM,
            //@ts-ignore
            intentResult,
            userId,
            [{ role: 'system', content: systemPromptContent }],
            cotLog,
            files,
            toolsToSend,
            isModalConfirmation,
            isModalCancelled,
            confirmedAction
        );

        if (responseFromCiro && typeof responseFromCiro === 'object' && 'type' in responseFromCiro) {
            return NextResponse.json(responseFromCiro, { status: 200 });
        } else {
            return new NextResponse(responseFromCiro as ReadableStream, {
                headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Transfer-Encoding': 'chunked' },
            });
        }
    } catch (err) {
        console.error('❌ Error al invocar askCiro:', err);
        const errorStream = new ReadableStream({
            start(controller) {
                controller.enqueue(new TextEncoder().encode(`Lo siento, ocurrió un error al procesar tu solicitud: ${err instanceof Error ? err.message : String(err)}`));
                controller.close();
            }
        });
        return new NextResponse(errorStream, { status: 500 });
    }
}