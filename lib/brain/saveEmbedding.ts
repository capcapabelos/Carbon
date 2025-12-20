// lib/brain/saveEmbedding.ts

import OpenAI from 'openai';
import { splitIntoChunks } from './splitIntoChunks';
import supabaseAdmin from '@/lib/db/client'; 
import { v4 as uuidv4 } from 'uuid'; 

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
});

type EmbeddingInput = {
  userId: string;
  assistantId: string;
  content: string;
  documentId: string; 
  type?: 'text' | 'link' | 'file' | 'tool_definition' | string;
  folder?: string | null;
  source?: string | null;
  category?: string | null;
  metadata?: Record<string, any>;
};

export async function generateEmbeddings(text: string): Promise<number[]> {
  // Limpieza básica del texto para mejorar la calidad del vector
  const cleanText = text.replace(/\n/g, ' ');
  
  const embeddingRes = await openai.embeddings.create({
    model: 'text-embedding-3-small',
    input: cleanText,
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
  metadata = {},
}: EmbeddingInput) {
  if (!content || content.length < 10) {
    console.warn('⚠️ Contenido insuficiente para indexación.');
    return;
  }

  try {
    const chunks = splitIntoChunks(content);
    const rowsToInsert = [];

    // Generamos todos los vectores (podrías usar Promise.all si el rate limit de OpenAI lo permite)
    for (const chunk of chunks) {
      const vector = await generateEmbeddings(chunk);
      
      rowsToInsert.push({
        user_id: userId,
        assistant_id: assistantId,
        content: chunk,
        embedding: vector,
        type: type,
        folder_id: folder,
        source: source,
        category: category,
        document_id: documentId,
        created_at: new Date().toISOString(),
        metadata: metadata,
      });
    }

    // ✅ Inserción eficiente en lote (Bulk Insert)
    const { data, error } = await supabaseAdmin
      .from('brain_embeddings')
      .insert(rowsToInsert)
      .select('id');

    if (error) {
      throw new Error(`Error en Supabase: ${error.message}`);
    }

    console.log(`✅ Éxito: ${data.length} fragmentos indexados para el documento ${documentId}`);
    return data;

  } catch (err: any) {
    console.error('🧠 Error crítico en saveBrainEmbedding:', err.message);
    throw err;
  }
}