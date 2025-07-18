// lib/brain/searchRelevantChunks.ts

import OpenAI from 'openai';
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que esta ruta sea correcta para tu supabaseAdmin

// Importa ChunkWithVector y SearchResult desde lib/ai/types.ts
import type { ChunkWithVector, SearchResult } from '@/lib/ai/types'; 

// Importa la función generateEmbeddings desde saveEmbedding.ts
// para usarla si no se proporciona un embedding de query directamente.
import { generateEmbeddings } from './saveEmbedding'; 

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
});

// ⭐⭐⭐ MODIFICACIÓN QUIRÚRGICA ⭐⭐⭐
type SearchInput = {
  userId: string;
  assistantId: string;
  query: string;
  queryEmbedding?: number[]; // Campo opcional para el embedding pre-calculado
  topK?: number;
  similarityThreshold?: number;
  allowedTypes?: ('text' | 'link' | 'file' | 'tool_definition' | string)[]; // ✅ Añadido 'tool_definition' y `string` para flexibilidad
};

export async function searchRelevantChunks({
  userId,
  assistantId,
  query,
  queryEmbedding: providedQueryEmbedding, // Renombra para evitar conflicto con el parámetro
  topK = 2,
  similarityThreshold = 0.30, // Valor por defecto
  // `allowedTypes` por defecto incluye 'tool_definition' para búsquedas generales
  allowedTypes = ['text', 'link', 'file', 'tool_definition'], 
}: SearchInput): Promise<SearchResult> {
  // --- Validación de la consulta (mínimo de 3 caracteres) ---
  if (!query || query.length < 3) {
    console.log('🔍 Consulta demasiado corta para búsqueda de embeddings.');
    return { chunks: [], queryEmbedding: [] };
  }

  let queryEmbedding: number[];

  // --- Lógica para usar el embedding proporcionado o generarlo ---
  if (providedQueryEmbedding && providedQueryEmbedding.length > 0) {
    queryEmbedding = providedQueryEmbedding;
    console.log('🔍 Usando embedding de consulta proporcionado.');
  } else {
    console.log('🔍 Generando embedding para la consulta del usuario...');
    const embeddingRes = await openai.embeddings.create({
      model: 'text-embedding-3-small', // Asegúrate de usar el mismo modelo que para guardar los embeddings
      input: query,
    });
    queryEmbedding = embeddingRes.data[0].embedding;
  }

  console.log('🔍 Iniciando búsqueda en brain_embeddings con parámetros:', {
    userId,
    assistantId,
    query: query.slice(0, 50) + '...', // Preview de la query
    topK,
    similarityThreshold,
    allowedTypes,
  });

  const limitForSearch = topK * 3 + 2; // Recuperar más de lo necesario para un filtrado robusto

  // --- Llamada a la función RPC de Supabase ---
  const { data: rows, error } = await supabaseAdmin.rpc(
    'match_brain_embeddings',
    {
      query_embedding: queryEmbedding,
      match_user_id: userId,
      match_assistant_id: assistantId,
      match_limit: limitForSearch
      // No necesitamos pasar 'allowedTypes' a RPC si no está en la definición de la función SQL
      // El filtrado por tipo se hará en el código JS después de la llamada RPC.
    }
  );

  if (error) {
    console.error('❌ Error al buscar chunks relevantes en Supabase DB (RPC):', error);
    throw new Error(`Failed to search relevant chunks: ${error.message}`);
  }

  // ⭐⭐⭐ MODIFICACIÓN QUIRÚRGICA ⭐⭐⭐
  // --- Mapear datos de la fila a ChunkWithVector (incluyendo metadata) ---
  const rawChunks: ChunkWithVector[] = (rows || []).map((row: any) => ({
    document_id: row.document_id, // Esto seguirá siendo un UUID
    content: row.content,
    similarity: row.similarity,
    embedding: row.embedding,
    type: row.type,
    category: row.category,
    source: row.source,
    estimated_tokens: row.estimated_tokens,
    metadata: row.metadata, // ✅ CRÍTICO: Mapea el campo metadata
  }));

  console.log(`✅ Recuperados ${rawChunks.length} chunks brutos de la DB.`);

  // --- Filtrado por similitud y tipos permitidos ---
  let filteredChunks = rawChunks.filter((chunk: ChunkWithVector) => {
    const passesSimilarity = chunk.similarity >= similarityThreshold;
    const passesType = allowedTypes.includes(chunk.type); // Ahora `chunk.type` ya es compatible con `allowedTypes` sin `as any` si los types están bien.

    if (!passesSimilarity) {
      console.log(`DEBUG: Filtrando chunk (similitud baja): ID=${chunk.document_id}, Sim=${chunk.similarity.toFixed(2)} < Umbral=${similarityThreshold.toFixed(2)}`);
    }
    if (!passesType) {
      console.log(`DEBUG: Filtrando chunk (tipo no permitido): ID=${chunk.document_id}, Tipo=${chunk.type}, Permitidos=${allowedTypes.join(', ')}`);
    }
    
    return passesSimilarity && passesType;
  });

  console.log(`✅ Después del filtro inicial: ${filteredChunks.length} chunks.`);

  // --- Ajuste dinámico del umbral de similitud si hay demasiados resultados ---
  if (filteredChunks.length > topK + 5) {
    const newSimilarityThreshold = Math.min(similarityThreshold + 0.05, 0.95);
    filteredChunks = rawChunks.filter((chunk: ChunkWithVector) => 
      chunk.similarity >= newSimilarityThreshold && allowedTypes.includes(chunk.type)
    );
    console.log(`⚠️ Se ajustó el umbral de similitud a ${newSimilarityThreshold.toFixed(2)} debido a la gran cantidad de resultados. Chunks finales: ${filteredChunks.length}.`);
  }

  // --- Selección de los topK chunks únicos ---
  const finalChunks: ChunkWithVector[] = [];
  const seenContent = new Set<string>(); // Para asegurar unicidad basada en el contenido

  for (const chunk of filteredChunks) {
    if (finalChunks.length >= topK) {
      break; 
    }

    if (!seenContent.has(chunk.content)) {
      finalChunks.push(chunk);
      seenContent.add(chunk.content);
    }
  }

  // --- Ordenar por similitud de forma descendente ---
  finalChunks.sort((a, b) => b.similarity - a.similarity);

  console.log(`✨ Búsqueda finalizada. Total de chunks recuperados: ${rawChunks.length} -> ${filteredChunks.length} filtrados -> ${finalChunks.length} seleccionados.`);

  return {
    chunks: finalChunks,
    queryEmbedding: queryEmbedding // Devuelve el embedding usado
  };
}