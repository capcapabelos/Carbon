// lib/brain/getSystemPromptWithBrain.ts
import { searchRelevantChunks } from './searchRelevantChunks';
import { refineContext } from './refineContext'; // <--- NUEVA IMPORTACIÓN
import pool from '@/lib/db/client';

type ToneType = 'friendly' | 'professional' | 'playful' | 'direct';

const defaultToneInstructions: Record<ToneType, string> = {
  friendly: 'Use a warm, friendly and helpful tone.',
  professional: 'Use a formal, concise and business-like tone.',
  playful: 'Use light-hearted language, emojis and humor where appropriate.',
  direct: 'Be short, clear and to the point.',
};

export async function getSystemPromptWithBrain({
  assistantId,
  roleDescription,
  tone = 'friendly',
  detailed = true,
  userId,
  prompt,
  topK = 2, // <--- Configurado a 2 para pasar 2 chunks al extractor de contexto
  maxCharPerChunk = 540, // <--- Este ahora es el límite de caracteres para el CONTEXTO FINAL REFINADO (aprox. 135 tokens)
  toneInstructions = defaultToneInstructions,
  isFirstMessage = false,
}: {
  assistantId: string;
  roleDescription: string;
  tone?: ToneType;
  detailed?: boolean;
  userId: string;
  prompt: string;
  topK?: number;
  maxCharPerChunk?: number;
  toneInstructions?: Record<string, string>;
  isFirstMessage?: boolean;
}) {
  // Primero, buscamos los chunks más relevantes (ahora pueden ser 1 o 2, o más si ajustas topK)
  const { chunks: brainChunks, queryEmbedding } = await searchRelevantChunks({
    userId,
    assistantId,
    query: prompt,
    topK, // Usará el topK configurado aquí (ej. 2)
  });

  // --- DEBUGGING START ---
  console.log(`[getSystemPromptWithBrain] userId: ${userId}, isFirstMessage: ${isFirstMessage}`);

  // 🧠 Cargar contexto desde Account Settings (solo en primer mensaje)
  let accountChunk = null;
  if (isFirstMessage) {
    try {
      accountChunk = await pool.query(
        `SELECT content FROM brain_items
          WHERE user_id = $1 AND store_key = 'purple' AND source = 'account-settings'
          ORDER BY created_at DESC LIMIT 1`,
        [userId]
      );
      console.log("[getSystemPromptWithBrain] accountChunk fetched:", accountChunk.rows); // <-- LOG CRÍTICO
    } catch (dbError) {
      console.error("[getSystemPromptWithBrain] Error fetching accountChunk:", dbError);
    }
  } else {
    console.log("[getSystemPromptWithBrain] Not first message, skipping accountChunk fetch.");
  }
  
  const accountContent: string | null = accountChunk?.rows?.[0]?.content ?? null;
  console.log(`[getSystemPromptWithBrain] accountContent: "${accountContent}"`); // <-- LOG CRÍTICO

  const accountLines = [];
  if (accountContent && isFirstMessage) {
    const parts = accountContent.split(/(Full name:|Store name:|Email:|Role:|Industry:)/g);

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part.endsWith(':')) {
        const value = parts[i + 1] ? parts[i + 1].trim() : '';
        let combinedLine = `${part.trim()} ${value}`;
        combinedLine = combinedLine.replace(/\s+/g, ' ').trim();
        accountLines.push(`- (text): ${combinedLine}`);
        i++;
      }
    }
  }
  console.log("[getSystemPromptWithBrain] accountLines generated:", accountLines); // <-- LOG CRÍTICO
  // --- DEBUGGING END ---

  // NUEVO: Refinar los chunks obtenidos usando gpt-3.5-turbo para extraer solo lo relevante
  const refinedBrainContext = await refineContext({
    query: prompt,
    chunks: brainChunks,
    maxOutputTokens: maxCharPerChunk / 4, // Convertimos caracteres a tokens para la extracción
  });

  // Construimos brainLines a partir del contexto refinado.
  // Si refinedBrainContext puede contener múltiples líneas (por el '\n' que añadimos en refineContext),
  // las separamos para que cada una tenga su propio bullet point.
  const brainLines = refinedBrainContext
    ? refinedBrainContext
        .split('\n')
        .filter(line => line.trim().length > 0)
        .map(line => `- (información relevante): ${line.trim()}`) // Usamos un prefijo claro
    : [];

  const promptChunks = [...accountLines, ...brainLines];

  const introPrompt = isFirstMessage
    ? `${toneInstructions[tone] || toneInstructions.friendly}

${detailed
        ? 'Provide detailed, structured responses with relevant examples or steps.'
        : 'Keep responses short, clear, and action-oriented.'}

Usa el conocimiento del usuario cuando sea relevante:` // Texto ajustado para la extracción
    : 'Contexto relevante:'; // Texto ajustado para la extracción

  const formattedPrompt = `
You are ${capitalize(assistantId)}, ${roleDescription}.

${introPrompt}
${promptChunks.join('\n')}

${isFirstMessage ? 'Siempre prioriza la precisión y la claridad basándote en los datos del usuario.' : ''}
  `.trim();

  console.log('🧠 Prompt generado:\n', formattedPrompt);
  return formattedPrompt;
}

function capitalize(str: string) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}