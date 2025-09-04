// lib/ai/tools/indexToolsForSearch.ts
import { allAvailableTools } from './availableTools';
import { saveBrainEmbedding } from '@/lib/brain/saveEmbedding';
import { v4 as uuidv4 } from 'uuid';

/**
 * Función para generar embeddings para cada herramienta y guardarlos en el "brain".
 * Esto se debe ejecutar una vez o al desplegar la aplicación.
 */
export async function indexToolsForEmbeddingSearch() {
  console.log("🚀 Iniciando la indexación de herramientas para búsqueda semántica...");

  const toolIndexingAssistantId = 'tool-selector';  
  const toolIndexingType = 'tool_definition';  

  for (const tool of allAvailableTools) {
    const toolName = tool.function.name;
    // ⭐⭐⭐ MODIFICACIÓN QUIRÚRGICA AQUÍ ⭐⭐⭐
    // Crear una descripción interna más directa y orientada a la acción para el embedding
    const actionDescription = tool.function.description.split('.')[0]; // Toma la primera frase para concisión
    const internalEmbeddingContent = `Función: ${toolName}. ¿Qué hace?: ${actionDescription}.`;
    // ⭐⭐⭐ FIN MODIFICACIÓN QUIRÚRGICA ⭐⭐⭐

    try {
      const newDocumentId = uuidv4();  

      await saveBrainEmbedding({
        userId: 'system',  
        assistantId: toolIndexingAssistantId,
        content: internalEmbeddingContent, // ✅ Usamos la nueva descripción orientada a la acción
        documentId: newDocumentId,  
        type: toolIndexingType,
        source: 'tool_definition',
        category: 'tooling',
        metadata: { tool_name: toolName }  
      });
      console.log(`✅ Indexada herramienta: ${toolName} con document_id: ${newDocumentId}`);
    } catch (error) {
      console.error(`❌ Error al indexar la herramienta ${toolName}:`, error);
    }
  }
  console.log("✨ Indexación de herramientas completada.");
}