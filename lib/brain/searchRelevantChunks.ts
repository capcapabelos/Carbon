import OpenAI from 'openai';
import { sql } from '@vercel/postgres';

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

export type ChunkWithVector = { // Exportamos este tipo para que refineContext.ts pueda usarlo
  content: string;
  similarity: number;
  embedding: number[];
  type: string | null;
  category: string | null;
  source: string | null;
  estimated_tokens: number | null;
};

// Nuevo tipo de retorno para incluir el embedding de la query
export type SearchResult = {
  chunks: ChunkWithVector[];
  queryEmbedding: number[];
}

export async function searchRelevantChunks({
  userId,
  assistantId,
  query,
  topK = 2, // <--- Ajustado a 2 por defecto para la extracción (se puede sobreescribir desde getSystemPromptWithBrain)
  similarityThreshold = 0.85,
  allowedTypes = ['text', 'link', 'file'],
}: SearchInput): Promise<SearchResult> { // <--- Tipo de retorno actualizado
  if (!query || query.length < 3) return { chunks: [], queryEmbedding: [] }; // Retorna el objeto completo

  const embeddingRes = await openai.embeddings.create({
    model: 'text-embedding-3-small',
    input: query,
  });

  const queryEmbedding = embeddingRes.data[0].embedding;

  console.log('🔍 Searching brain embeddings for:', {
    userId,
    assistantId,
    query,
    topK, // Añadimos topK al log
    queryEmbeddingPreview: queryEmbedding.slice(0, 5),
  });

  const allowedTypesFormatted = `{"${allowedTypes.join('","')}"}`;

  // ✅ CAMBIO CRÍTICO: Reducimos el LIMIT de 30 a (topK * 3 + 2) para tener un margen razonable
  // Si topK es 2, buscará LIMIT 8. Si es 5, buscará LIMIT 17.
  const limitForSearch = topK * 3 + 2; 

  const { rows } = await sql`
    SELECT e.content, e.document_id, e.embedding, e.type, e.category, e.source, e.estimated_tokens,
      1 - (e.embedding <#> ${`[${queryEmbedding.join(',')}]`}) AS similarity
    FROM brain_embeddings e
    LEFT JOIN brain_access_permissions p
      ON e.document_id = p.item_id::uuid
      AND p.user_id = ${userId}
      AND p.assistant_id = ${assistantId}
    WHERE e.user_id = ${userId}
      AND e.type = ANY(${allowedTypesFormatted}::text[])
      AND (p.allowed IS NULL OR p.allowed = true)
    ORDER BY similarity DESC
    LIMIT ${limitForSearch}; -- ✅ Aquí está el cambio
  `;

  let filtered = rows.filter(r => r.similarity >= similarityThreshold);

  // Lógica de ajuste de threshold: Si hay demasiados resultados muy similares, ajusta el umbral.
  // Esto ayuda a controlar la cantidad de chunks que llegan a la fase final de selección/extracción.
  if (filtered.length > topK + 5) { // Si tenemos muchos más de los que queremos (ej. topK=2, si hay >7), ajusta.
    similarityThreshold = Math.min(similarityThreshold + 0.05, 0.95);
    filtered = rows.filter(r => r.similarity >= similarityThreshold); // Volvemos a filtrar con el nuevo umbral
    console.log(`⚠️ Threshold ajustado a ${similarityThreshold} por saturación. Nuevo filtrado: ${filtered.length} rows.`);
  }

  const finalChunks: ChunkWithVector[] = [];
  const seenContent = new Set<string>(); // Para deduplicación básica por contenido

  // Iteramos sobre los chunks filtrados y tomamos los topK solicitados, deduplicando
  for (const row of filtered) { // Iteramos sobre todos los filtrados para encontrar los topK únicos
    // Si ya alcanzamos el topK deseado, o si ya tenemos 2 y el topK es 2 (por ejemplo)
    if (finalChunks.length >= topK) {
        break;
    }

    // Asegurarnos de que el embedding se parsea correctamente si viene como string
    const embedding = typeof row.embedding === 'string' ? JSON.parse(row.embedding) : row.embedding;

    const candidate: ChunkWithVector = {
      content: row.content,
      similarity: row.similarity,
      embedding: embedding,
      type: row.type,
      category: row.category,
      source: row.source,
      estimated_tokens: row.estimated_tokens,
    };

    // Deduplicación basada en el contenido completo del chunk
    if (!seenContent.has(candidate.content)) {
      finalChunks.push(candidate);
      seenContent.add(candidate.content);
    }
  }

  // Ordenamos los chunks finales por similitud para la fase de refinamiento (aunque ya vienen ordenados de la DB)
  finalChunks.sort((a, b) => b.similarity - a.similarity);

  console.log(`✅ Retrieved: ${rows.length} rows → ${filtered.length} filtered → ${finalChunks.length} final candidates for extraction`);
  
  return {
    chunks: finalChunks,
    queryEmbedding: queryEmbedding // Devolvemos también el embedding de la query
  };
}

function cosineSimilarity(a: number[], b: number[]): number {
  const dot = a.reduce((sum, val, i) => sum + val * b[i], 0);
  const normA = Math.sqrt(a.reduce((sum, val) => sum + val ** 2, 0));
  const normB = Math.sqrt(b.reduce((sum, val) => sum + val ** 2, 0));
  return dot / (normA * normB);
}

function jaccardSimilarity(a: string, b: string): number {
  const setA = new Set(a.toLowerCase().split(/\W+/));
  const setB = new Set(b.toLowerCase().split(/\W+/));
  const intersection = new Set([...setA].filter(x => setB.has(x)));
  const union = new Set([...setA, ...setB]);
  return intersection.size / union.size;
}