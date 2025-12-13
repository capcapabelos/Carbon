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
// ⚠️ Importación ajustada, ya que no tenemos acceso a la implementación real:
// Suponemos que la función de búsqueda ahora toma un filtro de metadatos.
// import { getBrainContext, getBrainContextForQuery } from '@/lib/brain/getBrainContext'; 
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

// ⭐️ Tipo de Consulta para RAG Fusion, incluyendo filtro opcional
interface RAGQuery {
    query: string;
    filter?: { type: string; value: string };
}


// --- SIMULACIÓN DE FUNCIONES DE RAG FUSION (MODIFICADAS) ---

/**
 * Simula un pequeño LLM que reescribe la consulta del usuario en múltiples perspectivas 
 * y sugiere un filtro si la consulta es de naturaleza personal/transaccional.
 */
async function generateQueryPerspectives(prompt: string): Promise<RAGQuery[]> {
    console.log(`🤖 Generando perspectivas de consulta para RAG Fusion...`);
    
    // ⭐ Lógica de Detección de Intención Personal / Tipo de Dato
    let suggestedFilter: { type: string; value: string } | undefined;
    
    const lowerPrompt = prompt.toLowerCase();
    
    if (lowerPrompt.includes('perro') || lowerPrompt.includes('mascota') || lowerPrompt.includes('nombre de mi') || lowerPrompt.includes('mi cumpleaños')) {
        // Si detectamos palabras clave de perfil, sugerimos filtrar por "profile"
        suggestedFilter = { type: 'category', value: 'personal_profile' };
        console.log(`🏷️ Filtro sugerido: ${suggestedFilter.type}=${suggestedFilter.value}`);
    } else if (lowerPrompt.includes('reembolso') || lowerPrompt.includes('pago') || lowerPrompt.includes('factura')) {
        suggestedFilter = { type: 'category', value: 'transactional' };
    }


    // Generación de Queries para RAG Fusion
    const alternativeQueries: RAGQuery[] = [
        { query: prompt, filter: suggestedFilter }, 
        { query: `Reformula la pregunta sobre: ${prompt}`, filter: suggestedFilter }, 
        { query: `Palabras clave relevantes para buscar el contexto: ${prompt}`, filter: suggestedFilter }
    ];
    
    return alternativeQueries;
}

/**
 * Simula la búsqueda de contexto para una única query, ahora aceptando un filtro.
 */
async function getBrainContextForQuery({ query, filter }: RAGQuery, userId: string): Promise<string> {
    const sanitizedQuery = String(query || 'Contexto general para embedding').trim();
    if (sanitizedQuery.length < 5) {
        return '';
    }
    
    const filterDesc = filter ? `[FILTRO: ${filter.type}=${filter.value}]` : '';

    // Aquí, en el código real (searchRelevantChunks.ts), el filtro se pasaría
    // al RPC de Supabase para reducir el espacio de búsqueda ANTES del match vectorial.
    console.log(`🔍 Buscando contexto ${filterDesc} para: "${sanitizedQuery.substring(0, 50)}..."`);
    
    // Simulación del Contexto Recuperado:
    if (filter && filter.value === 'personal_profile') {
        // Simulamos que el filtro funcionó y encontró el dato personal
        return `[CONTEXTO RECUPERADO DEL BRAIN (PERFIL PERSONAL): El nombre de su perro es Tobías, y su cumpleaños es en noviembre.]`;
    }

    return `[CONTEXTO RECUPERADO DEL BRAIN PARA LA CONSULTA: ${sanitizedQuery}]`;
}


