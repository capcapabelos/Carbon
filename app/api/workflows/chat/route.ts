// app/api/workflows/chat/route.ts
// ============================================================
// 🚀 CHAT API UNIFICADO v2.0
// Combina: RAG + Workflows + Thinking Nativo + Slash Commands
// 
// Elimina la cadena de latencia anterior:
// detectCiroIntent → generateContextualSummary → askCiro → askBaseAI
// ============================================================

import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI, SchemaType, Tool } from '@google/generative-ai';

// Módulos internos
import type { ChatRequest, CiroIntent } from './lib/types';
import { STREAM_TERMINATOR } from './lib/types';
import { processCommands } from './lib/commands';
import { searchBrain, formatRAGContext, shouldSearchRAG } from './lib/rag';
import { processAttachments, prepareImagesForGemini } from './lib/files';
import { compressHistory, convertToPromptHistory, filterInternalMessages, generateHistorySummary } from './lib/history';
import { createUnifiedStream, createSimpleStream, stringToStream, STREAM_HEADERS } from './lib/streaming';
import { 
  buildSystemPrompt, 
  classifyIntentFast, 
  getThinkingConfig, 
  buildFinalPrompt,
  selectModel,
  getTemperature,
  getMaxOutputTokens,
} from './lib/prompts';

// ------------------------------------------------------------
// Inicialización de Gemini
// ------------------------------------------------------------
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

// ------------------------------------------------------------
// Tool para workflows
// ------------------------------------------------------------
const workflowTool: Tool = {
  functionDeclarations: [{
    name: 'trigger_workflow_execution',
    description: `Activa la ejecución de un workflow automatizado. 
Usa esto cuando el usuario quiera ejecutar una automatización, flujo de trabajo, o tarea programada.
El workflow se ejecutará en segundo plano y los resultados se mostrarán en tiempo real.`,
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        workflowId: {
          type: SchemaType.STRING,
          description: 'ID único del workflow a ejecutar (UUID)',
        },
      },
      required: ['workflowId'],
    },
  }],
};

// ------------------------------------------------------------
// POST /api/chat - Entry Point Principal
// ------------------------------------------------------------

