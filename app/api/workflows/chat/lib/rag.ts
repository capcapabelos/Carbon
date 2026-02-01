// app/api/chat/lib/rag.ts
// ============================================================
// 🧠 MÓDULO RAG - Búsqueda en Base de Conocimiento (Brain).
// ============================================================

import { searchRelevantChunks } from '@/lib/brain/searchRelevantChunks';
import type { RAGContext, RAGChunk } from './types';
import { DEFAULT_RAG_TOP_K, DEFAULT_SIMILARITY_THRESHOLD } from './types';

// ------------------------------------------------------------
// Tipos locales
// ------------------------------------------------------------
interface RAGSearchParams {
  userId: string;
  assistantId?: string;
  query: string;
  topK?: number;
  similarityThreshold?: number;
  includePersonalProfile?: boolean;
}

// ------------------------------------------------------------
// Búsqueda Principal
// ------------------------------------------------------------

/**
 * 🧠 Búsqueda RAG unificada
 * Combina búsqueda por asistente + perfil personal si es necesario
 */
export async function searchBrain(params: RAGSearchParams): Promise<RAGContext> {
  const {
    userId,
    assistantId = 'Ciro',
    query,
    topK = DEFAULT_RAG_TOP_K,
    similarityThreshold = DEFAULT_SIMILARITY_THRESHOLD,
    includePersonalProfile = true,
  } = params;

  // Skip búsquedas muy cortas
  if (!query || query.trim().length < 3) {
    console.log('🔍 [RAG] Query demasiado corta, saltando búsqueda');
    return { chunks: [], queryEmbedding: [] };
  }

  try {
    console.log(`🔍 [RAG] Buscando: "${query.substring(0, 50)}..."`);
    
    // Búsqueda principal por asistente
    const mainSearch = await searchRelevantChunks({
      userId,
      assistantId,
      query,
      topK,
      similarityThreshold,
      allowedTypes: ['text', 'link', 'file', 'tool_definition'],
    });

    let allChunks = [...mainSearch.chunks];

    // Si se solicita, buscar también en el perfil personal (global)
    if (includePersonalProfile && assistantId !== 'global') {
      try {
        const personalSearch = await searchRelevantChunks({
          userId,
          assistantId: 'global',
          query,
          topK: 3,
          similarityThreshold: similarityThreshold + 0.05, // Umbral más alto para personal
          allowedTypes: ['text'],
        });

        // Merge sin duplicados
        const existingIds = new Set(allChunks.map(c => c.document_id));
        const uniquePersonal = personalSearch.chunks.filter(
          c => !existingIds.has(c.document_id)
        );
        
        allChunks = [...allChunks, ...uniquePersonal];
        
        if (uniquePersonal.length > 0) {
          console.log(`🔍 [RAG] +${uniquePersonal.length} chunks de perfil personal`);
        }
      } catch (personalError) {
        // No fallar si la búsqueda personal falla
        console.warn('⚠️ [RAG] Error en búsqueda de perfil personal:', personalError);
      }
    }

    // Ordenar por similitud y limitar
    allChunks.sort((a, b) => b.similarity - a.similarity);
    const finalChunks = allChunks.slice(0, topK);

    console.log(`✅ [RAG] ${finalChunks.length} chunks relevantes encontrados`);

    return {
      chunks: finalChunks as RAGChunk[],
      queryEmbedding: mainSearch.queryEmbedding,
    };
  } catch (error) {
    console.error('❌ [RAG] Error en búsqueda:', error);
    return { chunks: [], queryEmbedding: [] };
  }
}

// ------------------------------------------------------------
// Formateo de Contexto
// ------------------------------------------------------------

/**
 * 🎨 Formatear chunks para inyectar en el prompt
 */
export function formatRAGContext(chunks: RAGChunk[]): string {
  if (!chunks || chunks.length === 0) return '';

  const formatted = chunks
    .map((chunk, idx) => {
      const source = chunk.source ? ` (Fuente: ${chunk.source})` : '';
      const category = chunk.category ? ` [${chunk.category}]` : '';
      const similarity = Math.round(chunk.similarity * 100);
      
      return `[CONTEXTO ${idx + 1}${category}${source} - ${similarity}% relevancia]:\n${chunk.content}`;
    })
    .join('\n\n---\n\n');

  return formatted;
}

// ------------------------------------------------------------
// Detección de necesidad de RAG
// ------------------------------------------------------------

/**
 * 🎯 Detectar si la query necesita RAG
 * Evita búsquedas innecesarias en preguntas genéricas
 */
export function shouldSearchRAG(query: string): boolean {
  const lowerQuery = query.toLowerCase().trim();
  
  // Patrones que NO necesitan RAG (respuestas directas)
  const skipPatterns = [
    /^(hola|hi|hey|hello|buenos días|buenas tardes|buenas noches|qué tal|cómo estás)/i,
    /^(gracias|thanks|thank you|ok|vale|perfecto|genial|entendido|de acuerdo)/i,
    /^(ayuda|help|qué puedes hacer|cómo funciona|qué eres)/i,
    /^(traduce|translate|explica qué es|explain what is|define|qué significa)/i,
    /^(cuál es la capital|what is the capital|quién inventó|who invented)/i,
    /^(cómo se dice|how do you say|convierte|convert)/i,
  ];

  if (skipPatterns.some(pattern => pattern.test(lowerQuery))) {
    return false;
  }

  // Patrones que SÍ necesitan RAG (datos personales/empresa)
  const ragPatterns = [
    // Referencias a datos propios
    /mi (empresa|negocio|tienda|proyecto|equipo|cliente|cuenta|perfil)/i,
    /mis (datos|documentos|archivos|notas|productos|servicios)/i,
    /nuestro|nuestra|nuestros|nuestras/i,
    
    // Referencias a documentos
    /según (los datos|la información|el documento|el archivo|lo que|el informe)/i,
    /en (mi|el) (documento|archivo|pdf|excel|csv|informe)/i,
    /basándote en|based on|considerando/i,
    
    // Referencias a historial/contexto
    /recuerdas|te mencioné|te dije|hablamos de|anteriormente|la última vez/i,
    /como te comenté|ya sabes que|teniendo en cuenta/i,
    
    // Preguntas sobre perfil/datos
    /datos (del cliente|personales|de la empresa|del usuario)/i,
    /información (sobre mi|de mi|guardada)/i,
    /qué sabes (de|sobre) mi/i,
    
    // Análisis de datos
    /analiza (mis|los|el)|resume (el|los|mi)|extrae (de|los)/i,
    /muestra (mis|los)|lista (mis|los)/i,
  ];

  return ragPatterns.some(pattern => pattern.test(lowerQuery));
}

// ------------------------------------------------------------
// Utilidades
// ------------------------------------------------------------

/**
 * 📊 Estimar tokens de un texto (aproximación)
 */
export function estimateRAGTokens(chunks: RAGChunk[]): number {
  return chunks.reduce((total, chunk) => {
    // Si el chunk tiene estimated_tokens, usarlo
    if (chunk.estimated_tokens) return total + chunk.estimated_tokens;
    // Si no, estimar (4 chars ≈ 1 token)
    return total + Math.ceil(chunk.content.length / 4);
  }, 0);
}

/**
 * 🔍 Filtrar chunks por tipo
 */
export function filterChunksByType(chunks: RAGChunk[], types: string[]): RAGChunk[] {
  return chunks.filter(chunk => types.includes(chunk.type));
}
