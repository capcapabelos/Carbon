// app/api/thalia/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { askThalia } from '@/lib/ai/clients/askThalia';
import { detectThaliaIntent } from '@/lib/ai/intent/thalia';
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import { selectRelevantTools } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';

interface SummarizeMessage {
    role: 'user' | 'assistant';
    content: string;
}

interface ThaliaRequest {
    prompt: string;
    userId: string;
    history: ChatMessage[];
    files?: {
        base64: string;
        name: string;
        type: string;
    }[];
}

interface AssistantSettings {
    tone: 'friendly' | 'professional' | 'playful' | 'direct';
    detailed: boolean;
}

export async function POST(req: NextRequest) {
    const { prompt, userId, history, files } = await req.json() as ThaliaRequest;

    if (!userId) {
        return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
    }

    if (!prompt && (!files || files.length === 0)) {
        return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
    }

    const effectivePrompt = prompt || (files && files.length > 0 ? `Analiza los ${files.length} adjuntos.` : 'Hola.');

    const intent = detectThaliaIntent(effectivePrompt, true);

    let assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true };
    try {
        const { data, error } = await supabaseAdmin
            .from('assistant_settings')
            .select('tone, detailed')
            .eq('user_id', userId)
            .eq('assistant_id', 'thalia')
            .single();

        if (error && error.code !== 'PGRST116') {
            console.warn(`⚠️ Error fetching assistant_settings for Thalia from Supabase:`, error);
        } else if (data) {
            assistantSettings = data;
        }
    } catch (err) {
        console.error('❌ Error general al intentar obtener assistant_settings para Thalia:', err);
    }

    const processedClientHistory: SummarizeMessage[] = history
        ? history
            .filter((msg: ChatMessage) => msg.role === 'user' || msg.role === 'assistant')
            .map((msg: ChatMessage) => {
                let textContent: string;
                if (Array.isArray(msg.content)) {
                    const textPart = msg.content.find((part): part is { type: 'text', text: string } => part.type === 'text');
                    textContent = textPart ? textPart.text : '';
                } else {
                    textContent = msg.content;
                }

                return {
                    role: msg.role === 'user' ? 'user' : 'assistant',
                    content: textContent,
                };
            })
        : [];

    const userMessagesInHistory = processedClientHistory.filter((msg: SummarizeMessage) => msg.role === 'user').length;
    const chatHistoryLength = userMessagesInHistory;

    let finalHistoryForLLM: ChatMessage[] = [];

    if (processedClientHistory.length > 0) {
        if (processedClientHistory.length > 2) {
            console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Thalia...`);
            finalHistoryForLLM = await summarizeChatHistory(processedClientHistory);
            console.log('✅ API: Historial FINAL "papilla" para Thalia:', finalHistoryForLLM);
        } else {
            finalHistoryForLLM = processedClientHistory.map(msg => {
                return {
                    role: msg.role as Role,
                    content: msg.content
                }
            }) as ChatMessage[];
            console.log('✅ API: Historial para Thalia enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
        }
    }

    let systemPrompt = '';

    systemPrompt = await getSystemPromptWithBrain({
        assistantId: 'thalia',
        roleDescription: 'an AI assistant specialized in ecommerce operations and management',
        tone: assistantSettings.tone,
        detailed: assistantSettings.detailed,
        userId,
        prompt: effectivePrompt,
        isFirstMessage: chatHistoryLength === 0,
        chatHistoryLength: chatHistoryLength,
        accountStoreKey: 'blue',
    });

    // ⭐⭐⭐ INICIO: Modificaciones para Thalia (igual que otros asistentes) ⭐⭐⭐
    // 1. Instrucciones sobre archivos adjuntos en el systemPrompt
    if (files && files.length > 0) {
        const fileDescriptions = files.map(file => {
            return `"${file.name}" (tipo: ${file.type})`;
        }).join(', ');
        systemPrompt += `\n\nINSTRUCCIONES CLAVE SOBRE ARCHIVOS: El usuario ha proporcionado los siguientes archivos adjuntos: ${fileDescriptions}. Si el usuario te pide realizar una acción con estos archivos que requiera su contenido (ej. subir a Drive, adjuntar a una publicación), **TIENES DISPONIBLE el contenido en Base64 de estos archivos**. Al llamar a la herramienta pertinente (ej. 'uploadGoogleDriveFile', 'createInstagramPost', 'createFacebookPagePost', 'createLinkedInPost'), debes usar el 'filename', 'mime_type' y, crucialmente, el **'content_base64' REAL del archivo adjunto correspondiente**. NO uses placeholders como '<contenido en Base64 de la imagen>'; usa los datos reales que se te han proporcionado implícitamente a través de los adjuntos.`;
    }

    // 2. Instrucciones para el LLM si no se seleccionan herramientas
    let toolsToSend: Tool[] = [];
    toolsToSend = await selectRelevantTools(effectivePrompt);
    console.log(`⚙️ Se han seleccionado ${toolsToSend.length} herramientas relevantes para el LLM principal.`);
    if (toolsToSend.length === 0) {
        console.warn("⚠️ No se seleccionaron herramientas relevantes. El LLM principal responderá sin herramientas.");
        systemPrompt += `\n\nINSTRUCCIONES CLAVE: No se encontró ninguna herramienta relevante para la solicitud del usuario. Por favor, responde con honestidad sobre tus capacidades actuales. Si la acción solicitada requiere una herramienta o información específica que no posees o no pudiste obtener, explícaselo al usuario de forma clara y ofrece alternativas o pídeles la información necesaria. Evita afirmar que has realizado una acción si no se ha ejecutado una herramienta.`;
    }
    // ⭐⭐⭐ FIN: Modificaciones para Thalia ⭐⭐⭐

    try {
        // Asegúrate de que askThalia también acepte 'files' y 'tools' como parámetros,
        // y que los pase correctamente a askBaseAI si es su siguiente capa.
        const stream = await askThalia(effectivePrompt, intent, userId, finalHistoryForLLM, systemPrompt, files, toolsToSend);

        return new NextResponse(stream, {
            headers: {
                'Content-Type': 'text/plain',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
        });
    } catch (err) {
        console.error('❌ Thalia API error:', err);
        const errorStream = new ReadableStream({
            start(controller) {
                controller.enqueue(new TextEncoder().encode(`Lo siento, ocurrió un error al procesar tu solicitud: ${err instanceof Error ? err.message : String(err)}`));
                controller.close();
            }
        });
        return new NextResponse(errorStream, {
            headers: {
                'Content-Type': 'text/plain',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
            status: 500
        });
    }
}