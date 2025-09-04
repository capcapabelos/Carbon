import OpenAI from 'openai';
import type { ChunkWithVector } from '@/lib/ai/types';

const estimateTokens = (str: string) => Math.ceil(str.length / 4);

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
});

type RefineContextInput = {
  query: string;
  chunks: ChunkWithVector[];
  maxOutputTokens?: number;
};

export async function refineContext({
  query,
  chunks,
  maxOutputTokens = 135,
}: RefineContextInput): Promise<string> {
  if (chunks.length === 0) {
    return "";
  }

  let combinedExtractedContent = '';
  let currentEstimatedTokens = 0;

  console.log(`🔄 Refinando contexto de ${chunks.length} chunk(s) con gpt-3.5-turbo.`);

  for (const chunk of chunks) {
    const context = chunk.content;
    if (currentEstimatedTokens >= maxOutputTokens - 10) {
      console.log(`Límite de tokens de ${maxOutputTokens} casi alcanzado. Deteniendo extracción.`);
      break;
    }

    const extractionPrompt = `
      Eres un extractor de texto experto. Tu única tarea es examinar el CONTEXTO y extraer **SOLO** la información más relevante, precisa y directamente aplicable a la PREGUNTA del usuario. No incluyas explicaciones, saludos ni preámbulos. Si no hay información relevante, devuelve una cadena vacía.
      CONTEXTO:
      """
      ${context}
      """
      PREGUNTA DEL USUARIO: "${query}"
      TEXTO EXTRAÍDO:
    `;

    try {
      const response = await openai.chat.completions.create({
        model: 'gpt-3.5-turbo',
        messages: [{ role: 'user', content: extractionPrompt }],
        temperature: 0.3,
        max_tokens: maxOutputTokens - currentEstimatedTokens,
      });

      let extractedText = response.choices[0].message?.content?.trim() || "";

      if (extractedText.length === 0 || extractedText.includes("no disponible") || extractedText.includes("no encontrado")) {
        extractedText = "";
      } else {
        const estimatedExtractedTokens = estimateTokens(extractedText);
        if (estimatedExtractedTokens > maxOutputTokens) {
            const maxCharsForSingleExtract = maxOutputTokens * 4;
            extractedText = extractedText.slice(0, maxCharsForSingleExtract).replace(/\s\S*$/, '') + '…';
            console.log(`Recorte un texto extraído demasiado largo a ${estimateTokens(extractedText)} tokens.`);
        }
      }

      if (extractedText.length > 0) {
        if (combinedExtractedContent.length > 0) {
          combinedExtractedContent += "\n";
        }
        combinedExtractedContent += extractedText;
        currentEstimatedTokens = estimateTokens(combinedExtractedContent);
        console.log(`   ✅ Extracción exitosa. Tokens acumulados: ${currentEstimatedTokens}`);
      } else {
        console.log(`   ➖ Extracción no generó contenido relevante para este chunk.`);
      }

    } catch (error) {
      console.error('❌ Error durante la extracción de contexto con gpt-3.5-turbo:', error);
    }
  }

  if (estimateTokens(combinedExtractedContent) > maxOutputTokens) {
    const maxChars = maxOutputTokens * 4;
    combinedExtractedContent = combinedExtractedContent.slice(0, maxChars).replace(/\s\S*$/, '') + '…';
    console.log(`Recorte final del contexto combinado a ${estimateTokens(combinedExtractedContent)} tokens.`);
  }

  console.log(`✨ Contexto refinado finalizado. Total tokens: ${estimateTokens(combinedExtractedContent)}`);
  return combinedExtractedContent;
}