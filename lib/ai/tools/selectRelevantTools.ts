// lib/ai/tools/selectRelevantTools.ts
import { allAvailableTools, Tool } from './availableTools';
import { searchRelevantChunks } from '@/lib/brain/searchRelevantChunks';
import { generateEmbeddings } from '@/lib/brain/saveEmbedding'; 

/**
 * Selecciona las herramientas más relevantes para la consulta del usuario
 * utilizando búsqueda de similitud vectorial sobre los embeddings de las herramientas.
 * @param userQuery La consulta del usuario.
 * @returns Un array de objetos Tool (definiciones completas) de las herramientas seleccionadas.
 */
export async function selectRelevantTools(userQuery: string): Promise<Tool[]> {
  if (!userQuery || userQuery.trim().length < 3) {
    return [];
  }

  const toolIndexingAssistantId = 'tool-selector'; 
  const toolIndexingType = 'tool_definition'; 

  console.log(`⚙️ Buscando herramientas relevantes para: "${userQuery}" usando embeddings.`);

  try {
    const queryEmbedding = await generateEmbeddings(userQuery);

    const { chunks: relevantToolChunks } = await searchRelevantChunks({
      userId: 'system', // Usar el mismo userId con el que se indexaron las herramientas
      assistantId: toolIndexingAssistantId,
      query: userQuery,
      queryEmbedding: queryEmbedding,
      topK: 5, // Recupera 5 candidatos por si la similitud no es perfecta
      similarityThreshold: 0.25, // Ajusta este umbral
      allowedTypes: [toolIndexingType], // Filtrar solo por definiciones de herramientas
    });

    if (relevantToolChunks.length === 0) {
      console.log("➖ No se encontraron herramientas relevantes mediante búsqueda de embeddings.");
      return [];
    }

    // ⭐⭐ CAMBIO CLAVE: Obtener el nombre de la herramienta del campo metadata ⭐⭐
    const selectedToolNames = relevantToolChunks
      .map(chunk => chunk.metadata?.tool_name)
      .filter((name): name is string => typeof name === 'string'); // Filtrar undefined/null

    if (selectedToolNames.length === 0) {
        console.warn("⚠️ Se encontraron chunks de herramientas, pero no se pudo extraer el nombre de la herramienta de su metadata.");
        return [];
    }

    console.log(`✅ Herramientas candidatas encontradas (por similitud):`, selectedToolNames);

    const finalRelevantTools: Tool[] = allAvailableTools.filter(tool =>
      selectedToolNames.includes(tool.function.name)
    );

    console.log(`✨ Herramientas finales seleccionadas para el LLM principal:`, finalRelevantTools.map(t => t.function.name));

    return finalRelevantTools;

  } catch (error) {
    console.error("❌ Error al seleccionar herramientas usando embeddings:", error);
    return [];
  }
}