export async function POST(req: NextRequest) {
  const startTime = Date.now();
  
  try {
    // ========================================
    // 📥 PARSEAR REQUEST
    // ========================================
    const body: ChatRequest = await req.json();
    const { 
      prompt, 
      userId, 
      assistantId = 'Ciro',
      history = [], 
      files,
      workflowId: directWorkflowId,
      isModalCancelled,
    } = body;

    // Validación básica
    if (!userId) {
      return NextResponse.json(
        { error: 'User ID is required', code: 'MISSING_USER_ID' }, 
        { status: 401 }
      );
    }

    // Manejar cancelación de modal
    if (isModalCancelled) {
      return new NextResponse(
        'Acción cancelada. ¿En qué más puedo ayudarte?', 
        { headers: { 'Content-Type': 'text/plain' } }
      );
    }

    const sanitizedPrompt = String(prompt || '').trim() || 'Hola';
    
    console.log(`\n${'='.repeat(60)}`);
    console.log(`📩 [CHAT] Nueva solicitud de ${userId}`);
    console.log(`📝 Prompt: "${sanitizedPrompt.substring(0, 80)}${sanitizedPrompt.length > 80 ? '...' : ''}"`);

    // ========================================
    // 1️⃣ PROCESAMIENTO DE COMANDOS SLASH
    // ========================================
    const { processed: processedPrompt, isCommand, commandResult } = await processCommands(
      sanitizedPrompt,
      userId
    );

    // Si es un comando built-in, devolver resultado directamente
    if (isCommand && commandResult) {
      console.log(`⚡ [CHAT] Comando ejecutado en ${Date.now() - startTime}ms`);
      return new NextResponse(commandResult, {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    // ========================================
    // 2️⃣ CLASIFICACIÓN DE INTENCIÓN (INLINE)
    // ========================================
    const intent = classifyIntentFast(processedPrompt);
    console.log(`🎯 [CHAT] Intent: ${intent}`);

    // ========================================
    // 3️⃣ PROCESAMIENTO DE ARCHIVOS ADJUNTOS
    // ========================================
    let fileContext = '';
    let imageFiles: typeof files = [];

    if (files && files.length > 0) {
      console.log(`📎 [CHAT] Procesando ${files.length} archivo(s)...`);
      const { extractedText, imageFiles: images, summary, processedCount } = await processAttachments(files);
      fileContext = extractedText;
      imageFiles = images;
      
      if (processedCount > 0) {
        console.log(`✅ [CHAT] Archivos procesados: ${summary}`);
      }
    }

    // ========================================
    // 4️⃣ BÚSQUEDA RAG (CONDICIONAL)
    // ========================================
    let ragContext = '';

    // Solo buscar si la intención lo requiere O el prompt tiene patrones RAG
    const needsRAG = intent === 'context_question' || shouldSearchRAG(processedPrompt);
    
    if (needsRAG) {
      console.log(`🔍 [CHAT] Buscando en Brain...`);
      
      const ragResult = await searchBrain({
        userId,
        assistantId,
        query: processedPrompt,
        topK: 5,
        similarityThreshold: 0.15,
        includePersonalProfile: true,
      });

      if (ragResult.chunks.length > 0) {
        ragContext = formatRAGContext(ragResult.chunks);
        console.log(`🧠 [CHAT] RAG: ${ragResult.chunks.length} chunks (similarity: ${ragResult.chunks[0]?.similarity.toFixed(2) || 'N/A'})`);
      } else {
        console.log(`🧠 [CHAT] RAG: Sin resultados relevantes`);
      }
    }

    // ========================================
    // 5️⃣ PREPARACIÓN DEL HISTORIAL
    // ========================================
    const cleanHistory = filterInternalMessages(history);
    const compressedHistory = compressHistory(cleanHistory, 16000);
    const geminiHistory = convertToPromptHistory(compressedHistory);
    
    // Generar resumen si el historial es muy largo
    const historySummary = cleanHistory.length > 10 
      ? generateHistorySummary(cleanHistory) 
      : '';

    console.log(`📜 [CHAT] Historial: ${history.length} → ${compressedHistory.length} mensajes`);

    // ========================================
    // 6️⃣ CONSTRUCCIÓN DE PROMPTS
    // ========================================
    const systemPrompt = buildSystemPrompt(intent);
    const finalPrompt = buildFinalPrompt({
      userPrompt: processedPrompt,
      ragContext,
      fileContext,
      historySummary,
    });

    // ========================================
    // 7️⃣ CONFIGURACIÓN DE GEMINI
    // ========================================
    const modelName = selectModel(intent);
    const { thinkingBudget, shouldUseThinking } = getThinkingConfig(intent);
    const temperature = getTemperature(intent);
    const maxOutputTokens = getMaxOutputTokens(intent);
    
    // Construir configuración de generación
    const generationConfig: any = {
      temperature,
      maxOutputTokens,
    };

    // Añadir thinking config si corresponde (solo Gemini 2.5+)
    if (shouldUseThinking && thinkingBudget > 0) {
      generationConfig.thinkingConfig = {
        thinkingBudget,
      };
      console.log(`🧠 [CHAT] Thinking: ${thinkingBudget} tokens`);
    }

    // Crear modelo con configuración
    const model = genAI.getGenerativeModel({
      model: modelName,
      systemInstruction: systemPrompt,
      generationConfig,
      // Solo incluir tools si es tool_call
      ...(intent === 'tool_call' ? { tools: [workflowTool] } : {}),
    });

    // ========================================
    // 8️⃣ PREPARAR CONTENIDO MULTIMODAL
    // ========================================
    const messageParts: any[] = [{ text: finalPrompt }];

    // Añadir imágenes si hay
    if (imageFiles && imageFiles.length > 0) {
      const geminiImages = prepareImagesForGemini(imageFiles);
      messageParts.push(...geminiImages);
      console.log(`🖼️ [CHAT] ${imageFiles.length} imagen(es) adjuntas`);
    }

    // ========================================
    // 9️⃣ INICIAR CHAT Y STREAM
    // ========================================
    console.log(`🚀 [CHAT] Iniciando stream con ${modelName}...`);
    console.log(`⏱️ [CHAT] Setup completado en ${Date.now() - startTime}ms`);
    
    const chat = model.startChat({ history: geminiHistory });
    const result = await chat.sendMessageStream(messageParts);

    // ========================================
    // 🔟 CREAR STREAM UNIFICADO
    // ========================================
    let outputStream: ReadableStream;

    if (intent === 'tool_call') {
      // Stream unificado con soporte Redis para workflows
      outputStream = createUnifiedStream({
        geminiStream: result.stream,
        userId,
        directWorkflowId,
        onError: (error) => {
          console.error('[CHAT] Error en stream unificado:', error);
        },
      });
    } else {
      // Stream simple sin Redis (más rápido para respuestas normales)
      outputStream = createSimpleStream(result.stream);
    }

    console.log(`${'='.repeat(60)}\n`);

    return new NextResponse(outputStream, {
      headers: STREAM_HEADERS,
    });

  } catch (error: any) {
    console.error('💥 [CHAT] Error crítico:', error);
    
    // Determinar tipo de error para mejor mensaje
    let errorMessage = 'Error interno del servidor';
    let statusCode = 500;
    
    if (error.message?.includes('API key')) {
      errorMessage = 'Error de configuración del servidor';
      statusCode = 503;
    } else if (error.message?.includes('rate limit')) {
      errorMessage = 'Demasiadas solicitudes, intenta de nuevo en unos segundos';
      statusCode = 429;
    } else if (error.message?.includes('context length')) {
      errorMessage = 'El mensaje es demasiado largo, intenta con uno más corto';
      statusCode = 400;
    }
    
    return NextResponse.json(
      { 
        error: errorMessage,
        code: 'CHAT_ERROR',
        details: process.env.NODE_ENV === 'development' ? error.message : undefined,
      },
      { status: statusCode }
    );
  }
}

// ------------------------------------------------------------
// GET /api/chat - Health Check e Info
// ------------------------------------------------------------

export async function GET() {
  return NextResponse.json({
    status: 'ok',
    version: '2.0.1',
    timestamp: new Date().toISOString(),
    features: [
      'unified-streaming',
      'rag-search',
      'workflow-execution',
      'slash-commands',
      'file-processing',
      'multimodal-images',
      'history-compression',
    ],
    models: {
      default: 'gemini-2.0-flash',
      thinking: false, // Disponible cuando Gemini 2.5 esté GA
      maxContextTokens: 1048576, // 1M tokens para Gemini 2.0
    },
    intents: ['tool_call', 'fast_question', 'context_question'],
    supportedFiles: [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain',
      'text/csv',
      'image/jpeg',
      'image/png',
      'image/webp',
    ],
  });
}

// ------------------------------------------------------------
// OPTIONS /api/chat - CORS Preflight
// ------------------------------------------------------------

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400',
    },
  });
}
