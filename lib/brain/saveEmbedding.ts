// lib/brain/saveEmbedding.ts
// ❌ ELIMINA: Ya no usaremos @vercel/postgres o 'sql' de Neon
// import { sql } from '@vercel/postgres'; // O cualquier otra importación de 'sql'
import OpenAI from 'openai';
import { splitIntoChunks } from './splitIntoChunks';
// ✅ AÑADE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que esta ruta sea correcta para tu supabaseAdmin

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
});

type EmbeddingInput = {
  userId: string;
  assistantId: string;
  content: string;
  documentId: string; // ✅ ahora obligatorio para vincular con brain_items
  type?: 'text' | 'link' | 'file';
  folder?: string | null;
  source?: string | null;
  category?: string | null;
};

// Asumo que tienes una función para generar embeddings (ej. con OpenAI/Cohere)
// que devuelve un array de números.
// Si no la tienes, aquí estaría tu lógica de generación de embeddings.
async function generateEmbeddings(text: string): Promise<number[]> {
  console.log(`🧩 Generando embedding para chunk:\n`, text.slice(0, 80) + '...');
  
  const embeddingRes = await openai.embeddings.create({
    model: 'text-embedding-3-small', // O tu modelo preferido
    input: text,
  });

  return embeddingRes.data[0].embedding;
}


export async function saveBrainEmbedding({
  userId,
  assistantId,
  content,
  documentId,
  type = 'text',
  folder = null,
  source = null,
  category = null,
}: EmbeddingInput) {
  if (!content || content.length < 10) {
    console.warn('⚠️ No se puede generar embedding: Contenido es muy corto o vacío.');
    return;
  }

  try {
    const chunks = splitIntoChunks(content); // splitIntoChunks debe estar definido en el mismo archivo o importado

    for (const chunk of chunks) {
      console.log(`🧩 Embedding para chunk:\n`, chunk.slice(0, 80) + '...');

      // La estimación de tokens no se guarda en este momento en la tabla brain_embeddings según el esquema
      // const estimatedTokens = Math.ceil(chunk.length / 4); 
      
      const vector = await generateEmbeddings(chunk);
      // const vectorString = `[${vector.join(',')}]`; // Ya no es necesario si la columna es de tipo VECTOR

      // CAMBIO CLAVE: Migración de `await sql` a `supabaseAdmin.from().insert()`
      const { data, error } = await supabaseAdmin
        .from('brain_embeddings') // Asegúrate de que esta es la tabla correcta
        .insert([
          {
            user_id: userId,
            assistant_id: assistantId,
            content: chunk, // El contenido original del que se generó el embedding
            embedding: vector, // El vector numérico (Supabase maneja el tipo VECTOR directamente)
            // estimated_tokens: estimatedTokens, // Descomenta si tu tabla brain_embeddings tiene esta columna
            type: type,
            folder_id: folder, // Asegúrate de que el nombre de columna sea correcto (folder_id o folder)
            source: source,
            category: category,
            document_id: documentId,
            created_at: new Date().toISOString(), // Usar ISO string para TIMESTAMP WITH TIME ZONE
          },
        ])
        .select(); // Opcional: para obtener el registro insertado de vuelta

      if (error) {
        console.error('❌ Error saving embedding to Supabase DB:', error);
        throw new Error(`Failed to save embedding: ${error.message}`);
      }

      console.log('✅ Embedding guardado en Supabase DB:', data);
    }

    console.log(`✅ ${chunks.length} embedding(s) guardados para ${assistantId}`);
  } catch (err: any) {
    console.error('🧠 Error generating or saving embedding:', err);
    throw err; // Relanza el error para que la ruta POST pueda manejarlo
  }
}

// Asegúrate de que splitIntoChunks también esté definido o importado
// Ejemplo de splitIntoChunks (si no lo tienes):
// function splitIntoChunks(text: string, chunkSize = 500): string[] {
//   const chunks = [];
//   for (let i = 0; i < text.length; i += chunkSize) {
//     chunks.push(text.slice(i, i + chunkSize));
//   }
//   return chunks;
// }