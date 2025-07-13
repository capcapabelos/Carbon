import OpenAI from 'openai';
// ❌ ELIMINA: Ya no usaremos @vercel/postgres o 'sql' de Neon
// import { sql } from '@vercel/postgres';

// ✅ AÑADE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que esta ruta sea correcta para tu supabaseAdmin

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
  embedding: number[]; // Asegúrate de que este es el tipo correcto (array de números)
  type: string | null;
  category: string | null;
  source: string | null;
  estimated_tokens: number | null;
  document_id: string; // Añadido: es importante para el join y la relación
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
    model: 'text-embedding-3-small', // Asegúrate de que sea el mismo modelo que usas para guardar embeddings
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

  // La función SQL match_brain_embeddings ya maneja el filtrado por user_id, assistant_id
  // y el límite. También manejará el filtrado por 'type' si lo añadimos a la función SQL.
  // Por ahora, la función SQL no filtra por 'allowedTypes', así que lo haremos en JS post-consulta.

  // ✅ CAMBIO CLAVE: Llama a la función RPC (Remote Procedure Call) de Supabase
  // Esta función RPC debe estar definida en tu base de datos de Supabase.
  const limitForSearch = topK * 3 + 2; // Límite para obtener suficientes chunks para refinar

  const { data: rows, error } = await supabaseAdmin.rpc(
    'match_brain_embeddings', // Nombre de la función SQL que creaste en Supabase
    {
      query_embedding: queryEmbedding, // El embedding de la consulta
      match_user_id: userId,          // Parámetro para filtrar por user_id
      match_assistant_id: assistantId, // Parámetro para filtrar por assistant_id
      match_limit: limitForSearch     // Límite de resultados
      // Si quieres filtrar por tipos en la DB, necesitarías añadir un parámetro aquí
      // y modificar la función SQL en Supabase. Por ahora, filtramos en JS.
    }
  );

  if (error) {
    console.error('❌ Error searching relevant chunks from Supabase DB (RPC):', error);
    throw new Error(`Failed to search relevant chunks: ${error.message}`);
  }

  // Asegurarse de que 'rows' es un array y no nulo
  const rawChunks = rows || [];

  // Filtramos por similarityThreshold y allowedTypes en JS
  let filtered = rawChunks.filter(r => 
    r.similarity >= similarityThreshold && allowedTypes.includes(r.type as any)
  );

  // Lógica de ajuste de threshold: Si hay demasiados resultados muy similares, ajusta el umbral.
  // Esto ayuda a controlar la cantidad de chunks que llegan a la fase final de selección/extracción.
  if (filtered.length > topK + 5) { // Si tenemos muchos más de los que queremos (ej. topK=2, si hay >7), ajusta.
    similarityThreshold = Math.min(similarityThreshold + 0.05, 0.95);
    filtered = rawChunks.filter(r => r.similarity >= similarityThreshold && allowedTypes.includes(r.type as any)); // Volvemos a filtrar con el nuevo umbral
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

    // El embedding ya debería venir como un array de números si el tipo VECTOR se maneja correctamente
    // en la función RPC y en la configuración de Supabase.
    // Si sigue viniendo como string, necesitarías JSON.parse(row.embedding) aquí.
    const embedding = row.embedding; // Asumimos que ya es number[]

    const candidate: ChunkWithVector = {
      content: row.content,
      similarity: row.similarity,
      embedding: embedding,
      type: row.type,
      category: row.category,
      source: row.source,
      estimated_tokens: row.estimated_tokens,
      document_id: row.document_id, // Asegúrate de que la función SQL lo devuelve
    };

    // Deduplicación basada en el contenido completo del chunk
    if (!seenContent.has(candidate.content)) {
      finalChunks.push(candidate);
      seenContent.add(candidate.content);
    }
  }

  // Ordenamos los chunks finales por similitud para la fase de refinamiento (aunque ya vienen ordenados de la DB)
  finalChunks.sort((a, b) => b.similarity - a.similarity);

  console.log(`✅ Retrieved: ${rawChunks.length} rows → ${filtered.length} filtered → ${finalChunks.length} final candidates for extraction`);
  
  return {
    chunks: finalChunks,
    queryEmbedding: queryEmbedding // Devolvemos también el embedding de la query
  };
}

// Estas funciones ya no se usan si la similitud se calcula en la DB
// function cosineSimilarity(a: number[], b: number[]): number {
//   const dot = a.reduce((sum, val, i) => sum + val * b[i], 0);
//   const normA = Math.sqrt(a.reduce((sum, val) => sum + val ** 2, 0));
//   const normB = Math.sqrt(b.reduce((sum, val) => sum + val ** 2, 0));
//   return dot / (normA * normB);
// }

// function jaccardSimilarity(a: string, b: string): number {
//   const setA = new Set(a.toLowerCase().split(/\W+/));
//   const setB = new Set(b.toLowerCase().split(/\W+/));
//   const intersection = new Set([...setA].filter(x => setB.has(x)));
//   const union = new Set([...setA, ...setB]);
//   return intersection.size / union.size;
// }