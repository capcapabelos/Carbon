// lib/ai/tools/indexToolsForSearch.ts
import { allAvailableTools } from './availableTools';
import { saveBrainEmbedding } from '@/lib/brain/saveEmbedding';
import { v4 as uuidv4 } from 'uuid'; // Importa uuid para generar IDs únicos

/**
 * Función para generar embeddings para cada herramienta y guardarlos en el "brain".
 * Esto se debe ejecutar una vez o al desplegar la aplicación.
 */
export async function indexToolsForEmbeddingSearch() {
  console.log("🚀 Iniciando la indexación de herramientas para búsqueda semántica...");

  const toolIndexingAssistantId = 'tool-selector'; // ID especial para las definiciones de herramientas
  const toolIndexingType = 'tool_definition'; // Tipo especial para diferenciar en el brain

  for (const tool of allAvailableTools) {
    const toolName = tool.function.name;
    const internalDescription = `Herramienta: ${toolName}. Descripción: ${tool.function.description}`;

    try {
      // Genera un UUID para el documentId, como lo harías normalmente para otros elementos del brain.
      // Así, no se rompe tu lógica existente que espera UUIDs en `document_id`.
      const newDocumentId = uuidv4(); 

      await saveBrainEmbedding({
        userId: 'system', // O un userId específico para configuraciones del sistema si lo prefieres
        assistantId: toolIndexingAssistantId,
        content: internalDescription, // El texto del que se generará el embedding
        documentId: newDocumentId, // Ahora es un UUID
        type: toolIndexingType,
        source: 'tool_definition',
        category: 'tooling',
        // ⭐⭐ AÑADE ESTO: Guarda el nombre de la herramienta en el campo metadata ⭐⭐
        metadata: { tool_name: toolName } 
      });
      console.log(`✅ Indexada herramienta: ${toolName} con document_id: ${newDocumentId}`);
    } catch (error) {
      console.error(`❌ Error al indexar la herramienta ${toolName}:`, error);
    }
  }
  console.log("✨ Indexación de herramientas completada.");
}