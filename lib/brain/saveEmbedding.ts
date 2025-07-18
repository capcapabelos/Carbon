// lib/brain/saveEmbedding.ts

import OpenAI from 'openai';
import { splitIntoChunks } from './splitIntoChunks';
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que esta ruta sea correcta para tu supabaseAdmin
import { v4 as uuidv4 } from 'uuid'; // ✅ Añadido: Importa uuid para generar IDs únicos

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
});

// ⭐⭐⭐ MODIFICACIÓN QUIRÚRGICA ⭐⭐⭐
type EmbeddingInput = {
  userId: string;
  assistantId: string;
  content: string;
  documentId: string; // Sigue siendo string, pero ahora se espera que sea un UUID para compatibilidad
  type?: 'text' | 'link' | 'file' | 'tool_definition' | string; // ✅ Añadido: 'tool_definition' y `string` para flexibilidad
  folder?: string | null;
  source?: string | null;
  category?: string | null;
  metadata?: Record<string, any>; // ✅ Añadido: Campo opcional para metadata
};

// Función para generar embeddings
export async function generateEmbeddings(text: string): Promise<number[]> {
  console.log(`🧩 Generando embedding para chunk:\n`, text.slice(0, 80) + '...');
  
  const embeddingRes = await openai.embeddings.create({
    model: 'text-embedding-3-small', // Usa el modelo con el que indexas tu brain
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
  metadata = {}, // ✅ Añadido: metadata con valor por defecto vacío
}: EmbeddingInput) {
  if (!content || content.length < 10) {
    console.warn('⚠️ No se puede generar embedding: Contenido es muy corto o vacío.');
    return;
  }

  try {
    const chunks = splitIntoChunks(content); // splitIntoChunks debe estar definido o importado

    for (const chunk of chunks) {
      console.log(`🧩 Embedding para chunk:\n`, chunk.slice(0, 80) + '...');
      
      const vector = await generateEmbeddings(chunk);

      const { data, error } = await supabaseAdmin
        .from('brain_embeddings')
        .insert([
          {
            user_id: userId,
            assistant_id: assistantId,
            content: chunk,
            embedding: vector,
            type: type,
            folder_id: folder,
            source: source,
            category: category,
            document_id: documentId, // Será el UUID generado por indexToolsForSearch
            created_at: new Date().toISOString(),
            metadata: metadata, // ✅ CRÍTICO: Pasa el objeto metadata aquí
          },
        ])
        .select();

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

// Asumo que splitIntoChunks está definido en este archivo o importado.
// Ejemplo:
// export function splitIntoChunks(text: string, chunkSize = 500): string[] { /* ... */ }