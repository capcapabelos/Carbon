// lib/ai/utils/summarizeChatHistory.ts
import OpenAI from 'openai';

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

const SUMMARY_MODEL = 'gpt-3.5-turbo-0125';
// ✅ REDUCIDO: Ahora el resumen será aún más corto
const MAX_SUMMARY_TOKENS = 70; // Por ejemplo, de 150 a 70 tokens

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

export async function summarizeChatHistory(history: Message[]): Promise<Message[]> {
  if (!history || history.length === 0) {
    return [];
  }

  const fullConversationText = history
    .map(msg => `${msg.role === 'user' ? 'Usuario' : 'Asistente'}: ${msg.content}`)
    .join('\n');

  // ✅ REDUCIDO: Resumir incluso conversaciones relativamente cortas,
  // si tienen más de un turno completo.
  // Si la conversación tiene 2 mensajes o menos (ej. "Hola", "Hola!"), no la resumimos.
  if (history.length <= 2) {
    return history;
  }

  try {
    const completion = await openai.chat.completions.create({
      model: SUMMARY_MODEL,
      messages: [
        {
          role: 'system',
          // ✅ PROMPT MÁS AGRESIVO:
          content: `You are an extremely concise summarization assistant. Condense the following chat conversation into the absolute minimum context required for another AI. Focus ONLY on crucial information, previous core questions, and the assistant's last relevant response. Be extremely brief, factual, and strictly do not exceed ${MAX_SUMMARY_TOKENS} tokens.`,
        },
        {
          role: 'user',
          content: fullConversationText,
        },
      ],
      max_tokens: MAX_SUMMARY_TOKENS,
      temperature: 0.0, // Temperatura aún más baja para resúmenes súper directos y sin creatividad
    });

    const summaryContent = completion.choices[0].message?.content || '';

    return [{ role: 'user', content: `Resumen de la conversación previa: ${summaryContent}` }];

  } catch (error) {
    console.error('❌ Error al resumir el historial con OpenAI (backend):', error);
    // En caso de error, como fallback, devolvemos solo el último mensaje (el más papilla sin LLM)
    return history.slice(-1); // Devuelve solo el último mensaje en caso de error
  }
}