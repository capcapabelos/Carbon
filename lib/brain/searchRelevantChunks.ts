// lib/brain/searchRelevantChunks.ts (VERSIÓN COMPLETA Y FINAL)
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

// ⭐⭐ ELIMINAR ESTA DEFINICIÓN LOCAL DE ChunkWithVector ⭐⭐
// export type ChunkWithVector = {
//   content: string;
//   similarity: number;
//   embedding: number[];
//   type: string | null;
//   category: string | null;
//   source: string | null;
//   estimated_tokens: number | null;
//   document_id: string;
// };

// ⭐⭐ ELIMINAR ESTA DEFINICIÓN LOCAL DE SearchResult ⭐⭐
// export type SearchResult = {
//   chunks: ChunkWithVector[];
//   queryEmbedding: number[];
// }

export async function searchRelevantChunks({
  userId,
  assistantId,
  query,
  topK = 2, 
  similarityThreshold = 0.85,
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

  // ⭐⭐ CORRECCIÓN: Mapear los datos de la DB a la interfaz ChunkWithVector importada ⭐⭐
  const rawChunks: ChunkWithVector[] = (rows || []).map((row: any) => ({
    document_id: row.document_id, // Aseguramos que se mapea a document_id
    content: row.content,
    similarity: row.similarity,
    embedding: row.embedding,
    type: row.type,
    category: row.category,
    source: row.source,
    estimated_tokens: row.estimated_tokens,
  }));


  let filtered = rawChunks.filter((r: ChunkWithVector) => 
    r.similarity >= similarityThreshold && allowedTypes.includes(r.type as any)
  );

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
      document_id: row.document_id, // Aseguramos que se usa document_id aquí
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