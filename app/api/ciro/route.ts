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
// ⚙️ MANEJO DE ARCHIVOS ADJUNTOS (OPTIMIZADO PARA GEMINI)
// =========================================================================

const MAX_CONTEXT_CHARS = 100000;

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
    let suggestedFilter: { type: string; value: string } | undefined;
    const lowerPrompt = prompt.toLowerCase();

    if (
        lowerPrompt.includes('perro') || lowerPrompt.includes('mascota') || lowerPrompt.includes('nombre')
    ) {
        suggestedFilter = { type: 'category', value: 'personal_profile' };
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
        const { chunks } = await searchRelevantChunks({
            userId: userId,
            assistantId: (filter?.value === 'personal_profile') ? 'global' : assistantId,
            query: sanitizedQuery,
            topK: 5,
            similarityThreshold: 0.15
        });

        if (!chunks || chunks.length === 0) return '';

        return chunks
            .slice(0, 3)
            .map(c => `[DATOS RECUPERADOS]: ${c.content}`)
            .join('\n\n');

    } catch (error) {
        console.error("❌ Error en getBrainContextForQuery:", error);
        return "";
    }
}


// --- PROMPTS DE SISTEMA ---
const generalSystemPrompt = `I am Ciro, an advanced language model. Always provide long, elaborate and deeply reasoned responses using appropriate emojis and Markdown. Respond always in the language the user is speaking.`;

// =================================================================================
// 🚀 CONTROLADOR PRINCIPAL MIGRADO A GEMINI
// =================================================================================
export async function POST(req: NextRequest) {
    console.log('>>>> INICIO DE PROCESAMIENTO DE SOLICITUD CIRO (GEMINI STACK) <<<<');

    const { prompt, userId, assistantId, history, files, isModalConfirmation, isModalCancelled, confirmedAction } = await req.json() as CiroRequest;

    if (!userId) return NextResponse.json({ error: 'User ID is missing.' }, { status: 401 });
    
    if (isModalCancelled) {
        return new NextResponse("Action cancelled. I am here for whatever you need.", { headers: { 'Content-Type': 'text/plain' } });
    }

    const effectiveAssistantId = assistantId || 'Ciro';
    let effectivePrompt = String(prompt || '').trim() || 'Hola.';

    // 1. LECTURA DE ARCHIVOS
    if (files && files.length > 0) {
        let extractedText = '';
        for (const file of files) {
            let text = '';
            if (file.type.includes('pdf')) text = await extractTextFromPdf(file.base64);
            else if (file.type.includes('word')) text = await extractTextFromDocx(file.base64);
            else if (file.type.includes('sheet')) text = await extractTextFromXlsx(file.base64);
            else if (file.type.includes('text')) text = decodeBase64(file.base64).toString('utf8');

            if (text.length > 0) {
                extractedText += `\n--- [CONTEXTO: ${file.name}] ---\n${text.substring(0, MAX_CONTEXT_CHARS)}\n`;
            }
        }
        effectivePrompt = `${extractedText}\n\n${effectivePrompt}${getAttachmentDescription(files)}`;
    }

    const lastSummaryMessage = history.find(msg => typeof msg.content === 'string' && msg.content.startsWith('**Resumen interno:**'));
    let historicalSummary = lastSummaryMessage ? String(lastSummaryMessage.content).replace('**Resumen interno:**', '').trim() : '';

    // 2. DETECCIÓN DE INTENCIÓN Y RAZONAMIENTO (CoT)
    const intentResult = await detectCiroIntent(effectivePrompt, true, '');
    const finalCoTResult = await generateContextualSummary(history, effectivePrompt, historicalSummary);
    const cotLog = finalCoTResult?.current || '';

    // LOG DEL PENSAMIENTO EN TERMINAL
    if (cotLog) {
        console.log('\n\x1b[36m%s\x1b[0m', '🧠 [CIRO THINKING BLUEPRINT]:');
        console.log('\x1b[90m%s\x1b[0m', '--------------------------------------------------');
        console.log(cotLog);
        console.log('\x1b[90m%s\x1b[0m', '--------------------------------------------------\n');
    }

    let toolsToSend: Tool[] = [];
    let finalPromptForLLM = `\n\n**(PLAN DE RAZONAMIENTO):** ${cotLog}\n\n${effectivePrompt}`;

    if (intentResult.intent === 'tool_call') {
        toolsToSend = await intelligentToolSelector(cotLog || effectivePrompt, userId);
        console.log('🛠️ Herramientas seleccionadas:', toolsToSend.map(t => t.function.name));
    }

    try {
        console.log(`ℹ️ Invocando respuesta Gemini Stack...`);

        const responseFromCiro = await askCiro(
            finalPromptForLLM,
            //@ts-ignore
            intentResult,
            userId,
            history,
            generalSystemPrompt,
            files,
            toolsToSend,
            isModalConfirmation,
            isModalCancelled,
            confirmedAction
        );

        // ✅ CORRECCIÓN CRÍTICA DE TIPOS (Evita TypeError: stream.getReader is not a function)
        
        // 1. Si es un objeto (JSON de Modal o Error), no es un stream.
        if (responseFromCiro && typeof responseFromCiro === 'object' && !((responseFromCiro as any) instanceof ReadableStream)) {
            console.log("📦 Devolviendo objeto JSON (Modal Action/Result)");
            return NextResponse.json(responseFromCiro, { status: 200 });
        }

        // 2. Si es un String (Ciro respondió de forma síncrona), lo envolvemos en un stream para el frontend.
        if (typeof responseFromCiro === 'string') {
            console.log("📝 Devolviendo respuesta de texto síncrona");
            const encoder = new TextEncoder();
            const stringStream = new ReadableStream({
                start(controller) {
                    controller.enqueue(encoder.encode(responseFromCiro));
                    controller.close();
                }
            });
            return new NextResponse(stringStream, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        }

        // 3. Si es un ReadableStream real (éxito de streaming suave)
        console.log("💧 Iniciando pipe de streaming fluido...");
        const stream = responseFromCiro as ReadableStream;
        const encoder = new TextEncoder();

        const customStream = new ReadableStream({
            async start(controller) {
                if (!stream.getReader) {
                    controller.enqueue(encoder.encode(String(stream)));
                    controller.close();
                    return;
                }
                const reader = stream.getReader();
                try {
                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        const chunk = typeof value === 'string' ? encoder.encode(value) : value;
                        controller.enqueue(chunk);
                    }
                } catch (err) {
                    console.error('❌ Error en el stream reader:', err);
                    controller.error(err);
                } finally {
                    controller.close();
                }
            }
        });

        return new NextResponse(customStream, {
            headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-cache, no-transform',
                'X-Content-Type-Options': 'nosniff',
                'Connection': 'keep-alive',
                'Transfer-Encoding': 'chunked',
            },
        });

    } catch (err) {
        console.error('❌ Error final en route:', err);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}