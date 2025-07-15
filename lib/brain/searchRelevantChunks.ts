// lib/brain/searchRelevantChunks.ts (VERSIÓN COMPLETA CON CONSOLE.LOGS DE DEBUG)
import OpenAI from 'openai';
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que esta ruta sea correcta para tu supabaseAdmin

// ⭐⭐ CORRECCIÓN QUIRÚRGICA: IMPORTAR ChunkWithVector desde lib/ai/types.ts ⭐⭐
import type { ChunkWithVector, SearchResult } from '@/lib/ai/types'; // Importa SearchResult también si está allí

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
});

type SearchInput = {
  userId: string;
  assistantId: string;
  query: string;
  topK?: number;
  similarityThreshold?: number;
  allowedTypes?: ('text' | 'link' | 'file')[];
};

export async function searchRelevantChunks({
  userId,
  assistantId,
  query,
  topK = 2,
  similarityThreshold = 0.30, // Valor por defecto
  allowedTypes = ['text', 'link', 'file'],
}: SearchInput): Promise<SearchResult> {
  if (!query || query.length < 3) return { chunks: [], queryEmbedding: [] };

  const embeddingRes = await openai.embeddings.create({
    model: 'text-embedding-3-small',
    input: query,
  });

  const queryEmbedding = embeddingRes.data[0].embedding;

  console.log('🔍 Searching brain embeddings for:', {
    userId,
    assistantId,
    query,
    topK,
    queryEmbeddingPreview: queryEmbedding.slice(0, 5),
    // ⭐⭐ DEBUG: Muestra el umbral de similitud que se usará ⭐⭐
    similarityThreshold,
    // ⭐⭐ DEBUG: Muestra los tipos permitidos que se usarán ⭐⭐
    allowedTypes,
  });

  const limitForSearch = topK * 3 + 2;

  const { data: rows, error } = await supabaseAdmin.rpc(
    'match_brain_embeddings',
    {
      query_embedding: queryEmbedding,
      match_user_id: userId,
      match_assistant_id: assistantId,
      match_limit: limitForSearch
    }
  );

  if (error) {
    console.error('❌ Error searching relevant chunks from Supabase DB (RPC):', error);
    throw new Error(`Failed to search relevant chunks: ${error.message}`);
  }

  // ⭐⭐ DEBUG: Muestra los datos tal como vienen de la base de datos ⭐⭐
  console.log('✅ Datos brutos recuperados de Supabase RPC (antes de cualquier filtro de la app):', rows);

  const rawChunks: ChunkWithVector[] = (rows || []).map((row: any) => ({
    document_id: row.document_id,
    content: row.content,
    similarity: row.similarity,
    embedding: row.embedding,
    type: row.type,
    category: row.category,
    source: row.source,
    estimated_tokens: row.estimated_tokens,
  }));

  // ⭐⭐ DEBUG: Muestra los valores de similitud y tipo antes del filtro principal ⭐⭐
  console.log('📈 Similitudes y Tipos de Chunks Brutos:', rawChunks.map(c => ({
    contentPreview: c.content.substring(0, 50) + '...', // Para no loggear todo el contenido
    similarity: c.similarity,
    type: c.type,
    document_id: c.document_id // Útil para identificar el chunk
  })));

  let filtered = rawChunks.filter((r: ChunkWithVector) => {
    // ⭐⭐ DEBUG: Log cada chunk y por qué pasa o no el filtro ⭐⭐
    const passesSimilarity = r.similarity >= similarityThreshold;
    const passesType = allowedTypes.includes(r.type as any);
    
    if (!passesSimilarity) {
      console.log(`🔍 Chunk filtrado (baja similitud): ID=${r.document_id}, Sim=${r.similarity}, Umbral=${similarityThreshold}`);
    }
    if (!passesType) {
      console.log(`🔍 Chunk filtrado (tipo no permitido): ID=${r.document_id}, Tipo=${r.type}, Permitidos=${allowedTypes.join(', ')}`);
    }
    
    return passesSimilarity && passesType;
  });

  // ⭐⭐ DEBUG: Muestra cuántos chunks quedan después del primer filtro ⭐⭐
  console.log(`✅ Después del primer filtro: ${filtered.length} chunks`);

  if (filtered.length > topK + 5) {
    similarityThreshold = Math.min(similarityThreshold + 0.05, 0.95);
    filtered = rawChunks.filter((r: ChunkWithVector) => r.similarity >= similarityThreshold && allowedTypes.includes(r.type as any));
    console.log(`⚠️ Threshold ajustado a ${similarityThreshold} por saturación. Nuevo filtrado: ${filtered.length} rows.`);
  }

  const finalChunks: ChunkWithVector[] = [];
  const seenContent = new Set<string>();

  for (const row of filtered) {
    if (finalChunks.length >= topK) {
      break;
    }

    const candidate: ChunkWithVector = {
      content: row.content,
      similarity: row.similarity,
      embedding: row.embedding,
      document_id: row.document_id,
      type: row.type,
      category: row.category,
      source: row.source,
      estimated_tokens: row.estimated_tokens,
    };

    if (!seenContent.has(candidate.content)) {
      finalChunks.push(candidate);
      seenContent.add(candidate.content);
    }
  }

  finalChunks.sort((a, b) => b.similarity - a.similarity);

  console.log(`✅ Retrieved: ${rawChunks.length} rows → ${filtered.length} filtered → ${finalChunks.length} final candidates for extraction`);

  return {
    chunks: finalChunks,
    queryEmbedding: queryEmbedding
  };
}