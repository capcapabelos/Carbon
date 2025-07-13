// app/api/ciro/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server'; // Asumo que usas Clerk para autenticación
import { askCiro } from '@/lib/ai/clients/askCiro';
import { detectCiroIntent } from '@/lib/ai/intent/ciro';
// ❌ ELIMINA: Ya no necesitamos la importación de 'sql' de @vercel/postgres
// import { sql } from '@vercel/postgres';
// ✅ AÑADE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types'; 

// Definimos un tipo local para asegurar que los mensajes que se pasan a summarizeChatHistory
// solo tengan roles 'user' o 'assistant', como lo espera esa función.
interface SummarizeMessage {
  role: 'user' | 'assistant';
  content: string;
}

// ⭐ CAMBIO CLAVE AQUÍ: NUEVA INTERFAZ PARA EL BODY DE LA SOLICITUD CON ARCHIVOS (PLURAL)
interface CiroRequest {
  prompt: string;
  userId: string;
  history: ChatMessage[]; // Mantenemos ChatMessage para el historial general
  files?: { // CAMBIO: Ahora es un array opcional de archivos
    base64: string;
    name: string;
    type: string;
  }[]; // Array de adjuntos
}

// Opcional: Define un tipo para las configuraciones del asistente
interface AssistantSettings {
  tone: 'friendly' | 'professional' | 'playful' | 'direct';
  detailed: boolean;
}

export async function POST(req: NextRequest) {
  // ⭐ CAMBIO CLAVE AQUÍ: Desestructurar 'files' en plural
  const { prompt, userId, history, files } = await req.json() as CiroRequest;

  // ⭐ CAMBIO: Si no hay prompt ni archivos, es un error
  if (!prompt && (!files || files.length === 0)) {
    return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
  }

  // Define un prompt efectivo si solo hay un archivo o solo hay archivos sin prompt
  // Si no hay prompt, pero hay archivos, creamos un prompt por defecto.
  const effectivePrompt = prompt || (files && files.length > 0 ? `Analiza los ${files.length} adjuntos.` : 'Hola.');

  const intent = detectCiroIntent(effectivePrompt, true); // Usa effectivePrompt

  let assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true }; // Valores por defecto

  try {
    // CAMBIO CLAVE: Migración de `await sql` a `supabaseAdmin.from().select().single()`
    const { data, error } = await supabaseAdmin
      .from('assistant_settings') // Nombre de tu tabla de configuraciones
      .select('tone, detailed')
      .eq('user_id', userId)
      .eq('assistant_id', 'ciro') // Asegúrate que el assistant_id es 'ciro' aquí
      .single();

    if (error && error.code !== 'PGRST116') { // PGRST116 = no rows found (expected if no custom settings)
      console.warn(`⚠️ Error fetching assistant_settings for Ciro from Supabase:`, error);
      // Si hay un error real (no solo no encontrado), puedes decidir cómo manejarlo.
      // Por ahora, simplemente se usa el valor por defecto de assistantSettings.
    } else if (data) {
      assistantSettings = data;
    }
  } catch (err) {
    console.error('❌ Error general al intentar obtener assistant_settings para Ciro:', err);
    // En caso de error inesperado, mantenemos los valores por defecto
  }

  // ⭐ CAMBIO: DETECTAR SI EL MENSAJE ES TRIVIAL (ahora solo si no hay archivos adjuntos)
  const isTrivialPrompt = (!files || files.length === 0) && /gracias|ok|vale|de nada|perfecto|👌|👍|😊|entendido/i.test(effectivePrompt.trim());

  // ✅ CLAVE: Procesar el historial recibido del cliente y asegurar los tipos.
  // Filtramos y TRANSFORAMOS el historial para que coincida con el tipo esperado por summarizeChatHistory.
  const processedClientHistory: SummarizeMessage[] = history
    ? history
        .filter((msg: ChatMessage) => msg.role === 'user' || msg.role === 'assistant')
        .map((msg: ChatMessage) => {
          let textContent: string;
          // ⭐ LÓGICA DE EXTRACCIÓN DE TEXTO PARA SUMMARIZEMESSAGE
          if (Array.isArray(msg.content)) {
            // Si el contenido es un array (multimodal), buscamos la parte de texto
            const textPart = msg.content.find((part): part is { type: 'text', text: string } => part.type === 'text');
            textContent = textPart ? textPart.text : ''; // Si no hay texto, será vacío
          } else {
            // Si el contenido ya es una cadena, lo usamos directamente
            textContent = msg.content;
          }

          return {
            role: msg.role === 'user' ? 'user' : 'assistant',
            content: textContent, // Ahora 'content' es definitivamente un string
          };
        })
    : [];

  const userMessagesInHistory = processedClientHistory.filter((msg: SummarizeMessage) => msg.role === 'user').length;
  const chatHistoryLength = userMessagesInHistory;
  // --------------------------------------------------------

  // ✅ LÓGICA DE RESUMEN "PAPILLA" EN EL BACKEND:
  let finalHistoryForLLM: ChatMessage[] = [];

  // Si no es un prompt trivial Y hay historial para resumir
  if (!isTrivialPrompt && processedClientHistory.length > 0) {
      // Si el historial tiene más de 2 mensajes (U, A, U), ya lo consideramos apto para "papilla"
      if (processedClientHistory.length > 2) {
          console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Ciro...`);
          finalHistoryForLLM = await summarizeChatHistory(processedClientHistory);
          console.log('✅ API: Historial FINAL "papilla" para Ciro:', finalHistoryForLLM);
      } else {
          // Si el historial es 1 o 2 mensajes (ej. [U1] o [U1, A1]), se pasa tal cual.
          // Aquí necesitamos mapear explícitamente para asegurar que el tipo sea ChatMessage[]
          // y manejar el content multimodal adecuadamente
          finalHistoryForLLM = processedClientHistory.map(msg => {
            // Nota: Aquí msg.content ya es string debido al procesamiento anterior
            return {
              role: msg.role as Role, // Aseguramos el tipo Role
              content: msg.content // Aquí msg.content es string
            }
          }) as ChatMessage[]; // Aserción para asegurar que finalHistoryForLLM sea ChatMessage[]
          console.log('✅ API: Historial para Ciro enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }

  let systemPrompt = '';

  // Genera el systemPrompt dinámico
  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'ciro',
      roleDescription: 'an SEO and performance AI assistant for ecommerce stores',
      tone: assistantSettings.tone, // Usar el tono de las settings obtenidas
      detailed: assistantSettings.detailed, // Usar detailed de las settings obtenidas
      userId,
      prompt: effectivePrompt, // Usa effectivePrompt
      isFirstMessage: chatHistoryLength === 0,
      chatHistoryLength: chatHistoryLength,
      accountStoreKey: 'blue',
    });
  } else {
    systemPrompt = `You are Ciro, an SEO and performance AI assistant for ecommerce stores. Use a warm, friendly and helpful tone.`;
  }

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  try {
    // ⭐ CAMBIO CLAVE: askCiro ahora espera el array de 'files'
    const stream = await askCiro(effectivePrompt, intent, finalHistoryForLLM, systemPrompt, files);
    
    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (err) {
    console.error('❌ Ciro API error:', err);
    return NextResponse.json({ error: 'AI request failed' }, { status: 500 });
  }
}