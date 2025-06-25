// lib/brain/refineContext.ts
import OpenAI from 'openai';
import { ChunkWithVector } from './searchRelevantChunks'; // Importa el tipo ChunkWithVector

// Asumimos que esta función existe o la defines aquí si no la tienes en splitIntoChunks.
// Una aproximación simple para tokens:
const estimateTokens = (str: string) => Math.ceil(str.length / 4);

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
});

type RefineContextInput = {
  query: string;
  chunks: ChunkWithVector[]; // Los chunks ya filtrados por searchRelevantChunks (1 o 2 en tu caso)
  maxOutputTokens?: number; // El límite de tokens para la salida final (aprox. 130)
};

/**
 * Refina el contexto extrayendo las oraciones/frases más relevantes de los chunks.
 * Utiliza un LLM (gpt-3.5-turbo) para la tarea de extracción.
 *
 * @param input Objeto con la query, los chunks relevantes y el límite de tokens.
 * @returns El contexto refinado como una cadena de texto.
 */
export async function refineContext({
  query,
  chunks,
  maxOutputTokens = 135, // Tu objetivo de ~130 tokens (aprox. 540 caracteres)
}: RefineContextInput): Promise<string> {
  if (chunks.length === 0) {
    return ""; // No hay chunks para refinar
  }

  let combinedExtractedContent = '';
  let currentEstimatedTokens = 0;

  console.log(`🔄 Refinando contexto de ${chunks.length} chunk(s) con gpt-3.5-turbo.`);

  // Itera sobre cada chunk (serán 1 o 2 en tu caso), ordenados por similitud
  for (const chunk of chunks) {
    const context = chunk.content;

    // Si ya hemos alcanzado el límite de tokens con extracciones anteriores, no procesamos más chunks
    // Dejamos un pequeño margen para el separador entre frases.
    if (currentEstimatedTokens >= maxOutputTokens - 10) { // Deja 10 tokens de margen
      console.log(`Límite de tokens de ${maxOutputTokens} casi alcanzado. Deteniendo extracción.`);
      break;
    }

    // Prepara el prompt para el modelo de extracción
    const extractionPrompt = `
      Eres un asistente experto en la identificación y extracción de información clave.
      Tu objetivo es encontrar y devolver **solo la información más relevante** del contexto proporcionado en relación directa o indirecta con la pregunta del usuario.

      CONTEXTO:
      """
      ${context}
      """

      PREGUNTA DEL USUARIO: "${query}"

      Por favor, extrae del CONTEXTO la(s) oración(es) o frase(s) que sea(n) más directamente relevante(s) o muy relacionada(s) con la PREGUNTA.
      Tu respuesta debe ser **SOLO el texto extraído** y nada más. Evita cualquier introducción, comentario o explicación adicional.
      Si no encuentras información claramente relevante, simplemente responde con una cadena vacía (no digas "no disponible" ni similar).

      TEXTO EXTRAÍDO:
      `;

    try {
      // Llama a gpt-3.5-turbo para la extracción
      const response = await openai.chat.completions.create({
        model: 'gpt-3.5-turbo', // El modelo más económico para esta tarea
        messages: [{ role: 'user', content: extractionPrompt }],
        temperature: 0.3, // <--- Aumentado un poco para darle más "libertad" y que no sea tan estricto
        max_tokens: maxOutputTokens - currentEstimatedTokens, // Limita los tokens de salida del extractor para no exceder el total
      });

      let extractedText = response.choices[0].message?.content?.trim() || "";

      // Si el modelo devuelve una respuesta vacía o una frase de abstención, la tratamos como tal
      if (extractedText.length === 0 || extractedText.includes("no disponible") || extractedText.includes("no encontrado")) { // Añadimos más palabras clave si el modelo inventa variaciones
        extractedText = "";
      } else {
        // Asegurar que el texto extraído no es demasiado largo por sí solo
        const estimatedExtractedTokens = estimateTokens(extractedText);
        if (estimatedExtractedTokens > maxOutputTokens) {
            const maxCharsForSingleExtract = maxOutputTokens * 4;
            extractedText = extractedText.slice(0, maxCharsForSingleExtract).replace(/\s\S*$/, '') + '…';
            console.log(`Recorte un texto extraído demasiado largo a ${estimateTokens(extractedText)} tokens.`);
        }
      }

      // Añadir el texto extraído al contenido combinado, separándolo por un salto de línea
      if (extractedText.length > 0) {
        if (combinedExtractedContent.length > 0) {
          combinedExtractedContent += "\n"; // Añade un salto de línea entre extracciones de diferentes chunks
        }
        combinedExtractedContent += extractedText;
        currentEstimatedTokens = estimateTokens(combinedExtractedContent);
        console.log(`  ✅ Extracción exitosa. Tokens acumulados: ${currentEstimatedTokens}`);
      } else {
        console.log(`  ➖ Extracción no generó contenido relevante para este chunk.`);
      }

    } catch (error) {
      console.error('❌ Error durante la extracción de contexto con gpt-3.5-turbo:', error);
      // En caso de error en la extracción de un chunk, lo ignoramos y continuamos con el siguiente.
    }
  }

  // Asegurar el truncamiento final al límite de tokens deseado (doble seguridad)
  if (estimateTokens(combinedExtractedContent) > maxOutputTokens) {
    const maxChars = maxOutputTokens * 4; // Aproximación
    combinedExtractedContent = combinedExtractedContent.slice(0, maxChars).replace(/\s\S*$/, '') + '…';
    console.log(`Recorte final del contexto combinado a ${estimateTokens(combinedExtractedContent)} tokens.`);
  }

  console.log(`✨ Contexto refinado finalizado. Total tokens: ${estimateTokens(combinedExtractedContent)}`);
  return combinedExtractedContent;
}

// Asegúrate de que estimateTokens esté exportado en splitIntoChunks.ts si la importas de ahí.
// O define la función aquí si solo se usa en este archivo.
// export const estimateTokens = (str: string) => Math.ceil(str.length / 4);