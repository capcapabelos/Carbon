// app/api/assistant/thalia/route.ts (aplicar lo mismo a todos los route.ts)
import { NextRequest, NextResponse } from 'next/server';
import { askThalia } from '@/lib/ai/clients/askThalia';
import { detectThaliaIntent } from '@/lib/ai/intent/thalia';
import { sql } from '@vercel/postgres';
import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory'; // Importamos aquí

export async function POST(req: NextRequest) {
  const { prompt, userId, history } = await req.json(); // `history` es el array de mensajes "crudo" del cliente (ej. hasta 10 mensajes)

  if (!prompt) {
    return NextResponse.json({ error: 'Missing prompt' }, { status: 400 });
  }

  const intent = detectThaliaIntent(prompt, true);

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

  const isTrivialPrompt = /gracias|ok|vale|de nada|perfecto|👌|👍|😊|entendido/i.test(prompt.trim());

  let finalHistoryForLLM: { role: string; content: string }[] = [];
  
  const userMessagesInHistory = history ? history.filter((msg: any) => msg.role === 'user').length : 0;
  const chatHistoryLength = userMessagesInHistory;

  // ✅ NUEVA LÓGICA DE RESUMEN "PAPILLA" EN EL BACKEND:
  // Si no es un prompt trivial Y hay historial recibido del cliente
  if (!isTrivialPrompt && history && history.length > 0) {
      // ✅ Si el historial tiene más de 2 mensajes (U, A, U), ya lo consideramos apto para "papilla"
      // Esto significa que si el historial es solo [U1, A1], se envía tal cual (history.length === 2)
      // Pero si es [U1, A1, U2] o más, se resumirá.
      if (history.length > 2) {
          console.log(`💬 API: Historial de ${history.length} mensajes recibido. Resumiendo a "papilla" para Thalia...`);
          finalHistoryForLLM = await summarizeChatHistory(history);
          console.log('✅ API: Historial FINAL "papilla" para Thalia:', finalHistoryForLLM);
      } else {
          // Si el historial es 1 o 2 mensajes (ej. [U1] o [U1, A1]), se pasa tal cual.
          // Esto es para la primera interacción (que history.length es 0) o el primer turno completo.
          finalHistoryForLLM = history; // Pasa el historial corto directamente
          console.log('✅ API: Historial para Thalia enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }
  // Si isTrivialPrompt es true, finalHistoryForLLM seguirá siendo [], lo cual es correcto.


  let systemPrompt = '';

  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'thalia',
      roleDescription: 'an AI assistant specialized in ecommerce operations and management',
      tone: tone as 'friendly' | 'professional' | 'playful' | 'direct',
      detailed,
      userId,
      prompt,
      isFirstMessage: chatHistoryLength === 0, // isFirstMessage es true solo si chatHistoryLength es 0
      chatHistoryLength: chatHistoryLength, // Pasa la longitud del historial ajustado
      accountStoreKey: 'blue',
    });
  } else {
    systemPrompt = `You are Thalia, an AI assistant specialized in ecommerce operations and management. Use a warm, friendly and helpful tone.`;
  }

  try {
    // Pasa el historial FINAL y OPTIMIZADO al LLM principal
    const output = await askThalia(prompt, intent, finalHistoryForLLM, systemPrompt);
    return NextResponse.json({ output, tool: intent.tool, model: intent.model });
  } catch (err) {
    console.error('❌ Thalia API error:', err);
    return NextResponse.json({ error: 'AI request failed' }, { status: 500 });
  }
}