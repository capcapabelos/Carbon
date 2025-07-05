// app/api/assistant/thalia/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askThalia } from '@/lib/ai/clients/askThalia';
import { detectThaliaIntent } from '@/lib/ai/intent/thalia';
import { sql } from '@vercel/postgres';
import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types'; // Importa Role y ContentPart

// Define un tipo local para asegurar que los mensajes que se pasan a summarizeChatHistory
// solo tengan roles 'user' o 'assistant', como lo espera esa función.
interface SummarizeMessage {
  role: 'user' | 'assistant';
  content: string;
}

// Interfaz para el body de la solicitud con archivo
interface ThaliaRequest {
  prompt: string;
  userId: string;
  history: ChatMessage[]; // Mantenemos ChatMessage para el historial general
  file?: { // Opcional, si se adjunta un archivo
    base64: string;
    name: string;
    type: string;
  };
}

export async function POST(req: NextRequest) {
  const { prompt, userId, history, file } = await req.json() as ThaliaRequest; // Usa ThaliaRequest

  if (!prompt && !file) { // Si no hay prompt ni archivo, es un error
    return NextResponse.json({ error: 'Missing prompt or file' }, { status: 400 });
  }

  // Define un prompt efectivo si solo hay un archivo
  const effectivePrompt = prompt || (file ? `Analiza este ${file.type.split('/')[0]} adjunto llamado "${file.name}".` : 'Hola.');

  const intent = detectThaliaIntent(effectivePrompt, true); // Usa effectivePrompt

  let tone = 'friendly';
  let detailed = true;

  try {
    const { rows } = await sql`
      SELECT tone, detailed
      FROM assistant_settings
      WHERE user_id = ${userId} AND assistant_id = 'thalia'
      LIMIT 1
    `;
    if (rows.length > 0) {
      tone = rows[0].tone || tone;
      detailed = rows[0].detailed ?? detailed;
    }
  } catch (err) {
    console.warn('⚠️ No assistant_settings found for Thalia:', err);
  }

  // Detecta si el mensaje es trivial (ahora solo si no hay archivo adjunto)
  const isTrivialPrompt = !file && /gracias|ok|vale|de nada|perfecto|👌|👍|😊|entendido/i.test(effectivePrompt.trim());

  // Procesa el historial recibido del cliente y asegura los tipos.
  // Filtra y transforma el historial para que coincida con el tipo esperado por summarizeChatHistory.
  const processedClientHistory: SummarizeMessage[] = history
    ? history
        .filter((msg: ChatMessage) => msg.role === 'user' || msg.role === 'assistant')
        .map((msg: ChatMessage) => {
          let textContent: string;
          // Lógica de extracción de texto para SummarizeMessage
          if (Array.isArray(msg.content)) {
            // Si el contenido es un array (multimodal), busca la parte de texto
            const textPart = msg.content.find((part): part is { type: 'text', text: string } => part.type === 'text');
            textContent = textPart ? textPart.text : ''; // Si no hay texto, será vacío
          } else {
            // Si el contenido ya es una cadena, lo usa directamente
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
  
  // Lógica de resumen "papilla"
  let finalHistoryForLLM: ChatMessage[] = [];

  // Si no es un prompt trivial Y hay historial para resumir
  if (!isTrivialPrompt && processedClientHistory.length > 0) {
      // Si el historial tiene más de 2 mensajes (U, A, U), ya lo considera apto para "papilla"
      if (processedClientHistory.length > 2) {
          console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Thalia...`);
          finalHistoryForLLM = await summarizeChatHistory(processedClientHistory);
          console.log('✅ API: Historial FINAL "papilla" para Thalia:', finalHistoryForLLM);
      } else {
          // Si el historial es corto, lo pasa tal cual, asegurando el tipo ChatMessage[]
          finalHistoryForLLM = processedClientHistory.map(msg => {
            return {
              role: msg.role as Role, // Asegura el tipo Role
              content: msg.content // Aquí msg.content es string
            }
          }) as ChatMessage[]; // Aserción para asegurar que finalHistoryForLLM sea ChatMessage[]
          console.log('✅ API: Historial para Thalia enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }

  let systemPrompt = '';

  // Genera el systemPrompt dinámico
  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'thalia',
      roleDescription: 'an AI assistant specialized in ecommerce operations and management',
      tone: tone as 'friendly' | 'professional' | 'playful' | 'direct',
      detailed,
      userId,
      prompt: effectivePrompt, // Usa effectivePrompt
      isFirstMessage: chatHistoryLength === 0,
      chatHistoryLength: chatHistoryLength,
      accountStoreKey: 'blue',
    });
  } else {
    systemPrompt = `You are Thalia, an AI assistant specialized in ecommerce operations and management. Use a warm, friendly and helpful tone.`;
  }

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  try {
    // Pasa el archivo a askThalia
    const stream = await askThalia(effectivePrompt, intent, finalHistoryForLLM, systemPrompt, file);
    
    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (err) {
    console.error('❌ Thalia API error:', err);
    return NextResponse.json({ error: 'AI request failed' }, { status: 500 });
  }
}