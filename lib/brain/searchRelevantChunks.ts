import OpenAI from 'openai';
import supabaseAdmin from '@/lib/db/client';
import type { ChunkWithVector, SearchResult } from '@/lib/ai/types';
import { generateEmbeddings } from './saveEmbedding';

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
});

type SearchInput = {
  userId: string;
  assistantId: string;
  query: string;
  queryEmbedding?: number[];
  topK?: number;
  similarityThreshold?: number;
  allowedTypes?: ('text' | 'link' | 'file' | 'tool_definition' | string)[];
};

export async function searchRelevantChunks({
  userId,
  assistantId,
  query,
  queryEmbedding: providedQueryEmbedding,
  topK = 2,
  similarityThreshold = 0.40,
  allowedTypes = ['text', 'link', 'file', 'tool_definition'],
}: SearchInput): Promise<SearchResult> {
  if (!query || query.length < 3) {
    console.log('🔍 Consulta demasiado corta para búsqueda de embeddings.');
    return { chunks: [], queryEmbedding: [] };
  }

  let queryEmbedding: number[];

  if (providedQueryEmbedding && providedQueryEmbedding.length > 0) {
    queryEmbedding = providedQueryEmbedding;
    console.log('🔍 Usando embedding de consulta proporcionado.');
  } else {
    console.log('🔍 Generando embedding para la consulta del usuario...');
    const embeddingRes = await openai.embeddings.create({
      model: 'text-embedding-3-small',
      input: query,
    });
    queryEmbedding = embeddingRes.data[0].embedding;
  }

  console.log('🔍 Iniciando búsqueda en brain_embeddings con parámetros:', {
    userId,
    assistantId,
    query: query.slice(0, 50) + '...',
    topK,
    similarityThreshold,
    allowedTypes,
  });

  const limitForSearch = topK * 3 + 2;

  // --- LÓGICA DE REINTENTO IMPLEMENTADA ---
  const MAX_RETRIES = 3;
  const BASE_DELAY_MS = 100;
  let rows: any[] | null = null;
  let error: any = null;

  for (let i = 0; i < MAX_RETRIES; i++) {
    ({ data: rows, error } = await supabaseAdmin.rpc(
      'match_brain_embeddings',
      {
        query_embedding: queryEmbedding,
        match_user_id: userId,
        match_assistant_id: assistantId,
        match_limit: limitForSearch,
      }
    ));

    if (!error) {
      break; // Éxito, sal del bucle.
    }

    console.warn(`⚠️ Intento ${i + 1} fallido: ${error.message}. Reintentando...`);
    if (i < MAX_RETRIES - 1) {
      const delay = BASE_DELAY_MS * Math.pow(2, i);
      await new Promise(res => setTimeout(res, delay));
    }
  }

  if (error) {
    console.error('❌ Error al buscar chunks relevantes en Supabase DB (RPC):', error);
    throw new Error(`Failed to search relevant chunks after ${MAX_RETRIES} retries: ${error.message}`);
  }

  // --- Mapear datos de la fila a ChunkWithVector (incluyendo metadata) ---
  const rawChunks: ChunkWithVector[] = (rows || []).map((row: any) => ({
    document_id: row.document_id,
    content: row.content,
    similarity: row.similarity,
    embedding: row.embedding,
    type: row.type,
    category: row.category,
    source: row.source,
    estimated_tokens: row.estimated_tokens,
    metadata: row.metadata,
  }));

  console.log(`✅ Recuperados ${rawChunks.length} chunks brutos de la DB.`);

  // --- Filtrado por similitud y tipos permitidos ---
  let filteredChunks = rawChunks.filter((chunk: ChunkWithVector) => {
    const passesSimilarity = chunk.similarity >= similarityThreshold;
    const passesType = allowedTypes.includes(chunk.type);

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
  const seenContent = new Set<string>();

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
    queryEmbedding: queryEmbedding
  };
}