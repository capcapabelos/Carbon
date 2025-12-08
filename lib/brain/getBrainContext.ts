// lib/brain/getBrainContext.ts (Versión Corregida)

import { searchRelevantChunks } from './searchRelevantChunks';
import { refineContext } from './refineContext';
import supabaseAdmin from '@/lib/db/client';
import { ContentPart, ChatMessage } from '@/lib/ai/types';
// import { generateContextualSummary } from '@/lib/ai/utils/summary'; // 🗑️ Esta función se mueve al route.ts para ejecución paralela

// Caché en memoria para los chunks del brain
const brainCache = new Map<string, { chunks: any[]; timestamp: number }>();
const CACHE_EXPIRY_SECONDS = 300; // 5 minutos de validez para el caché

// ... [Comentarios JSDoc se mantienen] ...
export async function getBrainContext({
    userId,
    assistantId,
    prompt,
    topK = 3,
    maxCharPerChunk = 540,
    history = [], // El historial ya no se necesita para generar el summary aquí.
}: {
    userId: string;
    assistantId: string;
    prompt: string | ContentPart[];
    topK?: number;
    maxCharPerChunk?: number;
    history?: ChatMessage[];
}) {
    let restrictedBrainItemIds: string[] = [];
    try {
        const { data: permissions, error: permissionsError } = await supabaseAdmin
            .from('brain_access_permissions')
            .select('item_id')
            .eq('user_id', userId)
            .eq('assistant_id', assistantId)
            .eq('allowed', false);
        if (permissionsError) {
            console.error('Error fetching brain_access_permissions:', permissionsError);
        } else if (permissions) {
            restrictedBrainItemIds = permissions.map(p => p.item_id);
        }
    } catch (err) {
        console.error('Error general fetching brain_access_permissions:', err);
    }

    let textOnlyPromptForEmbedding: string;
    if (Array.isArray(prompt)) {
        textOnlyPromptForEmbedding = prompt
            .filter(part => part.type === 'text')
            .map(part => (part as { text: string }).text)
            .join(' ')
            .trim();
    } else {
        textOnlyPromptForEmbedding = prompt.trim();
    }

    const EMBEDDING_MAX_CHARS = 8000;
    if (textOnlyPromptForEmbedding.length > EMBEDDING_MAX_CHARS) {
        textOnlyPromptForEmbedding = textOnlyPromptForEmbedding.substring(0, EMBEDDING_MAX_CHARS);
    }

    // ----------------------------------------------------
    // ⭐ CAMBIO CRÍTICO: USAR EL PROMPT PURO PARA LA BÚSQUEDA
    // ----------------------------------------------------
    // 1. Eliminamos la llamada a generateContextualSummary que creaba el CoT aquí.
    // 2. Definimos la query efectiva como la consulta limpia del usuario.
    const effectivePromptForEmbedding = textOnlyPromptForEmbedding;
    
    // El CoT (currentQuerySummary) se sigue ejecutando en paralelo en route.ts

    if (effectivePromptForEmbedding.length < 3) {
        // En este punto, 'prompt' puede ser el 'effectivePrompt' del route.ts
        // que incluye todo el contexto del archivo.
        if (effectivePromptForEmbedding.length < 3) {
            console.log('⚠️ Prompt demasiado corto para RAG. Saltando búsqueda.');
            return ''; // Devolvemos cadena vacía para que el LLM no la inyecte.
        }
    }

    const cacheKey = `${userId}:${assistantId}:${effectivePromptForEmbedding.toLowerCase()}`;
    const cachedResult = brainCache.get(cacheKey);
    const now = Date.now();

    let brainChunks;
    if (cachedResult && (now - cachedResult.timestamp) < CACHE_EXPIRY_SECONDS * 1000) {
        console.log(`⚡️ Usando resultados de la caché para la consulta: "${effectivePromptForEmbedding.substring(0, 50)}..."`);
        brainChunks = cachedResult.chunks;
    } else {
        // Ahora, esta query será la consulta original del usuario, no el CoT.
        console.log(`🧠 Buscando nuevos chunks para la consulta: "${effectivePromptForEmbedding.substring(0, 50)}..."`); 
        const { chunks } = await searchRelevantChunks({
            userId,
            assistantId,
            query: effectivePromptForEmbedding, // ⭐ Uso directo del prompt
            topK,
        });
        brainChunks = chunks;
        brainCache.set(cacheKey, { chunks, timestamp: now });
    }

    const filteredBrainChunks = brainChunks.filter(chunk => {
        return !restrictedBrainItemIds.includes(chunk.document_id);
    });
    console.log(`Chunks de Brain encontrados: ${brainChunks.length}. Chunks filtrados por permisos: ${filteredBrainChunks.length}`);

    // La refinación también debe usar la consulta original.
    const refinedBrainContext = await refineContext({
        query: effectivePromptForEmbedding, 
        chunks: filteredBrainChunks,
        maxOutputTokens: maxCharPerChunk / 4,
    });

    const brainLines = refinedBrainContext
        ? refinedBrainContext
            .split('\n')
            .filter(line => line.trim().length > 0)
            .map(line => `- (información relevante): ${line.trim()}`)
        : [];
        
    return `Contexto relevante sobre el usuario y su negocio:\n${brainLines.join('\n') || '(No hay información adicional relevante del "Brain" disponible para esta consulta).'}`;
}