// --- FUNCIONES DE EXTRACCIÓN DE TEXTO (Se mantienen) ---
const decodeBase64 = (base64: string) => { /* ... */ return Buffer.from(encoded, 'base64'); }
async function extractTextFromPdf(base64: string): Promise<string> { /* ... */ return ""; }
async function extractTextFromDocx(base64: string): Promise<string> { /* ... */ return ""; }
async function extractTextFromXlsx(base64: string): Promise<string> { /* ... */ return ""; }
const getAttachmentDescription = (files: CiroRequest['files']) => { /* ... */ return ''; };
// --- PROMPTS MODULARES (Se mantienen) ---
const generalSystemPrompt = `I am Ciro...`;
const detailedSystemPrompt = `I am Ciro...`;
const modalConfirmationSystemPrompt = `You have just successfully executed a tool/function requested by the user....`;
const withTimeout = <T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> => { return promise; };
const getSystemPromptExtensions = (intent: { intent: string }) => { /* ... */ return { systemDateInstruction: '', userPromptDateInstruction: '' }; }

// --- FUNCIÓN POST PRINCIPAL ---
export async function POST(req: NextRequest) {
    console.log('>>>> INICIO DE PROCESAMIENTO DE SOLICITUD CIRO <<<<');
    const { prompt, userId, history, files, isModalConfirmation, isModalCancelled, confirmedAction } = await req.json() as CiroRequest;

    if (!userId) {
        return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
    }
    
    if (isModalCancelled) {
        console.log('✅ Modal cancelado por el usuario. Respondiendo de forma simple y práctica.');
        const responseText = "Action cancelled. I am here for whatever you need.";
        return new NextResponse(responseText, { headers: { 'Content-Type': 'text/plain' } });
    }

    // ⭐ CORRECCIÓN DEFENSA: Aseguramos que prompt sea una string válida o un valor seguro.
    const originalPrompt = String(prompt || '').trim();

    if (!originalPrompt && (!files || files.length === 0) && !isModalConfirmation) {
        return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
    }
    
    // --- LÓGICA DE EXTRACCIÓN DE TEXTO (Omitida para brevedad, no hay cambios) ---
    let extractedText = '';
    // ... Lógica de extracción de archivos
    
    let effectivePrompt = originalPrompt.length > 0 ? originalPrompt : 'Hola.';
    const attachmentContext = getAttachmentDescription(files);

    // ... Lógica de inyección de contexto de archivos (sin cambios) ...

    // ... Lógica de Historial y Resumen (sin cambios) ...
    const lastSummaryMessage = history.find(msg => msg.role === 'assistant' && typeof msg.content === 'string' && msg.content.startsWith('**Resumen interno:**'));
    let historicalSummary = '';
    if (lastSummaryMessage && typeof lastSummaryMessage.content === 'string') {
        historicalSummary = lastSummaryMessage.content.replace('**Resumen interno:**', '').trim();
    }
    
    // ----------------------------------------------------
    // ⭐ 🔑 CAMBIO CRÍTICO: RAG FUSION Asíncrono Condicional con Metadatos
    // ----------------------------------------------------
    
    // 1. Lanzar detección de intención y CoT en PARALELO.
    const intentPromise = detectCiroIntent(effectivePrompt, true, ''); 
    const cotPromisePrepped = generateContextualSummary(history, effectivePrompt, historicalSummary);

    console.log('🚀 Iniciando Detección de Intención y CoT en PARALELO...');

    // 2. Esperamos a que la intención termine.
    const intent = await intentPromise;

    // 3. LÓGICA RAG FUSION ASÍNCRONO:
    let brainContextPromise: Promise<string[]> | null = null;
    
    if (intent.intent === 'context_question') {
        // a. Generar múltiples consultas CON filtros (RAG Fusion - Multi-Query)
        const queries = await generateQueryPerspectives(originalPrompt);
        
        console.log(`🧠 Intención de Contexto detectada. Iniciando RAG FUSION (Busca en ${queries.length} frentes) ASÍNCRONAMENTE.`);

        // b. Crear un array de promesas de búsqueda, una por cada consulta CON SU FILTRO.
        const searchPromises = queries.map(queryObj => getBrainContextForQuery(queryObj, userId));

        // c. Asignar el array de promesas al 'brainContextPromise'.
        brainContextPromise = Promise.all(searchPromises); 
    }

    // 4. Manejo del CoT (sin cambios)
    const { userPromptDateInstruction, systemDateInstruction } = getSystemPromptExtensions(intent);
    let CoT_Query_Context = effectivePrompt;
    CoT_Query_Context = `${CoT_Query_Context}${userPromptDateInstruction}`;

    let cotResult;
    if (userPromptDateInstruction.length > 0) {
         console.log('⚠️ Detectada Tool Call. Relanzando/Esperando CoT con fecha.');
         cotResult = await generateContextualSummary(history, CoT_Query_Context, historicalSummary);
    } else {
        cotResult = await cotPromisePrepped;
    }
    
    console.log(`✅ Detección de Intención ('${intent.intent}') y CoT terminados.`);
    
    let cleanedCoTLog = '';
    let currentQuerySummary: { current: string } | null = cotResult;

    if (currentQuerySummary) {
        cleanedCoTLog = currentQuerySummary.current.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
    } else {
        console.log('⚠️ La generación del Plan de Razonamiento (CoT) falló o devolvió un valor nulo.');
    }
    
    // 5. SINCRONIZACIÓN DEL RAG FUSION: Esperar el array de resultados RAG.
    let brainContext: string = '';
    if (brainContextPromise) {
        try {
            const allContexts = await brainContextPromise;
            // Combina los chunks recuperados (simulando RRF/Reciprocal Rank Fusion)
            brainContext = allContexts.filter(c => c.length > 0).join('\n---\n'); 
            console.log(`✅ Contexto del Brain FUSION recuperado. Combinado de ${allContexts.length} búsquedas.`);
        } catch (e) {
            console.error('❌ Error al recuperar el contexto del Brain con RAG Fusion:', e);
        }
    }

    
    // ----------------------------------------------------
    // 🔑 Construcción del Prompt Final (Inyección del Brain Context y CoT)
    // ----------------------------------------------------
    
    let systemPromptContent: string;
    
    if (intent.intent === 'context_question' || intent.intent === 'tool_call') {
        systemPromptContent = detailedSystemPrompt;
    } else {
        systemPromptContent = generalSystemPrompt;
    }
    
    let finalSystemPromptContent = systemPromptContent;
    
    // ⭐ Inyectar la fecha en el System Prompt SOLO si es necesario 
    if (systemDateInstruction.length > 0) {
        finalSystemPromptContent = `${finalSystemPromptContent}${systemDateInstruction}`;
    }
    
    // ⭐ INYECCIÓN DEL RAG FUSION: Se añade al effectivePrompt primero.
    if (brainContext.length > 0) {
        const brainInstruction = `\n\n**CONTEXTO DEL BRAIN RECUPERADO (ALTO VALOR - RAG FUSION):**\n${brainContext}\n\n`;
        effectivePrompt = `${brainInstruction}${effectivePrompt}`; 
        console.log('🧠 Contexto de RAG FUSION inyectado en el effectivePrompt.');
    }


    // ⭐ Inyectamos el Plan de Razonamiento (CoT) en el effectivePrompt.
    if (cleanedCoTLog.length > 0) {
        const CoT_Final_Instruction = `\n\n**(PLAN DE RAZONAMIENTO A SEGUIR ESTRICTAMENTE):** ${cleanedCoTLog}\n\n`;
        effectivePrompt = `${CoT_Final_Instruction}${effectivePrompt}`; // Prepend al prompt del usuario
        console.log(`[${cleanedCoTLog}]`);
        console.log('🧠 Plan de Razonamiento (CoT) movido al PROMPT del usuario.');
    }


    const finalSystemPrompt: ChatMessage = {
        role: 'system',
        content: finalSystemPromptContent
    };

    // ----------------------------------------------------
    // ⭐ 6. INVOCACIÓN FINAL DEL LLM - Con Contexto Aumentado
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
            const responseFromCiro = await askCiro(
                effectivePrompt, // effectivePrompt ahora contiene CoT, Brain Context y Archivos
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
                    headers: { 
                        'Content-Type': 'text/plain; charset=utf-8', 
                        'Transfer-Encoding': 'chunked' 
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