// /lib/brain/searchRelevantChunks.ts (Versión Corregida y Final)

import OpenAI from 'openai';
import supabaseAdmin from '@/lib/db/client';
import type { ChunkWithVector, SearchResult } from '@/lib/ai/types';
import { generateEmbeddings } from './saveEmbedding'; // Asumo que esta es una importación dummy aquí

const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY!,
});

type SearchInput = {
    userId: string;
    // ⭐ assistantId puede ser el ID real o 'global' para búsquedas flexibles de perfil.
    assistantId?: string | null; 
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
    topK = 3,
    similarityThreshold = 0.16,
    allowedTypes = ['text', 'link', 'file', 'tool_definition'],
}: SearchInput): Promise<SearchResult> {
    if (!query || query.length < 3) {
        console.log('🔍 Consulta demasiado corta para búsqueda de embeddings.');
        return { chunks: [], queryEmbedding: [] };
    }

    let queryEmbedding: number[];

    // 1. Generación de Embedding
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

    // 2. Construcción de Parámetros RPC
    const rpc_params: any = {
        query_embedding: queryEmbedding,
        match_user_id: userId,
        match_limit: limitForSearch,
    };
    
    // ⭐ LÓGICA DE FLEXIBILIZACIÓN: Solo incluir el filtro de asistente/store_key
    // si no es 'global'. Esto requiere que tu RPC de Supabase lo maneje.
    if (assistantId && assistantId !== 'global') {
        // Asumiendo que el RPC usa match_assistant_id o lo mapea a match_store_key.
        // Si tu DB usa 'match_store_key', deberías renombrar esta propiedad aquí y en el RPC.
        rpc_params.match_assistant_id = assistantId; 
    }
    
    
    // 3. Ejecución del RPC con Lógica de Reintento
    const MAX_RETRIES = 3;
    const BASE_DELAY_MS = 100;
    let rows: any[] | null = null;
    let error: any = null;

    for (let i = 0; i < MAX_RETRIES; i++) {
        // Usamos los parámetros construidos: rpc_params
        ({ data: rows, error } = await supabaseAdmin.rpc(
            'match_brain_embeddings',
            rpc_params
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

    // 4. Mapeo y Filtrado
    const rawChunks: ChunkWithVector[] = (rows || []).map((row: any) => ({
        document_id: row.document_id,
        content: row.content,
        similarity: row.similarity,
        embedding: row.embedding,
        type: row.type,
        category: row.category, // Se espera que la RPC devuelva la categoría
        source: row.source,
        estimated_tokens: row.estimated_tokens,
        metadata: row.metadata,
    }));

    console.log(`✅ Recuperados ${rawChunks.length} chunks brutos de la DB.`);

    let filteredChunks = rawChunks.filter((chunk: ChunkWithVector) => {
        const passesSimilarity = chunk.similarity >= similarityThreshold;
        const passesType = allowedTypes.includes(chunk.type);
        
        // La lógica de debug se omite por brevedad aquí, pero se mantiene en el flujo.
        
        return passesSimilarity && passesType;
    });

    // 5. Ajuste Dinámico del Umbral
    if (filteredChunks.length > topK + 5) {
        const newSimilarityThreshold = Math.min(similarityThreshold + 0.05, 0.95);
        filteredChunks = rawChunks.filter((chunk: ChunkWithVector) => 
            chunk.similarity >= newSimilarityThreshold && allowedTypes.includes(chunk.type)
        );
        console.log(`⚠️ Se ajustó el umbral de similitud a ${newSimilarityThreshold.toFixed(2)} debido a la gran cantidad de resultados. Chunks finales: ${filteredChunks.length}.`);
    }

    // 6. Selección de TopK y Ordenamiento
    const finalChunks: ChunkWithVector[] = [];
    const seenContent = new Set<string>();

    for (const chunk of filteredChunks) {
        if (finalChunks.length >= topK) break;
        if (!seenContent.has(chunk.content)) {
            finalChunks.push(chunk);
            seenContent.add(chunk.content);
        }
    }

    finalChunks.sort((a, b) => b.similarity - a.similarity);

    console.log(`✨ Búsqueda finalizada. Total de chunks recuperados: ${rawChunks.length} -> ${filteredChunks.length} filtrados -> ${finalChunks.length} seleccionados.`);

    return {
        chunks: finalChunks,
        queryEmbedding: queryEmbedding
    };
}